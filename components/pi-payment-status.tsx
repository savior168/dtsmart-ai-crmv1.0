import type { PiPaymentStatusView } from "@/lib/finance/pi-payment-status";
import { Info } from "lucide-react";

const shipmentStatusHelp = [
  "回款未登记：无到账记录，不可交货代",
  "未到账：有效到账为 0，不可交货代",
  "暂不可发：部分到账，但未开放部分交货",
  "限额可发：部分到账，按本批 PI 售价核验可交额度",
  "可发：足额到账；仍须满足备货与交接条件",
  "待核对：回款数据异常，暂不可交货代",
  "历史单：沿用原发货流程",
  "未生效／未核算：单据未生效／缺少核算信息",
].join("\n");

export function PiPaymentStatusHeader() {
  return <span className="inline-flex items-center gap-1 whitespace-nowrap">发货状态<button type="button" aria-label={`发货状态说明：${shipmentStatusHelp}`} title={shipmentStatusHelp} className="cursor-help rounded-full text-slate-400 outline-none focus-visible:text-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500"><Info size={14} aria-hidden="true" /></button></span>;
}

export function PiPaymentStatusBadge({ payment, inactive = false, showRate = false }: { payment?: PiPaymentStatusView | null; inactive?: boolean; showRate?: boolean }) {
  if (inactive) return <span className="text-xs text-slate-500">未生效</span>;
  if (!payment) return <span className="text-xs text-slate-500">未核算</span>;
  const labels = { LEGACY: "历史单", PAID: "可发", PARTIAL: "限额可发", PARTIAL_BLOCKED: "暂不可发", UNRECORDED: "回款未登记", ZERO: "未到账", INVALID: "待核对" };
  const descriptions = { LEGACY: "按原流程发货，不受回款限制", PAID: "已足额到账，可交货代", PARTIAL: "按已收款覆盖金额限额交货", PARTIAL_BLOCKED: "部分到账，当前规则不允许交货", UNRECORDED: "尚未登记到账，不能交货代", ZERO: "无有效到账，不能交货代", INVALID: "回款金额或币种异常，不能交货代" };
  const colors = {
    LEGACY: "border-slate-200 bg-slate-50 text-slate-700",
    PAID: "border-emerald-200 bg-emerald-50 text-emerald-800",
    PARTIAL: "border-blue-200 bg-blue-50 text-blue-800",
    PARTIAL_BLOCKED: "border-amber-200 bg-amber-50 text-amber-800",
    UNRECORDED: "border-amber-200 bg-amber-50 text-amber-800",
    ZERO: "border-amber-200 bg-amber-50 text-amber-800",
    INVALID: "border-rose-200 bg-rose-50 text-rose-800",
  };
  const rate = showRate && (payment.state === "PARTIAL" || payment.state === "PARTIAL_BLOCKED") && payment.rate !== undefined
    ? `；到账率 ${payment.rate.toFixed(2)}%` : "";
  return <span role="status" title={`${descriptions[payment.state]}${rate}`}
    className={`inline-flex w-fit whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium ${colors[payment.state]}`}>
    {labels[payment.state]}
  </span>;
}
