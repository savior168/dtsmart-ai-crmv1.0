"use client";

import type { PiPaymentStatusView } from "@/lib/finance/pi-payment-status";
import { Info, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const shipmentStatusHelp = [
  ["回款未登记", "无到账记录，不可交货代"],
  ["未到账", "有效到账为 0，不可交货代"],
  ["暂不可发", "部分到账，未开放部分交货"],
  ["限额可发", "按本批 PI 售价核验额度"],
  ["财务放行", "财务核实后例外放行；不代表已结清"],
  ["可发", "足额到账，仍需完成备货交接"],
  ["待核对", "回款异常，暂不可交货代"],
  ["历史单", "沿用原发货流程"],
  ["未生效／未核算", "单据未生效或缺少核算信息"],
] as const;

export function PiPaymentStatusHeader() {
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!position) return;
    const closeOnOutside = (event: PointerEvent) => {
      if (!buttonRef.current?.contains(event.target as Node) && !panelRef.current?.contains(event.target as Node)) setPosition(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") { setPosition(null); buttonRef.current?.focus(); } };
    const close = () => setPosition(null);
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [position]);
  const toggle = () => {
    if (position) { setPosition(null); return; }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition({ top: Math.min(rect.bottom + 8, window.innerHeight - 330), left: Math.max(8, Math.min(rect.left, window.innerWidth - 340)) });
  };
  return <span className="inline-flex items-center gap-1 whitespace-nowrap">发货状态<button ref={buttonRef} type="button" aria-label="查看发货状态说明" aria-expanded={!!position} aria-controls={position ? "pi-shipment-status-help" : undefined} onClick={toggle} className="rounded-full text-slate-400 outline-none hover:text-blue-600 focus-visible:text-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500"><Info size={14} aria-hidden="true" /></button>{position && createPortal(<div ref={panelRef} id="pi-shipment-status-help" role="dialog" aria-label="发货状态说明" style={{ position: "fixed", top: Math.max(8, position.top), left: position.left }} className="z-[100] w-[328px] max-h-[min(320px,calc(100vh-16px))] overflow-y-auto rounded-lg border border-slate-200 bg-white p-3 text-left text-xs font-normal text-slate-700 shadow-xl"><div className="mb-2 flex items-center justify-between text-sm font-semibold text-slate-900">发货状态说明<button type="button" aria-label="关闭发货状态说明" onClick={() => setPosition(null)} className="rounded p-1 text-slate-500 hover:bg-slate-100"><X size={14}/></button></div><dl className="space-y-1.5">{shipmentStatusHelp.map(([label, detail]) => <div key={label} className="grid grid-cols-[88px_1fr] gap-2"><dt className="font-medium text-slate-900">{label}</dt><dd className="text-slate-600">{detail}</dd></div>)}</dl></div>, document.body)}</span>;
}

export function PiPaymentStatusBadge({ payment, inactive = false, showRate = false }: { payment?: PiPaymentStatusView | null; inactive?: boolean; showRate?: boolean }) {
  if (inactive) return <span className="text-xs text-slate-500">未生效</span>;
  if (!payment) return <span className="text-xs text-slate-500">未核算</span>;
  const labels = { LEGACY: "历史单", PAID: "可发", PARTIAL: "限额可发", PARTIAL_BLOCKED: "暂不可发", RELEASED: "财务放行", UNRECORDED: "回款未登记", ZERO: "未到账", INVALID: "待核对" };
  const descriptions = { LEGACY: "按原流程发货，不受回款限制", PAID: "已足额到账，可交货代", PARTIAL: "按已收款覆盖金额限额交货", PARTIAL_BLOCKED: "部分到账，当前规则不允许交货", RELEASED: "财务已确认例外放行；未结清货款仍需继续跟进", UNRECORDED: "尚未登记到账，不能交货代", ZERO: "无有效到账，不能交货代", INVALID: "回款金额或币种异常，不能交货代" };
  const colors = {
    LEGACY: "border-slate-200 bg-slate-50 text-slate-700",
    PAID: "border-emerald-200 bg-emerald-50 text-emerald-800",
    PARTIAL: "border-blue-200 bg-blue-50 text-blue-800",
    PARTIAL_BLOCKED: "border-amber-200 bg-amber-50 text-amber-800",
    RELEASED: "border-emerald-200 bg-emerald-50 text-emerald-800",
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
