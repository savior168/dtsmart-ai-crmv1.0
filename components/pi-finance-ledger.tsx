"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PiPaymentStatusBadge } from "@/components/pi-payment-status";
import type { PiPaymentStatus } from "@/lib/finance/pi-payment-status";

type OrderOption = { id: string; order_number: string; customer_short_name: string; currency: string; total_amount: number };
type Entry = { id: string; entry_kind: "RECEIPT" | "INTERNATIONAL_LOGISTICS" | "OTHER_COST";
  entry_date: string; currency: string; amount: number; amount_cny: number;
  applied_order_amount: number | null; reference_number: string | null; item_name: string | null;
  note: string | null; direction: number; reverses_entry_id: string | null };
type Summary = { received_order_currency: number; received_cny: number; outstanding_order_currency: number;
  latest_cost_cny: number | null; actual_purchase_cost_cny: number | null;
  warehouse_expenses_cny: number | null; international_logistics_cny: number;
  finance_other_cny: number; commission_reference_cny: number | null; net_profit_cny: number | null;
  calculation_ready: boolean };
type Detail = { order: OrderOption & { total_cny: number | null; status: string }; entries: Entry[];
  payment_status: PiPaymentStatus;
  cost_review: { reviewed: boolean; snapshot_hash: string | null; reviewed_at: string | null };
  summary: Summary; can_view_net_profit: boolean; can_record_receipt: boolean; can_record_expense: boolean;
  payment_accounts: Array<{ id: string; label: string; currency: string }> };
type Kind = Entry["entry_kind"];
type HistoricalOverview = { historical_count: number;
  receipt: { count: number; examples: Array<{ id: string; order_number: string; currency: string }> };
  logistics: { count: number; examples: Array<{ id: string; order_number: string; currency: string }> };
  other: { count: number; examples: Array<{ id: string; order_number: string; currency: string }> } };
const label: Record<Kind, string> = { RECEIPT: "客户回款", INTERNATIONAL_LOGISTICS: "国际物流费", OTHER_COST: "其他财务费用" };
const amountText = (value: number | null) => value === null ? "待核算" : `CNY ${Number(value).toFixed(2)}`;
const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

