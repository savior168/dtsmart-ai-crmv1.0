"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { AppDialog } from "@/components/ui/app-dialog";
import { AppSelect } from "@/components/ui/app-select";
import { CompactDateRange } from "@/components/ui/compact-date-range";
import { BUSINESS_DATE_PRESETS, businessDatePreset, type BusinessDatePreset } from "@/lib/reports/date-presets";

type Supplier = { id: string; system_code: string; short_name?: string | null; english_short_name?: string | null; is_active: boolean };
type Note = { id: string; note_number: string; document_date: string };
type Source = { receipt_allocation_id: string; stock_order_item_id: string;
  line_number: number; order_reference_number: string | null; product_snapshot: Record<string, unknown>; purchase_unit_price_cny: number;
  original_quantity: number; available_quantity: number; shipped_quantity: number };
type ReturnLine = { id: string; receipt_allocation_id: string; stock_order_item_id: string | null; order_reference_number: string | null;
  quantity: number; purchase_unit_price_cny: number; amount_cny: number;
  supplier_receipt_allocations?: { product_snapshot: Record<string, unknown> } | null };
type ReturnRecord = { id: string; delivery_note_id: string; returned_on: string; reason: string;
  status: string; recorded_at: string; review_note: string | null; reversal_reason: string | null;
  supplier_id: string; suppliers?: { system_code: string; short_name: string | null; english_short_name: string | null } | null;
  related_order_numbers: string[];
  supplier_delivery_notes?: { note_number: string } | null;
  supplier_return_lines: ReturnLine[] };
type Data = { suppliers: Supplier[]; notes: Note[]; sources: Source[]; returns: ReturnRecord[];
  has_more_notes?: boolean; has_more_returns?: boolean; return_page?: number;
  selected_return_id?: string; selected_supplier_id?: string;
  selected_note?: Note | null; related_order_numbers?: string[]; related_orders_limited?: boolean;
  note_order_numbers?: Record<string, string[]> };
type Action = "REVIEW" | "CANCEL" | "REQUEST_REVERSAL" | "APPROVE_REVERSAL" | "FINALIZE_REVERSAL";
type ActionDraft = { action: Action; record: ReturnRecord; approve?: boolean; note: string };
type ReturnConfirmation = { payload: Record<string, unknown>; supplierCode: string; noteNumber: string;
  lines: { name: string; orderReferenceNumber: string | null; quantity: number; amount: number }[]; total: number; replacing: boolean };

const currency = (amount: number) => `CNY ${Number(amount || 0).toFixed(2)}`;
const statusText: Record<string, string> = {
  PENDING: "待财务确认货款", CREDITED: "已确认退货扣款", DISPUTED: "金额有争议",
  CANCELLED: "已撤回", REVERSAL_REQUESTED: "冲正待财务审批",
  REVERSAL_APPROVED: "冲正已批准，待仓库执行", REVERSED: "已冲正",
};
const statusStyle: Record<string, string> = {
  PENDING: "bg-amber-100 text-amber-800 ring-1 ring-amber-200",
  CREDITED: "bg-emerald-100 text-emerald-800 ring-1 ring-emerald-200",
  DISPUTED: "bg-rose-100 text-rose-800 ring-1 ring-rose-200",
  CANCELLED: "bg-slate-100 text-slate-600 ring-1 ring-slate-200",
  REVERSAL_REQUESTED: "bg-orange-100 text-orange-800 ring-1 ring-orange-200",
  REVERSAL_APPROVED: "bg-violet-100 text-violet-800 ring-1 ring-violet-200",
  REVERSED: "bg-slate-200 text-slate-700 ring-1 ring-slate-300",
};
function todayLocal() {
  const day = new Date();
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}
function productName(snapshot: Record<string, unknown>) {
  const fields = ["item_name", "brand", "model", "quality", "description"];
  return fields.map((field) => String(snapshot?.[field] || "").trim()).filter(Boolean).join(" · ") || "原回货产品";
}

