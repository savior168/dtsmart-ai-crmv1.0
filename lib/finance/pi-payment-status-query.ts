import { createAdminClient } from "@/lib/supabase/admin";
import { assessPiPayment, type PiPaymentStatus, type PiPaymentStatusView } from "@/lib/finance/pi-payment-status";

type Order = { id: string; currency: string; total_amount: number; created_at: string; payment_shipment_control_required: boolean };
type Receipt = { sales_order_id: string; currency: string; direction: number; applied_order_amount: number | null;
  receipt_fx_order_per_unit: number | null };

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
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await admin.from("pi_finance_entries")
        .select("id,sales_order_id,currency,direction,applied_order_amount,receipt_fx_order_per_unit")
        .in("sales_order_id", batch.map((order) => order.id))
        .eq("entry_kind", "RECEIPT").order("id").range(offset, offset + 999);
      if (error) throw error;
      for (const row of data || []) byOrder.get(row.sales_order_id)?.push(row);
      if (!data || data.length < 1000) break;
    }
    for (const order of batch) result.set(order.id, assessPiPayment(order,
      byOrder.get(order.id) || [], policy.allow_partial_paid_handoff));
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
