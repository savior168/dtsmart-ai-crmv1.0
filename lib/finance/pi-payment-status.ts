export type PiPaymentStatus = {
  state: "LEGACY" | "PAID" | "PARTIAL" | "PARTIAL_BLOCKED" | "RELEASED" | "UNRECORDED" | "ZERO" | "INVALID";
  currency: string;
  received: number;
  due: number;
  rate: number;
};
export type PiPaymentStatusView = Pick<PiPaymentStatus, "state"> & { rate?: number };

export const PI_PAYMENT_HANDOFF_CUTOFF = "2026-11-30T16:00:00.000Z"; // 2026-12-01 00:00 Asia/Shanghai
type Order = { id: string; currency: string; total_amount: number; created_at: string; payment_shipment_control_required: boolean };
type Receipt = { sales_order_id: string; currency: string; direction: number; applied_order_amount: number | null;
  receipt_fx_order_per_unit?: number | null };

export function assessPiPayment(order: Order, receipts: Receipt[], allowPartialPaidHandoff = true): PiPaymentStatus {
  const total = Math.round(Number(order.total_amount) * 100);
  const createdAt = new Date(order.created_at).getTime();
  const historical = Number.isFinite(createdAt) && createdAt < Date.parse(PI_PAYMENT_HANDOFF_CUTOFF);
  const invalid = !Number.isSafeInteger(total) || total <= 0
    || receipts.some((receipt) => receipt.currency !== order.currency && !(Number(receipt.receipt_fx_order_per_unit) > 0)
      || receipt.currency === order.currency && receipt.receipt_fx_order_per_unit != null
      || ![1, -1].includes(Number(receipt.direction))
      || receipt.applied_order_amount === null
      || !Number.isFinite(Number(receipt.applied_order_amount))
      || !Number.isSafeInteger(Math.round(Number(receipt.applied_order_amount) * 100)));
  const received = receipts.reduce((sum, receipt) => sum
    + Number(receipt.direction) * Math.round(Number(receipt.applied_order_amount) * 100), 0);
  return {
    state: !order.payment_shipment_control_required || historical ? "LEGACY" : invalid ? "INVALID" : received >= total ? "PAID" : received > 0 ? allowPartialPaidHandoff ? "PARTIAL" : "PARTIAL_BLOCKED"
      : receipts.length === 0 ? "UNRECORDED" : "ZERO",
    currency: order.currency,
    received: received / 100,
    due: Math.max(0, total - received) / 100,
    rate: total > 0 ? Math.round(received / total * 10000) / 100 : 0,
  };
}
