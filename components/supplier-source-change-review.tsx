"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppDialog } from "@/components/ui/app-dialog";

type Request = {
  id: string; stock_order_id: string; order_number: string;
  source_supplier_code: string; source_note_number: string;
  source_supplier_id: string | null; source_document_date: string | null;
  source_paper_total_cny: number | null; corrected_amount_cny: number;
  destination_supplier_code: string; destination_note_number: string;
  destination_document_date: string; destination_purchase_unit_price_cny: number | null;
  destination_latest_cost_cny: number | null; quantity: number; reason: string; requested_at: string;
};

export function SupplierSourceChangeReview({ onApplied }: { onApplied: () => void }) {
  const [rows, setRows] = useState<Request[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<Request | null>(null);
  const [note, setNote] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const response = await fetch(`/api/supplier-reconciliation/source-changes?page=${page}`, { cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) { setError(body.error || "来源更正申请加载失败"); return; }
    const totalCount = Number(body.total || 0);
    if (page > 1 && page > Math.max(1, Math.ceil(totalCount / 50))) {
      setPage(Math.max(1, Math.ceil(totalCount / 50)));
      return;
    }
    setRows(body.data || []);
    setTotal(totalCount);
  }, [page]);
  useEffect(() => { void load(); }, [load]);
  async function review(approve: boolean) {
    if (!selected || note.trim().length < 2 || approve && !acknowledged) {
      setError("请填写至少2字审核说明；批准前须确认付款与纸单影响"); return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/supplier-reconciliation/source-changes", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ change_id: selected.id, approve, acknowledged, review_note: note.trim() }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "来源更正审核失败");
      setSelected(null);
      setNote("");
      setAcknowledged(false);
      await load();
      if (approve) onApplied();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "来源更正审核失败");
    } finally { setBusy(false); }
  }
  return <section id="supplier-source-change-review" className="scroll-mt-24 rounded-xl border bg-white p-4 shadow-sm" aria-label="待财务核对的回货来源更正">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h2 className="font-semibold">待财务核对的回货来源更正</h2><p className="mt-1 text-xs text-slate-500">仓库提交录错来源的更正申请；批准会原子转移产品应付，不改动实物数量和原付款流水。原供应商多付款留作待抵／待退，纸单需重新核对。</p></div>
      <button type="button" onClick={() => void load()} disabled={busy} className="rounded-lg border px-3 py-1.5 text-xs text-blue-700 disabled:opacity-40">刷新申请</button>
    </div>
    {error && !selected ? <p role="alert" className="mt-2 rounded bg-rose-50 p-2 text-sm text-rose-700">{error}</p> : null}
    {rows.length ? <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[740px] text-left text-xs">
      <thead><tr className="border-b bg-slate-50 text-slate-600"><th className="p-2">备货单</th><th>原供应商 · 送货单</th><th>更正至</th><th>数量／货款</th><th>申请时间</th><th>操作</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id} className="border-b last:border-0"><td className="p-2"><Link href={`/stock-orders/${row.stock_order_id}`} target="_blank" className="text-blue-700 hover:underline">{row.order_number}</Link></td><td>{row.source_supplier_code} · {row.source_note_number}</td><td>{row.destination_supplier_code} · {row.destination_note_number}</td><td>{row.quantity} 件 · 原来源转出 CNY {row.corrected_amount_cny.toFixed(2)}<div className="mt-1 text-slate-500">目标采购 CNY {row.destination_purchase_unit_price_cny == null ? "待补" : Number(row.destination_purchase_unit_price_cny).toFixed(2)} / 件 · 最新成本 CNY {row.destination_latest_cost_cny == null ? "待补" : Number(row.destination_latest_cost_cny).toFixed(2)} / 件</div></td><td>{new Date(row.requested_at).toLocaleString("zh-CN")}</td><td><button type="button" onClick={() => { setSelected(row); setError(""); setNote(""); setAcknowledged(false); }} className="text-blue-700 hover:underline">核对处理</button></td></tr>)}</tbody>
    </table></div> : <p className="mt-3 text-xs text-slate-500">{total ? "本页无待处理申请，请返回上一页。" : "暂无待处理申请。"}</p>}
    {total > 50 ? <div className="mt-3 flex items-center justify-end gap-2 text-xs"><span>共 {total} 项 · 第 {page}/{Math.ceil(total / 50)} 页</span><button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className="rounded border px-2 py-1 disabled:opacity-40">上一页</button><button type="button" disabled={page >= Math.ceil(total / 50)} onClick={() => setPage((value) => value + 1)} className="rounded border px-2 py-1 disabled:opacity-40">下一页</button></div> : null}
    <AppDialog open={selected !== null} title="财务核对回货来源更正" description="先核实原付款、纸单、包装费及正确来源。批准后自动转移货款归属；付款流水不变，原供应商可能形成待抵／待退余额。" onClose={() => { if (!busy) { setSelected(null); setError(""); } }}>
      {selected ? <div className="space-y-3 text-sm">
        <p className="rounded-lg bg-slate-50 p-3">备货单 {selected.order_number} · {selected.quantity} 件 · 原来源转出货款 CNY {selected.corrected_amount_cny.toFixed(2)}<br/>原来源：{selected.source_supplier_code} · {selected.source_note_number}（原纸单金额 {selected.source_paper_total_cny === null ? "未录入" : `CNY ${Number(selected.source_paper_total_cny).toFixed(2)}`}）<br/>正确来源：{selected.destination_supplier_code} · {selected.destination_note_number}（{selected.destination_document_date}）<br/>目标来源采购价：CNY {selected.destination_purchase_unit_price_cny == null ? "待补" : Number(selected.destination_purchase_unit_price_cny).toFixed(2)}/件；最新成本价：CNY {selected.destination_latest_cost_cny == null ? "待补" : Number(selected.destination_latest_cost_cny).toFixed(2)}/件</p>
        <p><strong>仓库更正原因：</strong>{selected.reason}</p>
        <Link href={`/stock-orders/${selected.stock_order_id}`} target="_blank" className="text-blue-700 underline">打开备货单核对产品和回货记录 ↗</Link>
        {selected.source_document_date && selected.source_supplier_id ? <Link href={`/supplier-reconciliation?from=${selected.source_document_date}&to=${selected.source_document_date}&supplier_id=${selected.source_supplier_id}&search=${encodeURIComponent(selected.source_note_number)}`} target="_blank" className="ml-3 text-blue-700 underline">打开原送货单核对纸单和付款 ↗</Link> : null}
        <label className="block">财务审核说明（必填）<textarea maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} className="mt-1 min-h-20 w-full rounded-lg border px-3 py-2" placeholder="记录付款归属、纸单或包装费的核实结果"/></label>
        <label className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-amber-950"><input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} className="mt-1"/><span>我已核实原付款和纸单影响；明白批准后原付款不会清零，差额需后续单独抵扣或退款，相关纸单需重新核对。</span></label>
        {error ? <p role="alert" className="rounded bg-rose-50 p-2 text-rose-700">{error}</p> : null}
        <div className="flex justify-end gap-2 border-t pt-3"><button type="button" disabled={busy || note.trim().length < 2} onClick={() => void review(false)} className="rounded-lg border px-3 py-2 text-rose-700 disabled:opacity-40">驳回重填</button><button type="button" disabled={busy || !acknowledged || note.trim().length < 2} onClick={() => void review(true)} className="rounded-lg bg-emerald-700 px-3 py-2 text-white disabled:opacity-40">确认更正并留痕</button></div>
      </div> : null}
    </AppDialog>
  </section>;
}