export function PiFinanceLedger() {
  const [orders, setOrders] = useState<OrderOption[]>([]);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [historicalOverview, setHistoricalOverview] = useState<HistoricalOverview | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [kind, setKind] = useState<Kind>("RECEIPT");
  const [entryDate, setEntryDate] = useState(today);
  const [currency, setCurrency] = useState("CNY");
  const [amount, setAmount] = useState("");
  const [amountCny, setAmountCny] = useState("");
  const [paymentAccountId, setPaymentAccountId] = useState("");
  const [itemName, setItemName] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [reverseId, setReverseId] = useState("");
  const [reverseReason, setReverseReason] = useState("");
  const [costsVerified, setCostsVerified] = useState(false);
  const detailRequest = useRef(0);
  const pendingRecordRequest = useRef<string | null>(null);
  const pendingReverseRequest = useRef<string | null>(null);

  const loadOrders = useCallback(async (term: string) => {
    const response = await fetch(`/api/finance/pi-ledger?search=${encodeURIComponent(term)}`, { cache: "no-store" });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "PI列表加载失败");
    setOrders(body.orders || []);
  }, []);
  const loadDetail = useCallback(async (id: string) => {
    const requestNumber = ++detailRequest.current;
    if (!id) { setDetail(null); return; }
    const response = await fetch(`/api/finance/pi-ledger?order_id=${encodeURIComponent(id)}`, { cache: "no-store" });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "PI财务明细加载失败");
    if (requestNumber === detailRequest.current) setDetail(body);
  }, []);
  async function loadHistoricalOverview() {
    setOverviewLoading(true); setError("");
    try {
      const response = await fetch("/api/finance/pi-ledger?overview=legacy", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "历史PI统计加载失败");
      setHistoricalOverview(body);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "历史PI统计加载失败"); }
    finally { setOverviewLoading(false); }
  }
  useEffect(() => { void loadOrders("").catch((cause) => setError(cause.message)); }, [loadOrders]);
  useEffect(() => {
    let active = true;
    if (!selectedId) { setDetail(null); return; }
    setLoading(true); setError("");
    void loadDetail(selectedId).catch((cause) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [selectedId, loadDetail]);
  function selectOrder(id: string, fallbackCurrency?: string) {
    detailRequest.current++; setDetail(null); setSelectedId(id); setReverseId(""); setReverseReason(""); setAmount(""); setAmountCny("");
    setCostsVerified(false);
    const order = orders.find((item) => item.id === id);
    setCurrency(order?.currency || fallbackCurrency || "CNY");
  }
  useEffect(() => {
    if (detail?.can_record_receipt === false && detail.can_record_expense) setKind("INTERNATIONAL_LOGISTICS");
  }, [detail?.can_record_receipt, detail?.can_record_expense]);
  useEffect(() => { pendingRecordRequest.current = null; },
    [selectedId, kind, entryDate, currency, amount, amountCny, paymentAccountId, itemName, reference, note]);
  useEffect(() => { pendingReverseRequest.current = null; }, [reverseId, reverseReason]);
  useEffect(() => { setCostsVerified(false); }, [detail?.cost_review.snapshot_hash]);
  function changeKind(next: Kind) {
    setKind(next); setCurrency(next === "RECEIPT" ? detail?.order.currency || "CNY" : "CNY");
    setAmount(""); setAmountCny(""); setItemName(""); setPaymentAccountId(""); setError("");
  }
  async function submit() {
    if (!detail || busy) return;
    setBusy(true); setError("");
    try {
      const requestId = pendingRecordRequest.current || crypto.randomUUID();
      pendingRecordRequest.current = requestId;
      const response = await fetch("/api/finance/pi-ledger", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RECORD", request_id: requestId, sales_order_id: detail.order.id,
          entry_kind: kind, entry_date: entryDate, currency: currency.trim().toUpperCase(), amount: Number(amount),
          amount_cny: Number(amountCny), applied_order_amount: kind === "RECEIPT" ? Number(amount) : null,
          payment_account_id: kind === "RECEIPT" ? paymentAccountId || null : null,
          item_name: kind === "OTHER_COST" ? itemName : null, reference_number: reference, note }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "保存失败");
      await loadDetail(detail.order.id); pendingRecordRequest.current = null;
      setAmount(""); setAmountCny(""); setReference(""); setItemName(""); setNote("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "保存失败"); }
    finally { setBusy(false); }
  }
  async function reverse() {
    if (!detail || !reverseId || busy) return;
    setBusy(true); setError("");
    try {
      const requestId = pendingReverseRequest.current || crypto.randomUUID();
      pendingReverseRequest.current = requestId;
      const response = await fetch("/api/finance/pi-ledger", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REVERSE", entry_id: reverseId, request_id: requestId, reason: reverseReason }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "冲正失败");
      await loadDetail(detail.order.id); pendingReverseRequest.current = null; setReverseId(""); setReverseReason("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "冲正失败"); }
    finally { setBusy(false); }
  }
  async function confirmCosts() {
    if (!detail || busy || !detail.can_record_expense || !detail.cost_review.snapshot_hash || !costsVerified) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/finance/pi-ledger", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "CONFIRM_COSTS", sales_order_id: detail.order.id,
          expected_snapshot_hash: detail.cost_review.snapshot_hash }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "费用核齐失败");
      await loadDetail(detail.order.id);
      setCostsVerified(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "费用核齐失败"); }
    finally { setBusy(false); }
  }
  const canWrite = kind === "RECEIPT" ? detail?.can_record_receipt : detail?.can_record_expense;
  const reversed = new Set(detail?.entries.filter((entry) => entry.reverses_entry_id).map((entry) => entry.reverses_entry_id) || []);
  return <main className="mx-auto max-w-[1500px] space-y-4 p-4 lg:p-6">
    <header><h1 className="text-2xl font-bold text-slate-900">客户回款</h1>
      <p className="mt-1 text-sm text-slate-500">按 PI 记录实际回款与财务费用；应计提成金额按最新成本口径展示，纯利按实际采购成本计算且需单独授权。</p></header>
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void loadOrders(search.trim()).catch((cause) => setError(cause.message)); }}>
        <input aria-label="搜索PI编号" placeholder="搜索PI编号" value={search} onChange={(event) => setSearch(event.target.value)}
          className="h-9 min-w-48 rounded-lg border border-slate-300 px-3 text-sm" />
        <button type="submit" className="rounded-lg bg-blue-600 px-4 text-sm text-white">搜索</button>
        <select aria-label="选择PI" value={selectedId} onChange={(event) => selectOrder(event.target.value)}
          className="h-9 min-w-72 flex-1 rounded-lg border border-slate-300 px-3 text-sm">
          <option value="">请选择PI</option>
          {orders.map((order) => <option key={order.id} value={order.id}>{order.order_number} · {order.customer_short_name}</option>)}
        </select>
      </form>
    </section>
    <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
      <div className="flex flex-wrap items-center gap-3"><h2 className="font-semibold">历史PI财务记录</h2>
        <button type="button" disabled={overviewLoading} onClick={() => void loadHistoricalOverview()} className="text-blue-700 hover:underline disabled:opacity-50">{overviewLoading ? "统计中…" : "查看统计"}</button>
        <span className="text-xs text-slate-500">仅统计记录是否存在；费用可选，无记录不等于费用为零，也不影响历史PI交货代。</span></div>
      {historicalOverview ? <div className="mt-3 grid gap-3 md:grid-cols-3">
        {(["receipt", "logistics", "other"] as const).map((key) => <div key={key} className="rounded-lg bg-slate-50 p-3">
          <div>{key === "receipt" ? "无回款登记" : key === "logistics" ? "无国际物流费记录" : "无其他费用记录"}：<b>{historicalOverview[key].count} 单</b></div>
          <div className="mt-1 flex flex-wrap gap-2 text-xs">{historicalOverview[key].examples.map((item) => <button key={item.id} type="button" onClick={() => selectOrder(item.id, item.currency)} className="text-blue-700 hover:underline">{item.order_number}</button>)}</div>
        </div>)}
      </div> : null}
    </section>
    {error ? <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
    {loading ? <p role="status" className="text-sm text-slate-500">正在加载PI财务明细…</p> : null}
    {detail ? <>
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-3"><h2 className="text-base font-semibold">{detail.order.order_number}</h2><span className="text-sm text-slate-500">{detail.order.customer_short_name}</span><PiPaymentStatusBadge payment={detail.payment_status} showRate/></div>
        <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-lg bg-slate-50 p-3">PI销售额<br/><b>{amountText(detail.order.total_cny)}</b></div>
          <div className="rounded-lg bg-blue-50 p-3">累计回款<br/><b>{detail.order.currency} {Number(detail.summary.received_order_currency).toFixed(2)}</b><small className="block">实际到账 CNY {Number(detail.summary.received_cny).toFixed(2)}</small></div>
          <div className="rounded-lg bg-amber-50 p-3">待收金额<br/><b>{detail.order.currency} {Number(detail.summary.outstanding_order_currency).toFixed(2)}</b></div>
          <div className="rounded-lg bg-emerald-50 p-3">应计提成参考{detail.cost_review.reviewed && detail.summary.calculation_ready ? "" : "（暂估）"}<br/><b>{amountText(detail.summary.commission_reference_cny)}</b><small className="block">PI销售额－最新成本－仓库与财务费用；尚未计算提成比例</small></div>
        </div>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
          <span>最新成本 {amountText(detail.summary.latest_cost_cny)}</span>
          <span>仓库费用 {amountText(detail.summary.warehouse_expenses_cny)}</span>
          <span>国际物流 CNY {Number(detail.summary.international_logistics_cny).toFixed(2)}</span>
          <span>财务其他 CNY {Number(detail.summary.finance_other_cny).toFixed(2)}</span>
          {detail.can_view_net_profit ? <><span>实际采购成本 {amountText(detail.summary.actual_purchase_cost_cny)}</span>
            <b className="text-emerald-800">{detail.cost_review.reviewed && detail.summary.net_profit_cny !== null ? "实际纯利" : "纯利暂估"} {amountText(detail.summary.net_profit_cny)}</b></> : null}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
          <span className={detail.cost_review.reviewed ? "text-emerald-700" : "text-amber-700"}>
            {detail.cost_review.reviewed ? detail.summary.calculation_ready ? "财务费用已核齐。" : "财务费用已核齐；其他成本或交货数据仍待补齐。"
              : "财务费用未核齐：未登记不代表 CNY 0，利润仅按已登记流水暂估。"}
          </span>
          {detail.can_record_expense && !detail.cost_review.reviewed ? <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1"><input type="checkbox" checked={costsVerified}
              onChange={(event) => setCostsVerified(event.target.checked)} />已核实国际物流费和其他财务费用；未登记的费用确认为 0</label>
            <button type="button" disabled={busy || !costsVerified}
              onClick={() => void confirmCosts()} className="rounded border border-emerald-300 px-2 py-1 text-emerald-800 disabled:opacity-50">确认费用已核齐</button>
          </div> : null}
        </div>
        {!detail.summary.calculation_ready ? <p className="mt-2 text-xs text-amber-700">成本来源、仓库费用或交货进度尚未齐全，应计提成金额暂不核算。</p> : null}
      </section>
      {detail.can_record_receipt || detail.can_record_expense ? <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-base font-semibold">登记财务流水</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm">类型<select value={kind} onChange={(event) => changeKind(event.target.value as Kind)} className="mt-1 block h-9 w-full rounded-lg border px-2">
            {detail.can_record_receipt ? <option value="RECEIPT">客户回款</option> : null}
            {detail.can_record_expense ? <><option value="INTERNATIONAL_LOGISTICS">国际物流费</option><option value="OTHER_COST">其他财务费用</option></> : null}</select></label>
          <label className="text-sm">发生日期<input type="date" value={entryDate} onChange={(event) => setEntryDate(event.target.value)} className="mt-1 block h-9 w-full rounded-lg border px-2" /></label>
          <label className="text-sm">币种{kind === "RECEIPT" ? <span className="mt-1 flex h-9 items-center rounded-lg border bg-slate-50 px-2">{detail.order.currency}（按PI币种）</span> : <input value={currency} maxLength={3} onChange={(event) => setCurrency(event.target.value.toUpperCase())} className="mt-1 block h-9 w-full rounded-lg border px-2" />}</label>
          <label className="text-sm">{kind === "RECEIPT" ? `本次回款（${detail.order.currency}）` : "原币金额"}<input type="number" min="0.01" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} className="mt-1 block h-9 w-full rounded-lg border px-2" /></label>
          <label className="text-sm">实际人民币金额<input type="number" min="0.01" step="0.01" value={amountCny} onChange={(event) => setAmountCny(event.target.value)} className="mt-1 block h-9 w-full rounded-lg border px-2" /></label>
          {kind === "RECEIPT" ? <><label className="text-sm">收款账户<select value={paymentAccountId} onChange={(event) => setPaymentAccountId(event.target.value)} className="mt-1 block h-9 w-full rounded-lg border px-2"><option value="">未指定</option>
              {detail.payment_accounts.map((account) => <option key={account.id} value={account.id}>{account.label} · {account.currency}</option>)}</select></label></> : null}
          {kind === "OTHER_COST" ? <label className="text-sm">费用项目<input value={itemName} maxLength={100} onChange={(event) => setItemName(event.target.value)} className="mt-1 block h-9 w-full rounded-lg border px-2" /></label> : null}
          <label className="text-sm">银行/付款凭证号<input value={reference} maxLength={120} onChange={(event) => setReference(event.target.value)} className="mt-1 block h-9 w-full rounded-lg border px-2" /></label>
          <label className="text-sm lg:col-span-2">说明<input value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} className="mt-1 block h-9 w-full rounded-lg border px-2" /></label>
        </div>
        <button type="button" disabled={!canWrite || busy} onClick={() => void submit()} className="mt-3 rounded-lg bg-blue-600 px-4 py-2 text-sm text-white disabled:opacity-50">{busy ? "保存中…" : "确认登记"}</button>
        <p className="mt-2 text-xs text-slate-500">流水保存后不可直接编辑；发现错误请填写原因冲正，再重新登记。对客PI收费不作为实际费用重复扣减。</p>
      </section> : null}
      <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-base font-semibold">回款与费用流水</h2>
        <table className="mt-3 w-full min-w-[800px] text-left text-sm"><thead><tr className="border-b bg-slate-50 text-slate-600"><th className="p-2">日期</th><th className="p-2">类型</th><th className="p-2">原币</th><th className="p-2">人民币</th><th className="p-2">抵扣PI</th><th className="p-2">项目 / 凭证 / 说明</th><th className="p-2">操作</th></tr></thead>
          <tbody>{detail.entries.map((entry) => <tr key={entry.id} className="border-b"><td className="p-2">{entry.entry_date}</td><td className="p-2">{entry.direction === -1 ? "冲正 · " : ""}{label[entry.entry_kind]}</td>
            <td className="p-2 tabular-nums">{entry.direction === -1 ? "−" : ""}{entry.currency} {Number(entry.amount).toFixed(2)}</td>
            <td className="p-2 tabular-nums">{entry.direction === -1 ? "−" : ""}CNY {Number(entry.amount_cny).toFixed(2)}</td>
            <td className="p-2 tabular-nums">{entry.applied_order_amount == null ? "—" : `${entry.direction === -1 ? "−" : ""}${detail.order.currency} ${Number(entry.applied_order_amount).toFixed(2)}`}</td>
            <td className="p-2 text-slate-600">{[entry.item_name, entry.reference_number, entry.note].filter(Boolean).join(" · ") || "—"}</td>
            <td className="p-2">{entry.direction === 1 && !reversed.has(entry.id) && (entry.entry_kind === "RECEIPT" ? detail.can_record_receipt : detail.can_record_expense)
              ? <button type="button" onClick={() => { setReverseId(entry.id); setReverseReason(""); }} className="text-amber-700 hover:underline">冲正</button> : "—"}</td></tr>)}</tbody></table>
        {!detail.entries.length ? <p className="py-6 text-center text-sm text-slate-500">暂无财务流水</p> : null}
        {reverseId ? <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 p-3 text-sm"><span>冲正原因</span>
          <input aria-label="冲正原因" value={reverseReason} onChange={(event) => setReverseReason(event.target.value)} className="h-9 min-w-60 flex-1 rounded-lg border px-2" />
          <button type="button" disabled={busy || reverseReason.trim().length < 2} onClick={() => void reverse()} className="rounded-lg bg-amber-600 px-3 py-2 text-white disabled:opacity-50">确认冲正</button>
          <button type="button" onClick={() => setReverseId("")} className="rounded-lg border px-3 py-2">取消</button></div> : null}
      </section>
    </> : null}
  </main>;
}
