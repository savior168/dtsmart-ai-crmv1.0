import type { PiPaymentStatusView } from "@/lib/finance/pi-payment-status";

export function PiPaymentStatusBadge({ payment, inactive = false, showRate = false }: { payment?: PiPaymentStatusView | null; inactive?: boolean; showRate?: boolean }) {
  if (inactive) return <span className="text-xs text-slate-500">未生效</span>;
  if (!payment) return <span className="text-xs text-slate-500">未核算</span>;
  const labels = { LEGACY: "历史单·原流程", PAID: "足额·可发", PARTIAL: "部分·限额发", PARTIAL_BLOCKED: "部分·不可发", UNRECORDED: "未登记·不可发", ZERO: "无有效回款·不可发", INVALID: "金额待核·不可发" };
  const colors = {
    LEGACY: "border-slate-200 bg-slate-50 text-slate-700",
    PAID: "border-emerald-200 bg-emerald-50 text-emerald-800",
    PARTIAL: "border-blue-200 bg-blue-50 text-blue-800",
    PARTIAL_BLOCKED: "border-amber-200 bg-amber-50 text-amber-800",
    UNRECORDED: "border-amber-200 bg-amber-50 text-amber-800",
    ZERO: "border-amber-200 bg-amber-50 text-amber-800",
    INVALID: "border-rose-200 bg-rose-50 text-rose-800",
  };
  return <span className="inline-flex flex-col gap-0.5 text-xs">
    <span role="status" className={`w-fit whitespace-nowrap rounded-md border px-2 py-0.5 font-medium ${colors[payment.state]}`}>{labels[payment.state]}</span>
    {showRate && payment.state !== "INVALID" && payment.rate !== undefined ? <span className="tabular-nums text-slate-500">到账率 {payment.rate.toFixed(2)}%</span> : null}
  </span>;
}
