import { createAdminClient } from "@/lib/supabase/admin";
import { assessPiPayment, type PiPaymentStatus, type PiPaymentStatusView } from "@/lib/finance/pi-payment-status";

type Order = { id: string; currency: string; total_amount: number; created_at: string; payment_shipment_control_required: boolean };
type Receipt = { sales_order_id: string; currency: string; direction: number; applied_order_amount: number | null;
  receipt_fx_order_per_unit: number | null };
type Release = { sales_order_id: string; pi_revision: number; pi_currency: string; pi_total_amount: number;
  receipt_count: number; received_amount: number; expires_at: string };

export async function loadPiPaymentStatuses(orders: Order[]): Promise<Map<string, PiPaymentStatus>> {
  const result = new Map<string, PiPaymentStatus>();
  if (!orders.length) return result;
  const admin = createAdminClient();
  const { data: policy, error: policyError } = await admin.from("pi_shipment_policy")
    .select("allow_partial_paid_handoff").eq("id", true).single();
  if (policyError) throw policyError;
  for (let start = 0; start < orders.length; start += 40) {
    const batch = orders.slice(start, start + 40);
    const byOrder = new Map(batch.map((order) => [order.id, [] as Receipt[]]));
    const ids = batch.map((order) => order.id);
    const [{ data: revisions, error: revisionError }, { data: releases, error: releaseError }] = await Promise.all([
      admin.from("sales_orders").select("id,pi_revision,status,deleted_at").in("id", ids),
      admin.from("pi_shipment_releases").select("sales_order_id,pi_revision,pi_currency,pi_total_amount,receipt_count,received_amount,expires_at")
        .in("sales_order_id", ids).eq("status", "CONFIRMED").gt("expires_at", new Date().toISOString()),
    ]);
    if (revisionError) throw revisionError;
    if (releaseError) throw releaseError;
    const revisionByOrder = new Map((revisions || []).map((item) => [item.id, item]));
    const releasesByOrder = new Map<string, Release[]>();
    for (const release of releases || []) {
      const list = releasesByOrder.get(release.sales_order_id) || [];
      list.push(release);
      releasesByOrder.set(release.sales_order_id, list);
    }
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await admin.from("pi_finance_entries")
        .select("id,sales_order_id,currency,direction,applied_order_amount,receipt_fx_order_per_unit")
        .in("sales_order_id", batch.map((order) => order.id))
        .eq("entry_kind", "RECEIPT").order("id").range(offset, offset + 999);
      if (error) throw error;
      for (const row of data || []) byOrder.get(row.sales_order_id)?.push(row);
      if (!data || data.length < 1000) break;
    }
    for (const order of batch) {
      const receipts = byOrder.get(order.id) || [];
      const status = assessPiPayment(order, receipts, policy.allow_partial_paid_handoff);
      const current = revisionByOrder.get(order.id);
      const valid = (status.state === "PARTIAL" || status.state === "PARTIAL_BLOCKED")
        && current && current.status !== "DRAFT" && current.status !== "CANCELLED" && !current.deleted_at
        && (releasesByOrder.get(order.id) || []).some((release) =>
          Number(release.pi_revision) === Number(current.pi_revision)
          && release.pi_currency === order.currency
          && Math.round(Number(release.pi_total_amount) * 100) === Math.round(Number(order.total_amount) * 100)
          && Number(release.receipt_count) === receipts.length
          && Math.round(Number(release.received_amount) * 100) === Math.round(status.received * 100));
      result.set(order.id, valid ? { ...status, state: "RELEASED" } : status);
    }
  }
  return result;
}

// Call only after the caller's RLS-scoped PI/stock query has established access.
// Stock APIs receive the calculated status, never the PI sales amount.
export async function loadPiPaymentStatusesForIds(orderIds: string[]): Promise<Map<string, PiPaymentStatusView>> {
  if (!orderIds.length) return new Map();
  const admin = createAdminClient();
  const orders: Order[] = [];
  for (let start = 0; start < orderIds.length; start += 40) {
    const { data, error } = await admin.from("sales_orders").select("id,currency,total_amount,created_at,payment_shipment_control_required")
      .in("id", orderIds.slice(start, start + 40));
    if (error) throw error;
    orders.push(...(data || []).map((order) => ({ ...order, total_amount: Number(order.total_amount) })));
  }
  const statuses = await loadPiPaymentStatuses(orders);
  return new Map([...statuses].map(([id, status]) => [id, { state: status.state }]));
}