export function SupplierReturnsView({ canManage, canCredit }: { canManage: boolean; canCredit: boolean }) {
  const [activeTab, setActiveTab] = useState<"register" | "records">(canManage ? "register" : "records");
  const [supplierId, setSupplierId] = useState("");
  const [noteId, setNoteId] = useState("");
  const [noteSearch, setNoteSearch] = useState("");
  const [noteSearchDraft, setNoteSearchDraft] = useState("");
  const [noteFrom, setNoteFrom] = useState("");
  const [noteTo, setNoteTo] = useState("");
  const [selectedDatePreset, setSelectedDatePreset] = useState("");
  const [returnPage, setReturnPage] = useState(1);
  const [returnSupplierId, setReturnSupplierId] = useState("");
  const [returnStatus, setReturnStatus] = useState("");
  const [returnFrom, setReturnFrom] = useState("");
  const [returnTo, setReturnTo] = useState("");
  const [selectedReturnDatePreset, setSelectedReturnDatePreset] = useState("");
  const [returnSearch, setReturnSearch] = useState("");
  const [returnSearchDraft, setReturnSearchDraft] = useState("");
  const [deepLinkedReturnId, setDeepLinkedReturnId] = useState("");
  const [data, setData] = useState<Data>({ suppliers: [], notes: [], sources: [], returns: [] });
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [returnedOn, setReturnedOn] = useState(todayLocal);
  const [reason, setReason] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [replacementOldId, setReplacementOldId] = useState("");
  const [replacementRestored, setReplacementRestored] = useState<Record<string, number>>({});
  const [actionDraft, setActionDraft] = useState<ActionDraft | null>(null);
  const [returnConfirmation, setReturnConfirmation] = useState<ReturnConfirmation | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const loadSequence = useRef(0);

  const load = useCallback(async (supplier: string, note: string, search: string, from: string, to: string,
    page: number, targetReturnId = "", recordSupplier = "", recordStatus = "", recordFrom = "", recordTo = "", recordSearch = "") => {
    const sequence = ++loadSequence.current;
    setLoading(true);
    try {
      const query = new URLSearchParams();
      if (supplier) query.set("supplier_id", supplier);
      if (note) query.set("note_id", note);
      if (search) query.set("note_search", search);
      if (from) query.set("note_from", from);
      if (to) query.set("note_to", to);
      if (targetReturnId) query.set("return_id", targetReturnId);
      query.set("return_page", String(page));
      if (recordSupplier) query.set("return_supplier_id", recordSupplier);
      if (recordStatus) query.set("return_status", recordStatus);
      if (recordFrom) query.set("return_from", recordFrom);
      if (recordTo) query.set("return_to", recordTo);
      if (recordSearch) query.set("return_search", recordSearch);
      const response = await fetch(`/api/supplier-returns?${query}`, { cache: "no-store" });
      const body = await response.json() as Data & { error?: string };
      if (!response.ok) throw new Error(body.error || "退货数据加载失败");
      if (sequence === loadSequence.current) {
        setData(body);
        setError("");
      }
    } catch (cause) {
      if (sequence === loadSequence.current) setError(cause instanceof Error ? cause.message : "退货数据加载失败");
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => setNoteSearch(noteSearchDraft.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [noteSearchDraft]);
  useEffect(() => {
    const timer = window.setTimeout(() => setReturnSearch(returnSearchDraft.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [returnSearchDraft]);
  useEffect(() => {
    const target = new URLSearchParams(window.location.search).get("return_id") || "";
    if (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(target)) {
      setDeepLinkedReturnId(target);
      setActiveTab("records");
    }
  }, []);
  useEffect(() => { void load(supplierId, noteId, noteSearch, noteFrom, noteTo, returnPage, deepLinkedReturnId,
    returnSupplierId, returnStatus, returnFrom, returnTo, returnSearch); },
  [load, supplierId, noteId, noteSearch, noteFrom, noteTo, returnPage, deepLinkedReturnId,
    returnSupplierId, returnStatus, returnFrom, returnTo, returnSearch]);

  const selected = useMemo(() => data.sources.flatMap((source) => {
    const quantity = Number(quantities[source.receipt_allocation_id] || 0);
    return quantity > 0 ? [{ source, quantity }] : [];
  }), [data.sources, quantities]);
  const total = selected.reduce((sum, row) => sum + row.quantity * Number(row.source.purchase_unit_price_cny), 0);
  const invalidQuantity = selected.some(({ source, quantity }) => !Number.isSafeInteger(quantity)
    || quantity > source.available_quantity + (replacementRestored[source.receipt_allocation_id] || 0)
    || source.shipped_quantity > 0);
  const selectedNoteLoaded = Boolean(noteId && !loading && data.selected_note?.id === noteId);
  function updateNoteDateRange(from: string, to: string, preset = "") {
    setNoteFrom(from); setNoteTo(to); setSelectedDatePreset(preset);
    setNoteId(""); setQuantities({}); setReplacementOldId(""); setReplacementRestored({});
    setData((current) => ({ ...current, notes: [], sources: [], selected_note: null }));
  }
  function updateReturnDateRange(from: string, to: string, preset = "") {
    setReturnFrom(from); setReturnTo(to); setSelectedReturnDatePreset(preset);
    setReturnPage(1); setDeepLinkedReturnId("");
  }
  useEffect(() => {
    if (selectedNoteLoaded && replacementOldId) {
      document.getElementById("supplier-return-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [selectedNoteLoaded, replacementOldId]);

  async function post(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/supplier-returns", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "退货操作失败");
      setActionDraft(null);
      setReturnConfirmation(null);
      if (body.action === "RECORD" || body.action === "REPLACE") {
        setQuantities({}); setReason(""); setRequestId(crypto.randomUUID()); setReplacementOldId(""); setReplacementRestored({});
      }
      await load(supplierId, noteId, noteSearch, noteFrom, noteTo, returnPage, deepLinkedReturnId,
        returnSupplierId, returnStatus, returnFrom, returnTo, returnSearch);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "退货操作失败");
    } finally {
      setBusy(false);
    }
  }

  function submitReturn(event: React.FormEvent) {
    event.preventDefault();
    if (!supplierId || !noteId || !selectedNoteLoaded || selected.length === 0 || invalidQuantity
      || reason.trim().length < 4 || returnedOn > todayLocal()) {
      setError("请选择有效送货单及退货产品，核对数量、日期并填写至少4字原因"); return;
    }
    const payload = { action: replacementOldId ? "REPLACE" : "RECORD", return_id: replacementOldId,
      request_id: requestId, supplier_id: supplierId,
      note_id: noteId, returned_on: returnedOn, reason: reason.trim(),
      lines: selected.map(({ source, quantity }) => ({
        receipt_allocation_id: source.receipt_allocation_id, quantity,
      })) };
    setReturnConfirmation({ payload,
      supplierCode: data.suppliers.find((supplier) => supplier.id === supplierId)?.system_code || supplierId,
      noteNumber: data.notes.find((note) => note.id === noteId)?.note_number || noteId,
      lines: selected.map(({ source, quantity }) => ({ name: `第 ${source.line_number} 项 · ${productName(source.product_snapshot)}`,
        orderReferenceNumber: source.order_reference_number,
        quantity, amount: quantity * Number(source.purchase_unit_price_cny) })),
      total, replacing: Boolean(replacementOldId) });
  }

  return <main className="mx-auto max-w-7xl space-y-4 p-5 text-sm text-slate-800">
    <div><h1 className="text-xl font-semibold text-slate-950">{canManage ? "退货登记" : canCredit ? "退货核对" : "退货记录"}</h1>
      <p className="mt-1 text-slate-500">{canManage ? "登记实际退货，查看已提交记录。" : canCredit ? "核对退货扣款、处理争议及审批冲正。" : "查看退货记录。"}</p></div>
    <div role="tablist" aria-label="供应商退货功能" className="flex gap-2 border-b">
      {canManage ? <button type="button" role="tab" aria-selected={activeTab === "register"}
        id="supplier-return-register-tab" aria-controls="supplier-return-register-panel" tabIndex={activeTab === "register" ? 0 : -1}
        onClick={() => setActiveTab("register")}
        className={`border-b-2 px-4 py-2 ${activeTab === "register" ? "border-blue-600 font-semibold text-blue-700" : "border-transparent text-slate-600 hover:text-blue-700"}`}>登记退货</button> : null}
      <button type="button" role="tab" aria-selected={activeTab === "records"} aria-controls="supplier-return-records-panel"
        id="supplier-return-records-tab" tabIndex={activeTab === "records" ? 0 : -1} onClick={() => setActiveTab("records")}
        className={`border-b-2 px-4 py-2 ${activeTab === "records" ? "border-blue-600 font-semibold text-blue-700" : "border-transparent text-slate-600 hover:text-blue-700"}`}>
        退货记录{canCredit ? "／财务核对" : ""}</button>
    </div>
    {canManage && activeTab === "register" ? <div id="supplier-return-register-panel" role="tabpanel" aria-labelledby="supplier-return-register-tab" tabIndex={0} className="space-y-4">
    <section className="rounded-xl border bg-white p-4 shadow-sm">
      <div className="grid items-end gap-3 lg:grid-cols-[minmax(180px,1fr)_auto_minmax(240px,1.4fr)]">
        <label>供应商<AppSelect value={supplierId} onChange={(event) => { setSupplierId(event.target.value); setNoteId(""); setNoteSearchDraft(""); setNoteSearch(""); setQuantities({}); setReplacementOldId(""); setReplacementRestored({}); setData((current) => ({ ...current, notes: [], sources: [], selected_note: null })); }}
          forceSearch aria-label="选择退货供应商" className="mt-1 h-10 w-full rounded-lg border px-3">
          <option value="">请选择供应商（代码或名称搜索）</option>{data.suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.system_code} · {supplier.short_name || supplier.english_short_name || "未命名供应商"}{supplier.is_active ? "" : " · 已停用"}</option>)}
        </AppSelect></label>
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <CompactDateRange label="送货日期" fromLabel="送货开始日期" toLabel="送货结束日期" from={noteFrom} to={noteTo}
            onFromChange={(value) => updateNoteDateRange(value, noteTo)}
            onToChange={(value) => updateNoteDateRange(noteFrom, value)}
            presets={BUSINESS_DATE_PRESETS} selectedPreset={selectedDatePreset}
            onPresetChange={(value) => { if (value) { const range = businessDatePreset(value as BusinessDatePreset); updateNoteDateRange(range.from, range.to, value); } else updateNoteDateRange("", ""); }}
            onMonthRangeApply={(range) => updateNoteDateRange(range.from, range.to)} />
          {(noteFrom || noteTo || noteSearchDraft) ? <button type="button" onClick={() => { updateNoteDateRange("", ""); setNoteSearchDraft(""); setNoteSearch(""); }} className="h-9 text-blue-700 hover:underline">清除筛选</button> : null}
        </div>
        <label>送货单<AppSelect value={noteId} onChange={(event) => { setNoteId(event.target.value); setQuantities({}); setReplacementOldId(""); setReplacementRestored({}); }}
          onSearchChange={(value) => { setNoteSearchDraft(value); setNoteId(""); setQuantities({}); setReplacementOldId(""); setReplacementRestored({}); setData((current) => ({ ...current, notes: [], sources: [], selected_note: null })); }}
          forceSearch searchValue={noteSearchDraft} searchMaxLength={80} aria-label="按送货单号或订单编号查找送货单" className="mt-1 h-10 w-full rounded-lg border px-3" disabled={!supplierId || (noteFrom && noteTo ? noteFrom > noteTo : false)}>
          <option value="">请选择送货单</option>{[...data.notes, ...(data.selected_note?.id === noteId && !data.notes.some((note) => note.id === noteId) ? [data.selected_note] : [])].map((note) => {
            const orderNumbers = note.id === noteId && data.related_order_numbers?.length
              ? data.related_order_numbers : data.note_order_numbers?.[note.id] || [];
            const label = `${note.note_number} · ${note.document_date}${orderNumbers.length ? ` · ${orderNumbers.join("、")}` : ""}`;
            return <option key={note.id} value={note.id} data-search-text={label}>{label}</option>;
          })}
        </AppSelect></label>
      </div>
      <p className="mt-2 text-xs text-slate-500">可按送货单号或 D 开头的订单编号查找；日期仅筛选送货单。</p>
      {data.has_more_notes ? <p className="mt-2 text-amber-800">匹配结果较多，仅展示前 100 张；请继续输入完整单号或缩小日期范围。</p> : null}
      {supplierId && !loading && !noteId && data.notes.length === 0 ? <p className="mt-2 text-slate-500">没有匹配的送货单，请核对单号或清除日期筛选。</p> : null}
      {noteId && loading ? <p role="status" className="mt-3 text-slate-500">正在加载送货单来源…</p> : null}
      {selectedNoteLoaded ? <p className="mt-3 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-950">
        已选 {data.selected_note?.note_number} · {data.selected_note?.document_date}
        <span className="ml-3">关联订单：{data.related_order_numbers?.length ? data.related_order_numbers.join("、") : "未填写 D 单号"}{data.related_orders_limited ? "（仅显示部分，请核对原单）" : ""}</span>
      </p> : null}
    </section>
    {canManage && selectedNoteLoaded ? <form id="supplier-return-form" onSubmit={submitReturn} className="space-y-3 rounded-xl border bg-white p-4 shadow-sm">
      <div><h2 className="font-semibold">{replacementOldId ? "更正待确认退货" : "登记实际退货"}</h2><p className="mt-1 text-xs text-slate-500">每行对应一条原回货来源；同款来自不同订单或采购价时分别登记，不合并可退数量。只填写本次退货数量、日期和原因；已交货代来源暂不可直接退回。</p></div>
      {replacementOldId ? <div className="flex items-center justify-between rounded-lg bg-amber-50 px-3 py-2 text-amber-900"><span>新记录提交成功时，原记录才会在同一事务中撤回；失败则保持原状。</span>
        <button type="button" onClick={() => { setReplacementOldId(""); setReplacementRestored({}); setQuantities({}); setReason(""); setRequestId(crypto.randomUUID()); }} className="underline">退出更正</button></div> : null}
      <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left"><thead className="bg-slate-50 text-slate-600"><tr>
        <th className="p-2">原产品／来源</th><th>原单价</th><th>可退数量</th><th>本次退货</th><th>金额</th>
      </tr></thead><tbody>{data.sources.map((source) => {
        const quantity = Number(quantities[source.receipt_allocation_id] || 0);
        const available = source.available_quantity + (replacementRestored[source.receipt_allocation_id] || 0);
        const disabled = source.shipped_quantity > 0 || available < 1;
        return <tr key={source.receipt_allocation_id} className="border-t"><td className="p-2"><span className="font-medium text-blue-800">{source.order_reference_number || "未填写 D 单号"}</span> · 第 {source.line_number} 项 · {productName(source.product_snapshot)}</td>
          <td>{currency(source.purchase_unit_price_cny)}</td><td>{available}{source.shipped_quantity > 0 ? <small className="block text-amber-700">已交货代，暂不可退</small> : null}</td>
          <td><input type="number" min={0} max={available} step={1} disabled={disabled || busy}
            value={quantities[source.receipt_allocation_id] ?? ""} placeholder="0" aria-label={`第 ${source.line_number} 项本次退货数量`}
            onChange={(event) => setQuantities((current) => ({ ...current, [source.receipt_allocation_id]: event.target.value }))}
            className="h-9 w-24 rounded-lg border px-2 disabled:bg-slate-100" /></td>
          <td>{quantity > 0 ? currency(quantity * Number(source.purchase_unit_price_cny)) : "—"}</td></tr>;
      })}</tbody></table></div>
      {data.sources.length === 0 ? <p className="rounded-lg bg-slate-50 p-3 text-slate-500">这张送货单没有可退的回货来源。</p> : null}
      <div className="grid gap-3 md:grid-cols-[220px_1fr]"><label>实际退货日期<input required type="date" max={todayLocal()} value={returnedOn}
        onChange={(event) => setReturnedOn(event.target.value)} className="mt-1 h-10 w-full rounded-lg border px-3" /></label>
        <label>退货原因／质量问题（必填）<input required minLength={4} maxLength={1000} value={reason}
          onChange={(event) => setReason(event.target.value)} placeholder="例如：检测不合格，实际退回供应商"
          className="mt-1 h-10 w-full rounded-lg border px-3" /></label></div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"><span>本次 {selected.reduce((sum, row) => sum + row.quantity, 0)} 件 · 原采购价计算待确认扣款 <strong>{currency(total)}</strong></span>
        <button type="submit" disabled={busy || loading || !selected.length || invalidQuantity || !reason.trim()}
          className="rounded-lg bg-blue-700 px-4 py-2 text-white disabled:cursor-not-allowed disabled:opacity-40">{busy ? "登记中…" : replacementOldId ? "原子更正并留痕" : "确认实物退货并留痕"}</button></div>
    </form> : null}
    </div> : null}
    {activeTab === "records" ? <section id="supplier-return-records-panel" role="tabpanel" aria-labelledby="supplier-return-records-tab" tabIndex={0} className="rounded-xl border bg-white p-4 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">退货记录{canCredit ? "与财务核对" : ""}</h2><p className="mt-1 text-xs text-slate-500">记录筛选独立于登记条件；仅显示你有权限查看的记录。</p></div>
      <button type="button" onClick={() => void load(supplierId, noteId, noteSearch, noteFrom, noteTo, returnPage, deepLinkedReturnId,
        returnSupplierId, returnStatus, returnFrom, returnTo, returnSearch)} disabled={loading} aria-label="刷新退货记录" className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm text-blue-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"><RefreshCw size={15} className={loading ? "animate-spin" : ""} />刷新</button></div>
      <div className="mt-3 grid items-end gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(160px,1fr)_minmax(145px,1fr)_minmax(180px,1.2fr)_minmax(470px,2.2fr)_auto]">
        <label className="text-xs text-slate-600">供应商<AppSelect value={returnSupplierId} onChange={(event) => { setReturnSupplierId(event.target.value); setReturnPage(1); setDeepLinkedReturnId(""); }}
          forceSearch aria-label="按供应商筛选退货记录（代码或名称）" className="mt-1 h-10 w-full rounded-lg border px-3">
          <option value="">全部供应商（代码或名称搜索）</option>{data.suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.system_code} · {supplier.short_name || supplier.english_short_name || "未命名供应商"}{supplier.is_active ? "" : " · 已停用"}</option>)}
        </AppSelect></label>
        <label className="text-xs text-slate-600">退货状态<AppSelect value={returnStatus} onChange={(event) => { setReturnStatus(event.target.value); setReturnPage(1); setDeepLinkedReturnId(""); }}
          aria-label="按状态筛选退货记录" className="mt-1 h-10 w-full rounded-lg border px-3">
          <option value="">全部状态</option>{Object.entries(statusText).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </AppSelect></label>
        <label className="text-xs text-slate-600">送货单号／D 或 PI<input value={returnSearchDraft} maxLength={80} placeholder="搜索送货单、订单编号" aria-label="搜索退货记录送货单或订单编号"
          onChange={(event) => { setReturnSearchDraft(event.target.value); setReturnPage(1); setDeepLinkedReturnId(""); }} className="mt-1 h-10 w-full rounded-lg border px-3" /></label>
        <CompactDateRange label="退货日期" fromLabel="退货开始日期" toLabel="退货结束日期" from={returnFrom} to={returnTo}
          onFromChange={(value) => updateReturnDateRange(value, returnTo)}
          onToChange={(value) => updateReturnDateRange(returnFrom, value)}
          presets={BUSINESS_DATE_PRESETS} selectedPreset={selectedReturnDatePreset}
          onPresetChange={(value) => { if (value) { const range = businessDatePreset(value as BusinessDatePreset); updateReturnDateRange(range.from, range.to, value); } else updateReturnDateRange("", ""); }}
          onMonthRangeApply={(range) => updateReturnDateRange(range.from, range.to)} labelPlacement="above" className="w-full sm:col-span-2 xl:col-span-1" />
        <button type="button" onClick={() => { setReturnSupplierId(""); setReturnStatus(""); updateReturnDateRange("", ""); setReturnSearchDraft(""); setReturnSearch(""); }}
          className="h-10 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-sm text-blue-700 hover:bg-slate-50">清除筛选</button>
      </div>
      <div className="mt-3 space-y-2">{!loading && data.returns.map((record) => <div key={record.id} className={`rounded-lg border p-3 ${record.id === deepLinkedReturnId ? "border-blue-300 bg-blue-50/40 ring-1 ring-blue-200" : ""}`}>
        <div className="flex flex-wrap justify-between gap-2"><div><span>供应商：</span><strong>{record.suppliers?.system_code || "未知代码"}</strong><span className="ml-1">{record.suppliers?.short_name || record.suppliers?.english_short_name || "未命名供应商"}</span>
          <span className="mx-2 text-slate-300">·</span><span className="text-slate-500">原送货单：</span><strong>{record.supplier_delivery_notes?.note_number || "历史送货单"}</strong>
          <span className="mx-2 text-slate-300">·</span><span className="text-slate-500">关联 PI：</span><strong className="text-blue-800">{record.related_order_numbers.length ? record.related_order_numbers.join("、") : "未关联"}</strong>
          <span className="ml-2 text-slate-500">{record.returned_on}</span><span className={`ml-2 inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${statusStyle[record.status] || "bg-slate-100 text-slate-600 ring-1 ring-slate-200"}`}>{statusText[record.status] || record.status}</span></div>
          <strong>{currency(record.supplier_return_lines.reduce((sum, line) => sum + Number(line.amount_cny), 0))}</strong></div>
        <p className="mt-1 text-slate-600">{record.reason} · {record.supplier_return_lines.reduce((sum, line) => sum + line.quantity, 0)} 件／{record.supplier_return_lines.length} 来源</p>
        <details className="mt-2"><summary className="cursor-pointer text-blue-700">查看退货产品与金额</summary>
          <div className="mt-2 space-y-1">{record.supplier_return_lines.map((line) => <div key={line.id} className="flex justify-between gap-3 rounded bg-slate-50 px-2 py-1">
            <span>{productName(line.supplier_receipt_allocations?.product_snapshot || {})} · {line.quantity} 件 × {currency(line.purchase_unit_price_cny)}</span>
            <span className="tabular-nums">{currency(line.amount_cny)}</span></div>)}</div></details>
        {record.review_note ? <p className="mt-1 text-amber-800">财务意见：{record.review_note}</p> : null}
        {record.reversal_reason ? <p className="mt-1 text-slate-500">冲正原因：{record.reversal_reason}</p> : null}
        <div className="mt-2 flex flex-wrap gap-3">
          {canManage && ["PENDING", "DISPUTED"].includes(record.status) ? <button type="button" onClick={() => {
            setSupplierId(record.supplier_id); setNoteSearchDraft(""); setNoteSearch(""); setNoteFrom(""); setNoteTo(""); setSelectedDatePreset(""); setNoteId(record.delivery_note_id); setReturnedOn(record.returned_on);
            setQuantities(Object.fromEntries(record.supplier_return_lines.map((line) => [line.receipt_allocation_id, String(line.quantity)])));
            setReplacementRestored(Object.fromEntries(record.supplier_return_lines.map((line) => [line.receipt_allocation_id, line.quantity])));
            setReason(record.reason); setReplacementOldId(record.id); setRequestId(crypto.randomUUID()); setActiveTab("register");
          }} className="text-blue-700">更正并重登</button> : null}
          {canManage && ["PENDING", "DISPUTED"].includes(record.status) ? <button type="button" onClick={() => setActionDraft({ action: "CANCEL", record, note: "" })} className="text-rose-700">撤回误登记</button> : null}
          {canManage && record.status === "CREDITED" ? <button type="button" onClick={() => setActionDraft({ action: "REQUEST_REVERSAL", record, note: "" })} className="text-amber-800">申请留痕冲正</button> : null}
          {canManage && record.status === "REVERSAL_APPROVED" ? <button type="button" onClick={() => setActionDraft({ action: "FINALIZE_REVERSAL", record, note: "" })} className="text-amber-800">执行已批准冲正</button> : null}
          {canCredit && ["PENDING", "DISPUTED"].includes(record.status) ? <><button type="button" onClick={() => setActionDraft({ action: "REVIEW", record, approve: true, note: "" })} className="text-emerald-700">确认扣款</button>
            <button type="button" onClick={() => setActionDraft({ action: "REVIEW", record, approve: false, note: "" })} className="text-amber-800">标记争议</button></> : null}
          {canCredit && record.status === "REVERSAL_REQUESTED" ? <><button type="button" onClick={() => setActionDraft({ action: "APPROVE_REVERSAL", record, approve: true, note: "" })} className="text-emerald-700">批准冲正</button>
            <button type="button" onClick={() => setActionDraft({ action: "APPROVE_REVERSAL", record, approve: false, note: "" })} className="text-rose-700">驳回冲正</button></> : null}
          {canCredit && record.status === "REVERSAL_APPROVED" ? <button type="button" onClick={() => setActionDraft({ action: "APPROVE_REVERSAL", record, approve: false, note: "" })} className="text-rose-700">撤销冲正批准</button> : null}
        </div></div>)}
        {!loading && data.returns.length === 0 ? <p className="rounded-lg bg-slate-50 p-3 text-slate-500">当前记录筛选条件下没有退货记录。</p> : null}
        {loading ? <p role="status" className="rounded-lg bg-slate-50 p-3 text-slate-500">正在加载退货记录…</p> : null}
      </div>{(data.returns.length > 0 || returnPage > 1) ? <div className="mt-3 flex items-center justify-end gap-3"><button type="button" disabled={loading || returnPage <= 1}
        onClick={() => setReturnPage((value) => value - 1)} className="rounded border px-3 py-1.5 disabled:opacity-40">上一页</button>
        <span>第 {returnPage} 页</span><button type="button" disabled={loading || !data.has_more_returns}
          onClick={() => setReturnPage((value) => value + 1)} className="rounded border px-3 py-1.5 disabled:opacity-40">下一页</button></div> : null}</section> : null}
    {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p> : null}
    <AppDialog open={returnConfirmation !== null} title={returnConfirmation?.replacing ? "确认更正退货记录" : "确认实际退货登记"}
      description="请核对供应商、原送货单、逐项数量和待确认扣款。提交后留痕；财务确认前不改变应付款。"
      onClose={() => { if (!busy) setReturnConfirmation(null); }}>
      {returnConfirmation ? <div className="space-y-3 text-sm">
        <p className="rounded-lg bg-slate-50 p-3">供应商 <strong>{returnConfirmation.supplierCode}</strong> · 原送货单 <strong>{returnConfirmation.noteNumber}</strong> · 退货日期 {returnedOn}</p>
        <div className="max-h-52 space-y-1 overflow-y-auto">{returnConfirmation.lines.map((line, index) => <div key={index} className="flex justify-between gap-3 border-b py-1"><span>{line.name} · {line.quantity} 件 · 关联 PI：{line.orderReferenceNumber || "未关联"}</span><span className="whitespace-nowrap">{currency(line.amount)}</span></div>)}</div>
        <p className="text-right">合计 <strong>{currency(returnConfirmation.total)}</strong>（待财务核实）</p>
        {error ? <p role="alert" className="rounded-lg bg-rose-50 p-2 text-rose-700">{error}</p> : null}
        {returnConfirmation.replacing ? <p className="rounded-lg bg-amber-50 p-2 text-amber-900">新记录成功时才撤回原记录；若提交失败，原记录保持不变。</p> : null}
        <div className="flex justify-end gap-2 border-t pt-3"><button type="button" disabled={busy} onClick={() => setReturnConfirmation(null)} className="rounded-lg border px-4 py-2">返回修改</button><button type="button" disabled={busy} onClick={() => void post(returnConfirmation.payload)} className="rounded-lg bg-blue-700 px-4 py-2 text-white disabled:opacity-40">{busy ? "提交中…" : "核对无误，确认提交"}</button></div>
      </div> : null}
    </AppDialog>
    <AppDialog open={actionDraft !== null} title={actionDraft?.action === "CANCEL" ? "撤回未确认退货" : actionDraft?.action === "REQUEST_REVERSAL" ? "申请已确认退货冲正" : actionDraft?.action === "FINALIZE_REVERSAL" ? "执行已批准冲正" : actionDraft?.action === "REVIEW" ? "财务核对退货扣款" : "审核退货冲正"}
      description="不覆盖原回货或付款记录。数量与账款将按当前状态校验；如期间数据已变化，操作会整笔回滚。" onClose={() => { if (!busy) setActionDraft(null); }}>
      {actionDraft ? <form onSubmit={(event) => { event.preventDefault(); void post({ action: actionDraft.action,
        return_id: actionDraft.record.id, approve: actionDraft.approve,
        ...(actionDraft.action === "REVIEW" || actionDraft.action === "APPROVE_REVERSAL"
          ? { note: actionDraft.note.trim() } : { reason: actionDraft.note.trim() }) }); }} className="space-y-3 text-sm">
        <p>原送货单 {actionDraft.record.supplier_delivery_notes?.note_number || "—"} · {currency(actionDraft.record.supplier_return_lines.reduce((sum, line) => sum + Number(line.amount_cny), 0))}</p>
        {actionDraft.action !== "FINALIZE_REVERSAL" ? <label className="block">{actionDraft.action === "REVIEW" && actionDraft.approve ? "供应商确认扣款的核对依据（必填）" : "原因／核对意见（必填）"}
          <textarea required minLength={4} maxLength={actionDraft.action === "REVIEW" || actionDraft.action === "APPROVE_REVERSAL" ? 500 : 1000}
            value={actionDraft.note} onChange={(event) => setActionDraft((current) => current && { ...current, note: event.target.value })}
            className="mt-1 min-h-20 w-full rounded-lg border p-3" /></label> : null}
        <div className="flex justify-end gap-2 border-t pt-3"><button type="button" disabled={busy} onClick={() => setActionDraft(null)} className="rounded-lg border px-4 py-2">取消</button>
          <button type="submit" disabled={busy} className="rounded-lg bg-blue-700 px-4 py-2 text-white disabled:opacity-40">{busy ? "处理中…" : "确认并留痕"}</button></div>
      </form> : null}</AppDialog>
  </main>;
}
