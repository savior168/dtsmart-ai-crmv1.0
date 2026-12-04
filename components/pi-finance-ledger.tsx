"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CompactDateRange } from "@/components/ui/compact-date-range";
import { AppPagination } from "@/components/ui/app-pagination";
import { AppSelect } from "@/components/ui/app-select";
import { SearchableMultiSelectFilter } from "@/components/ui/searchable-multi-select-filter";
import { PiPaymentStatusBadge } from "@/components/pi-payment-status";
import { convertPiReceipt } from "@/lib/finance/pi-receipt-fx";
import { QUOTE_CURRENCIES } from "@/lib/currencies";
import type { PiPaymentStatus } from "@/lib/finance/pi-payment-status";
import { BUSINESS_DATE_PRESETS, businessDatePreset, type BusinessDatePreset } from "@/lib/reports/date-presets";
import { SALES_ORDER_STATUS_LABELS, type SalesOrderStatus } from "@/lib/types";

type OrderBase = { id: string; order_number: string; warehouse_reference_number: string | null;
  customer_name_snapshot: string | null; customer_short_name: string; currency: string;
  total_amount: number; total_cny: number | null; confirmed_at: string | null; created_at: string };
type OrderOption = OrderBase & {
  status: SalesOrderStatus;
  sales_user_name: string | null; summary: Summary; cost_reviewed: boolean;
  registration_status: "UNREGISTERED" | "PENDING_REVIEW" | "REVIEWED";
  settlement_month: string | null; settlement_updated_at: string | null;
  warehouse_costs: { packaging_cny: number; shipping_cny: number; other_cny: number;
    items: Array<{ type: string; name: string | null; amount_cny: number }> } | null };
type Entry = { id: string; entry_kind: "RECEIPT" | "INTERNATIONAL_LOGISTICS" | "OTHER_COST";
  entry_date: string; currency: string; amount: number; amount_cny: number | null; receipt_fx_cny_per_unit: number | null;
  receipt_fx_order_per_unit: number | null; payment_account_id: string | null;
  applied_order_amount: number | null; reference_number: string | null; item_name: string | null;
  note: string | null; direction: number; reverses_entry_id: string | null };
type Summary = { received_order_currency: number; received_cny: number | null; outstanding_order_currency: number;
  latest_cost_cny: number | null; actual_purchase_cost_cny: number | null;
  warehouse_expenses_cny: number | null; international_logistics_cny: number;
  finance_other_cny: number; gross_profit_cny: number | null; profit_rate_pct: number | null;
  commission_reference_cny: number | null; net_profit_cny: number | null; net_profit_rate_pct: number | null;
  settlement_profit_cny: number | null; receipt_difference_cny: number | null;
  calculation_ready: boolean };
type Detail = { order: OrderBase & { status: string; payment_account_id: string | null }; entries: Entry[];
  shipment_releases: Array<{ id: string; status: string; reason_code: string; reason: string;
    confirmed_by_name: string; confirmed_at: string; expires_at: string; revoked_by_name: string | null;
    revoked_at: string | null; revocation_note: string | null }>;
  active_release_id: string | null; can_manage_shipment_release: boolean;
  shipment_release_block_reason: string | null;
  commission_adjustment: { amount_cny: number; reason: string; created_at: string } | null;
  settlement_month: string | null; settlement_updated_at: string | null;
  payment_status: PiPaymentStatus;
  cost_review: { reviewed: boolean; snapshot_hash: string | null; reviewed_at: string | null };
  summary: Summary; can_view_net_profit: boolean; can_record_receipt: boolean; can_record_expense: boolean;
  payment_accounts: Array<{ id: string; label: string; currency: string; active: boolean }> };
type Kind = Entry["entry_kind"];
type FilterTotals = { total: number; by_currency: Record<string, { pi_amount: number; received_amount: number }>;
  commission_cny: number; commission_pending: number };
const label: Record<Kind, string> = { RECEIPT: "客户回款", INTERNATIONAL_LOGISTICS: "国际物流费", OTHER_COST: "报销费用" };
const amountText = (value: number | null) => value === null ? "待核算" : `CNY ${Number(value).toFixed(2)}`;
const cnyColumnText = (value: number | null) => value === null ? "待核算" : Number(value).toFixed(2);
const grossPendingText = (order: OrderOption) => {
  if (order.summary.outstanding_order_currency > 0) return "待回款";
  if (order.summary.received_cny === null) return "待汇率";
  if (!order.summary.calculation_ready) return "待交货/成本";
  return "待核算";
};
const commissionPendingText = (order: OrderOption) => {
  if (order.summary.outstanding_order_currency > 0) return "待回款";
  if (order.summary.gross_profit_cny === null) return grossPendingText(order);
  if (!order.cost_reviewed) return "待核费";
  return "待核算";
};
const monthText = (value: string | null | undefined) => value ? value.slice(0, 7).replace("-", "/") : "—";
const orderMonth = (value: string | null | undefined) => {
  if (!value) return "—";
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit" }).formatToParts(new Date(value));
  return `${parts.find((part) => part.type === "year")?.value}/${parts.find((part) => part.type === "month")?.value}`;
};
const orderDate = (value: string | null | undefined) => {
  if (!value) return "—";
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value));
  return `${parts.find((part) => part.type === "year")?.value}/${parts.find((part) => part.type === "month")?.value}/${parts.find((part) => part.type === "day")?.value}`;
};
const piNumber = (order: OrderBase) => order.warehouse_reference_number?.trim() || order.order_number;
const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

export function PiFinanceLedger() {
  const [orders, setOrders] = useState<OrderOption[]>([]);
  const [search, setSearch] = useState("");
  const [confirmedFrom, setConfirmedFrom] = useState("");
  const [confirmedTo, setConfirmedTo] = useState("");
  const [datePreset, setDatePreset] = useState("");
  const [dateMode, setDateMode] = useState<"ORDER" | "SETTLEMENT">("ORDER");
  const [settlementMonthFilter, setSettlementMonthFilter] = useState("");
  const [salesUserId, setSalesUserId] = useState("");
  const [currency, setCurrency] = useState("");
  const [registrationStatus, setRegistrationStatus] = useState("");
  const [orderStatuses, setOrderStatuses] = useState<string[]>([]);
  const [salesPeople, setSalesPeople] = useState<Array<{ id: string; name: string; status: string }>>([]);
  const [filters, setFilters] = useState({ search: "", from: "", to: "", settlementMonth: "", currency: "", salesUserId: "", registrationStatus: "", orderStatuses: [] as string[] });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [filterTotals, setFilterTotals] = useState<FilterTotals | null>(null);
  const [totalsError, setTotalsError] = useState(false);
  const [totalsRevision, setTotalsRevision] = useState(0);
  const [canRecord, setCanRecord] = useState(false);
  const [canViewNetProfit, setCanViewNetProfit] = useState(false);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [kind, setKind] = useState<Kind>("RECEIPT");
  const [entryDate, setEntryDate] = useState(today);
  const [amount, setAmount] = useState("");
  const [receiptFx, setReceiptFx] = useState("");
  const [orderFx, setOrderFx] = useState("");
  const [receiptCurrency, setReceiptCurrency] = useState("");
  const [paymentAccountId, setPaymentAccountId] = useState("");
  const [itemName, setItemName] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [reverseId, setReverseId] = useState("");
  const [reverseReason, setReverseReason] = useState("");
  const [costsVerified, setCostsVerified] = useState(false);
  const [settlementInput, setSettlementInput] = useState("");
  const [commissionInput, setCommissionInput] = useState("");
  const [commissionReason, setCommissionReason] = useState("");
  const [releaseReasonCode, setReleaseReasonCode] = useState("");
  const [releaseReason, setReleaseReason] = useState("");
  const [releaseReference, setReleaseReference] = useState("");
  const [releaseAcknowledged, setReleaseAcknowledged] = useState(false);
  const [releaseRevokeReason, setReleaseRevokeReason] = useState("");
  const detailRequest = useRef(0);
  const pendingRecordRequest = useRef<string | null>(null);
  const pendingReverseRequest = useRef<string | null>(null);
  const drawerCloseButton = useRef<HTMLButtonElement | null>(null);
  const drawer = useRef<HTMLElement | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const loadOrders = useCallback(async (currentFilters: typeof filters, currentPage: number) => {
    const params = new URLSearchParams({ search: currentFilters.search, from: currentFilters.from,
      currency: currentFilters.currency,
      to: currentFilters.to, settlement_month: currentFilters.settlementMonth, sales_user_id: currentFilters.salesUserId,
      registration_status: currentFilters.registrationStatus, page: String(currentPage), page_size: String(pageSize) });
    currentFilters.orderStatuses.forEach((status) => params.append("order_statuses", status));
    const response = await fetch(`/api/finance/pi-ledger?${params}`, { cache: "no-store" });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "PI列表加载失败");
    return { orders: body.orders as OrderOption[], total: Number(body.total) || 0,
      canRecord: body.can_record_receipt === true || body.can_record_expense === true,
      canViewNetProfit: body.can_view_net_profit === true,
      salesPeople: body.sales_people as Array<{ id: string; name: string; status: string }> };
  }, [pageSize]);
  const loadDetail = useCallback(async (id: string) => {
    const requestNumber = ++detailRequest.current;
    if (!id) { setDetail(null); return; }
    const response = await fetch(`/api/finance/pi-ledger?order_id=${encodeURIComponent(id)}`, { cache: "no-store" });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "PI财务明细加载失败");
    if (requestNumber === detailRequest.current) setDetail(body);
  }, []);
  async function refreshOrders() {
    try {
      const result = await loadOrders(filters, page);
      setOrders(result.orders || []); setTotal(result.total);
      setTotalsRevision((value) => value + 1);
      setCanRecord(result.canRecord);
      setCanViewNetProfit(result.canViewNetProfit);
      setSalesPeople(result.salesPeople || []);
    } catch (cause) {
      setError(`操作已保存，但列表刷新失败：${cause instanceof Error ? cause.message : "请重新查询"}`);
    }
  }
  useEffect(() => {
    let active = true;
    setOrdersLoading(true); setOrders([]); setTotal(0); setCanRecord(false); setCanViewNetProfit(false); setSalesPeople([]); setError("");
    void loadOrders(filters, page).then((result) => { if (active) { setOrders(result.orders || []); setTotal(result.total);
      setCanRecord(result.canRecord);
      setCanViewNetProfit(result.canViewNetProfit);
      setSalesPeople(result.salesPeople || []); } })
      .catch((cause) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setOrdersLoading(false); });
    return () => { active = false; };
  }, [filters, page, loadOrders]);
  useEffect(() => {
    let active = true;
    setFilterTotals(null); setTotalsError(false);
    const params = new URLSearchParams({ search: filters.search, from: filters.from, to: filters.to,
      settlement_month: filters.settlementMonth, currency: filters.currency, sales_user_id: filters.salesUserId,
      registration_status: filters.registrationStatus, summary_only: "1" });
    filters.orderStatuses.forEach((status) => params.append("order_statuses", status));
    void fetch(`/api/finance/pi-ledger?${params}`, { cache: "no-store" })
      .then(async (response) => { if (!response.ok) throw new Error("汇总加载失败"); return response.json() as Promise<FilterTotals>; })
      .then((result) => { if (active) setFilterTotals(result); })
      .catch(() => { if (active) setTotalsError(true); });
    return () => { active = false; };
  }, [filters, totalsRevision]);
  useEffect(() => {
    let active = true;
    if (!selectedId) { setDetail(null); return; }
    setLoading(true); setError("");
    void loadDetail(selectedId).catch((cause) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [selectedId, loadDetail]);
  function selectOrder(id: string) {
    if (id && id === selectedId) return;
    if (id && document.activeElement instanceof HTMLElement) returnFocus.current = document.activeElement;
    detailRequest.current++; setDetail(null); setSelectedId(id); setReverseId(""); setReverseReason(""); setAmount(""); setReceiptFx(""); setOrderFx(""); setReceiptCurrency(""); setPaymentAccountId("");
    setCostsVerified(false);
    setReleaseReasonCode(""); setReleaseReason(""); setReleaseReference("");
    setReleaseAcknowledged(false); setReleaseRevokeReason("");
  }
  useEffect(() => {
    if (detail?.can_record_receipt === false && detail.can_record_expense) setKind("INTERNATIONAL_LOGISTICS");
  }, [detail?.can_record_receipt, detail?.can_record_expense]);
  useEffect(() => {
    if (!detail || paymentAccountId) return;
    const bound = detail.payment_accounts.find((account) => account.active && account.id === detail.order.payment_account_id);
    const selected = bound || detail.payment_accounts.find((account) => account.active && account.currency === detail.order.currency);
    setPaymentAccountId(selected?.id || "");
    setReceiptCurrency(selected?.currency || detail.order.currency);
  }, [detail, paymentAccountId]);
  useEffect(() => { pendingRecordRequest.current = null; },
    [selectedId, kind, entryDate, amount, receiptFx, orderFx, receiptCurrency, paymentAccountId, itemName, reference, note]);
  useEffect(() => { pendingReverseRequest.current = null; }, [reverseId, reverseReason]);
  useEffect(() => { setCostsVerified(false); }, [detail?.cost_review.snapshot_hash]);
  useEffect(() => { setSettlementInput(detail?.settlement_month || ""); }, [detail?.settlement_month]);
  useEffect(() => {
    setCommissionInput(detail?.summary.commission_reference_cny == null ? "" : String(detail.summary.commission_reference_cny));
    setCommissionReason("");
  }, [detail]);
  useEffect(() => {
    if (!selectedId) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) setSelectedId("");
      if (event.key !== "Tab") return;
      const focusable = Array.from(drawer.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])') || []);
      if (!focusable.length) return;
      const first = focusable[0]; const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener("keydown", onKeyDown); };
  }, [selectedId, busy]);
  useEffect(() => { if (selectedId) drawerCloseButton.current?.focus(); }, [selectedId]);
  useEffect(() => {
    if (!selectedId) returnFocus.current?.focus();
  }, [selectedId]);
  function changeKind(next: Kind) {
    setKind(next);
    setAmount(""); setReceiptFx(""); setOrderFx(""); setItemName("");
    setError("");
  }
  async function submit() {
    if (!detail || busy) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entryDate)) { setError("请选择发生日期"); return; }
    if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) {
      setError(kind === "RECEIPT" ? "请填写有效的本次回款金额" : "请填写有效的费用金额"); return;
    }
    if (kind === "RECEIPT" && (!paymentAccountId || !detail.payment_accounts.some((account) => account.active && account.id === paymentAccountId && account.currency === receiptCurrency))) {
      setError("请选择与实际入账币种一致的收款账户"); return;
    }
    if (kind === "RECEIPT" && receiptCurrency !== "CNY"
      && convertPiReceipt(Number(amount), receiptFx.trim()) === null) {
      setError("请填写有效的收款汇率，折算人民币金额须大于零"); return;
    }
    if (kind === "RECEIPT" && receiptCurrency !== detail.order.currency && detail.order.currency !== "CNY"
      && convertPiReceipt(Number(amount), orderFx.trim()) === null) {
      setError("请填写有效的PI抵扣汇率"); return;
    }
    if (kind === "OTHER_COST" && itemName.trim().length < 2) { setError("请填写至少2个字的费用项目"); return; }
    setBusy(true); setError("");
    try {
      const requestId = pendingRecordRequest.current || crypto.randomUUID();
      pendingRecordRequest.current = requestId;
      const response = await fetch("/api/finance/pi-ledger", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RECORD", request_id: requestId, sales_order_id: detail.order.id,
          entry_kind: kind, entry_date: entryDate, currency: kind === "RECEIPT" ? receiptCurrency : "CNY", amount: Number(amount),
          amount_cny: kind === "RECEIPT" && receiptCurrency !== "CNY" ? null : Number(amount),
          receipt_fx_cny_per_unit: kind === "RECEIPT" && receiptCurrency !== "CNY" ? receiptFx.trim() : null,
          receipt_fx_order_per_unit: kind === "RECEIPT" && receiptCurrency !== detail.order.currency && detail.order.currency !== "CNY" ? orderFx.trim() : null,
          payment_account_id: kind === "RECEIPT" ? paymentAccountId : null,
          item_name: kind === "OTHER_COST" ? itemName : null, reference_number: reference, note }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "保存失败");
      pendingRecordRequest.current = null;
      setAmount(""); setReceiptFx(""); setOrderFx(""); setReference(""); setItemName(""); setNote("");
      await loadDetail(detail.order.id);
      await refreshOrders();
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
      pendingReverseRequest.current = null; setReverseId(""); setReverseReason("");
      await loadDetail(detail.order.id);
      await refreshOrders();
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
      await refreshOrders();
      setCostsVerified(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "费用核齐失败"); }
    finally { setBusy(false); }
  }
  async function saveSettlementMonth() {
    if (!detail || !detail.can_record_expense || busy || !/^\d{4}-(0[1-9]|1[0-2])$/.test(settlementInput)) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/finance/pi-ledger", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SET_SETTLEMENT_MONTH", sales_order_id: detail.order.id,
          settlement_month: settlementInput, expected_updated_at: detail.settlement_updated_at }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "结算月份保存失败");
      await loadDetail(detail.order.id);
      await refreshOrders();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "结算月份保存失败"); }
    finally { setBusy(false); }
  }
  async function saveCommissionAdjustment() {
    if (!detail || busy || !detail.can_record_expense || detail.summary.commission_reference_cny === null
      || !detail.cost_review.snapshot_hash || commissionReason.trim().length < 2) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/finance/pi-ledger", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ADJUST_COMMISSION", sales_order_id: detail.order.id,
          expected_snapshot_hash: detail.cost_review.snapshot_hash, amount_cny: Number(commissionInput),
          reason: commissionReason.trim() }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "提成金额保存失败");
      await loadDetail(detail.order.id);
      await refreshOrders();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "提成金额保存失败"); }
    finally { setBusy(false); }
  }
  async function confirmShipmentRelease() {
    if (!detail || busy || !detail.can_manage_shipment_release || !releaseAcknowledged || !releaseReasonCode
      || releaseReason.trim().length < 5 || releaseReason.trim().length > 500) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/finance/shipment-release", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order_id: detail.order.id, reason_code: releaseReasonCode,
          reason: releaseReason.trim(), receipt_reference: releaseReference.trim() }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "财务放行失败");
      setReleaseReason(""); setReleaseReference(""); setReleaseAcknowledged(false);
      await loadDetail(detail.order.id);
      await refreshOrders();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "财务放行失败"); }
    finally { setBusy(false); }
  }
  async function revokeShipmentRelease() {
    if (!detail?.active_release_id || busy || !detail.can_manage_shipment_release
      || releaseRevokeReason.trim().length < 5 || releaseRevokeReason.trim().length > 500) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/finance/shipment-release", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ release_id: detail.active_release_id, note: releaseRevokeReason.trim() }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "撤销放行失败");
      setReleaseRevokeReason("");
      await loadDetail(detail.order.id);
      await refreshOrders();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "撤销放行失败"); }
    finally { setBusy(false); }
  }
  const canWrite = kind === "RECEIPT" ? detail?.can_record_receipt : detail?.can_record_expense;
  const reversed = new Set(detail?.entries.filter((entry) => entry.reverses_entry_id).map((entry) => entry.reverses_entry_id) || []);
  return <main className="mx-auto max-w-[1500px] space-y-4 p-4 lg:p-6">
    <header><h1 className="text-2xl font-bold text-slate-900">订单核算</h1>
      <p className="mt-1 text-sm text-slate-500">查找 PI、登记回款与费用，并核对每单成本。</p></header>
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => {
        event.preventDefault(); setPage(1); setFilters({ search: search.trim(), from: dateMode === "ORDER" ? confirmedFrom : "", to: dateMode === "ORDER" ? confirmedTo : "", settlementMonth: dateMode === "SETTLEMENT" ? settlementMonthFilter : "", currency,
          salesUserId: salesUserId === "all" ? "" : salesUserId, registrationStatus, orderStatuses });
        selectOrder("");
      }}>
        <input aria-label="订单号、客户名称或公司名称" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索订单号、客户或公司"
          className="h-10 min-w-[180px] flex-1 rounded-lg border border-slate-200 px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none" />
        <div className="flex shrink-0 items-center gap-2"><AppSelect aria-label="日期筛选类型" value={dateMode} onChange={(event) => setDateMode(event.target.value as "ORDER" | "SETTLEMENT")}
          className="h-10 w-[104px] rounded-lg border border-slate-200 bg-white px-2 text-sm">
          <option value="ORDER">订单日期</option><option value="SETTLEMENT">结算月份</option>
        </AppSelect>{dateMode === "ORDER" ? <CompactDateRange label="" fromLabel="订单开始日期" toLabel="订单结束日期"
          from={confirmedFrom} to={confirmedTo}
          onFromChange={(value) => { setConfirmedFrom(value); setDatePreset(""); }}
          onToChange={(value) => { setConfirmedTo(value); setDatePreset(""); }}
          presets={BUSINESS_DATE_PRESETS} selectedPreset={datePreset}
          onPresetChange={(value) => { setDatePreset(value); if (value) {
            const range = businessDatePreset(value as BusinessDatePreset); setConfirmedFrom(range.from); setConfirmedTo(range.to);
          } }}
          onMonthRangeApply={({ from, to }) => { setConfirmedFrom(from); setConfirmedTo(to); setDatePreset(""); setPage(1);
            setFilters({ search: search.trim(), from, to, settlementMonth: "", currency, salesUserId: salesUserId === "all" ? "" : salesUserId, registrationStatus, orderStatuses }); selectOrder(""); }}
          /> : <input aria-label="结算月份" type="month" value={settlementMonthFilter} onChange={(event) => setSettlementMonthFilter(event.target.value)}
          className="h-10 rounded-lg border border-slate-200 px-3 text-sm" />}</div>
        <AppSelect aria-label="PI币种" value={currency} onChange={(event) => setCurrency(event.target.value)}
          className="h-10 w-[112px] shrink-0 rounded-lg border border-slate-200 bg-white px-2 text-sm" forceSearch>
          <option value="">全部币种</option>
          {QUOTE_CURRENCIES.map(([code, name]) => <option key={code} value={code}>{code} · {name}</option>)}
        </AppSelect>
        {salesPeople.length ? <AppSelect aria-label="所属销售员" value={salesUserId} onChange={(event) => setSalesUserId(event.target.value)}
          className="h-10 w-[130px] shrink-0 rounded-lg border border-slate-200 bg-white px-2 text-sm" forceSearch>
          <option value="">全部销售员</option>
          {salesPeople.map((person) => <option key={person.id} value={person.id}>{person.name || person.id}{person.status === "ACTIVE" ? "" : "（已停用）"}</option>)}
        </AppSelect> : null}
        <details className="group relative shrink-0"><summary className={`flex h-10 cursor-pointer list-none items-center rounded-lg border px-3 text-sm [&::-webkit-details-marker]:hidden ${registrationStatus || orderStatuses.length ? "border-blue-200 bg-blue-50 text-blue-700" : "border-slate-200 text-slate-700"}`}>更多筛选{registrationStatus || orderStatuses.length ? `（${Number(Boolean(registrationStatus)) + Number(Boolean(orderStatuses.length))}）` : ""}</summary>
          <div className="absolute right-0 top-full z-30 mt-2 w-64 space-y-3 rounded-xl border border-slate-200 bg-white p-3 shadow-lg">
            <label className="block text-xs text-slate-600">登记状态<AppSelect aria-label="登记核对状态" value={registrationStatus} onChange={(event) => setRegistrationStatus(event.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm">
              <option value="">全部登记状态</option><option value="UNREGISTERED">未登记</option>
              <option value="PENDING_REVIEW">已登记待核对</option><option value="REVIEWED">费用已核齐</option>
            </AppSelect></label>
            <div className="text-xs text-slate-600">订单状态<SearchableMultiSelectFilter label="订单状态" value={orderStatuses} onChange={setOrderStatuses}
              className="mt-1 w-full" options={(Object.entries(SALES_ORDER_STATUS_LABELS) as Array<[SalesOrderStatus, string]>)
                .filter(([status]) => status !== "DRAFT" && status !== "CANCELLED")
                .map(([status, text]) => ({ value: status, label: text }))} /></div>
          </div>
        </details>
        <div className="flex shrink-0 items-center gap-2"><button type="submit" className="h-10 rounded-lg bg-blue-600 px-4 text-sm text-white">查询</button>
        <button type="button" onClick={() => { setSearch(""); setConfirmedFrom(""); setConfirmedTo(""); setDatePreset(""); setDateMode("ORDER"); setSettlementMonthFilter(""); setCurrency(""); setSalesUserId(""); setRegistrationStatus(""); setOrderStatuses([]);
          setPage(1); setFilters({ search: "", from: "", to: "", settlementMonth: "", currency: "", salesUserId: "", registrationStatus: "", orderStatuses: [] }); selectOrder(""); }}
          className="h-10 rounded-lg border border-slate-200 px-4 text-sm text-slate-600">清除筛选</button></div>
      </form>
      <div className="mt-4 border-t border-slate-100 pt-3 text-sm">
        <div className="flex items-center justify-between gap-2"><h3 className="font-medium text-slate-800">查询结果 <span className="text-slate-500">{total} 单</span></h3>
          {total > pageSize ? <span className="text-xs text-slate-500">第 {page} / {Math.ceil(total / pageSize)} 页</span> : null}</div>
        {ordersLoading ? <p role="status" className="py-4 text-slate-500">正在查找PI…</p>
          : orders.length ? <div className="mt-2 overflow-x-auto rounded-lg border border-slate-200">
            <table className="min-w-[1700px] w-full whitespace-nowrap text-right text-xs tabular-nums">
              <thead className="whitespace-nowrap bg-slate-50 text-slate-600"><tr>
                <th className="px-3 py-2 text-left">订单号</th><th className="px-3 py-2">下单月份</th><th className="px-3 py-2">订单日期</th>
                <th className="px-3 py-2 text-left">销售人员</th><th className="px-3 py-2 text-left">客户名称</th>
                <th className="px-3 py-2">PI金额</th><th className="px-3 py-2">实收</th><th className="px-3 py-2">待收</th>
                <th title="PI有效产品行的最新成本价 × 订单数量汇总" className="px-3 py-2">销售成本 CNY</th><th className="px-3 py-2">包装费 CNY</th>
                <th className="px-3 py-2">仓库其他费 CNY</th><th className="px-3 py-2">国际物流费 CNY</th><th className="px-3 py-2">报销费用 CNY</th>
                {canViewNetProfit ? <th title="仓库登记的各回货来源采购价 × 对应数量汇总" className="px-3 py-2">采购成本 CNY</th> : null}
                <th className="px-3 py-2">毛利润（率）</th>
                {canViewNetProfit ? <th className="px-3 py-2">纯利润（率）</th> : null}
                <th className="px-3 py-2">应计提成金额 CNY</th><th className="px-3 py-2">结算月份</th>
                <th className="sticky right-0 bg-slate-50 px-3 py-2 text-center">操作</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">{orders.map((order) => <tr key={order.id} className={selectedId === order.id ? "bg-blue-50" : "hover:bg-slate-50"}>
                <td className="px-3 py-2 text-left"><button type="button" onClick={() => selectOrder(order.id)}
                  aria-current={selectedId === order.id ? "true" : undefined} className="font-medium text-blue-700 hover:underline">{piNumber(order)}</button></td>
                <td className="px-3 py-2">{orderMonth(order.created_at)}</td><td className="px-3 py-2">{orderDate(order.created_at)}</td>
                <td className="px-3 py-2 text-left">{order.sales_user_name || "—"}</td>
                <td className="max-w-44 px-3 py-2 text-left"><span className="block max-w-40 truncate"
                  title={order.customer_name_snapshot?.trim() || order.customer_short_name || undefined}>{order.customer_name_snapshot?.trim() || order.customer_short_name || "—"}</span></td>
                <td className="px-3 py-2">{order.currency} {Number(order.total_amount).toFixed(2)}</td>
                <td className="px-3 py-2">{order.currency} {Number(order.summary.received_order_currency).toFixed(2)}</td>
                <td className="px-3 py-2">{order.currency} {Number(order.summary.outstanding_order_currency).toFixed(2)}</td>
                <td className="px-3 py-2">{cnyColumnText(order.summary.latest_cost_cny)}</td>
                <td className="px-3 py-2">{order.warehouse_costs ? cnyColumnText(order.warehouse_costs.packaging_cny) : "待核算"}</td>
                <td className="px-3 py-2" title={order.warehouse_costs ? [
                  `出货费用 CNY ${Number(order.warehouse_costs.shipping_cny).toFixed(2)}`,
                  `其他费用 CNY ${Number(order.warehouse_costs.other_cny).toFixed(2)}`,
                  ...order.warehouse_costs.items.map((item) => `${item.name || item.type} CNY ${Number(item.amount_cny).toFixed(2)}`),
                ].join("\n") : undefined}>{order.warehouse_costs ? cnyColumnText(order.warehouse_costs.shipping_cny + order.warehouse_costs.other_cny) : "待核算"}</td>
                <td className="px-3 py-2">{Number(order.summary.international_logistics_cny).toFixed(2)}</td>
                <td className="px-3 py-2">{Number(order.summary.finance_other_cny).toFixed(2)}</td>
                {canViewNetProfit ? <td className="px-3 py-2">{cnyColumnText(order.summary.actual_purchase_cost_cny)}</td> : null}
                <td className="px-3 py-2" title={order.summary.gross_profit_cny === null ? "待足额回款、交货及成本核齐" : "毛利润按累计实收人民币减销售成本及费用核算；未核费时为暂估"}>{order.summary.gross_profit_cny === null ? grossPendingText(order) : amountText(order.summary.gross_profit_cny)}{order.summary.profit_rate_pct !== null
                  ? <span className="ml-1 text-slate-500">· {Number(order.summary.profit_rate_pct).toFixed(2)}%</span> : null}{order.summary.gross_profit_cny !== null && !order.cost_reviewed
                    ? <span className="ml-1 text-[11px] text-amber-700">暂估</span> : null}</td>
                {canViewNetProfit ? <td className="px-3 py-2">{amountText(order.summary.net_profit_cny)}{order.summary.net_profit_rate_pct !== null
                  ? <span className="ml-1 text-slate-500">· {Number(order.summary.net_profit_rate_pct).toFixed(2)}%</span> : null}{order.summary.net_profit_cny !== null && !order.cost_reviewed
                    ? <span className="ml-1 text-[11px] text-amber-700">暂估</span> : null}</td> : null}
                <td className="px-3 py-2" title={order.summary.commission_reference_cny === null ? "应计提成金额默认等于毛利润，足额回款及费用核齐后才可计提" : undefined}>
                  {order.summary.commission_reference_cny === null ? commissionPendingText(order) : cnyColumnText(order.summary.commission_reference_cny)}</td>
                <td className="px-3 py-2">{monthText(order.settlement_month)}</td>
                <td className={`sticky right-0 px-3 py-2 text-center ${selectedId === order.id ? "bg-blue-50" : "bg-white"}`}>
                  <button type="button" onClick={() => selectOrder(order.id)} className="whitespace-nowrap font-medium text-blue-700 hover:underline">
                    {canRecord ? "登记/查看" : "查看"}</button></td>
              </tr>)}</tbody>
            </table>
          </div> : <p className="py-4 text-slate-500">没有符合条件的PI，请调整筛选条件。</p>}
        {orders.length ? <p className="mt-2 text-xs text-slate-500">点击“{canRecord ? "登记/查看" : "查看"}”在侧栏打开该 PI。费用显示 0 不代表已核齐；利润缺数据时显示待核算。</p> : null}
        <AppPagination page={page} pageSize={pageSize} total={total} itemLabel="张PI"
          pageSizes={[10, 20, 50, 100]} onPage={(next) => { selectOrder(""); setPage(next); }}
          onPageSize={(size) => { selectOrder(""); setPageSize(size); setPage(1); }} />
        <div className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-600" aria-live="polite">
          {totalsError ? "当前筛选汇总加载失败，请刷新重试" : !filterTotals ? "正在汇总当前筛选结果…" : <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <span className="font-medium text-slate-800">筛选汇总（{filterTotals.total} 单，含全部分页）</span>
            {Object.entries(filterTotals.by_currency).sort(([a], [b]) => a.localeCompare(b)).map(([code, amounts]) =>
              <span key={code}>{code}：PI {amounts.pi_amount.toFixed(2)} · 实收 {amounts.received_amount.toFixed(2)}</span>)}
            <span>应计提成 CNY {filterTotals.commission_cny.toFixed(2)}{filterTotals.commission_pending > 0 ? `（${filterTotals.commission_pending} 单待核算，未计入）` : ""}</span>
          </div>}
        </div>
      </div>
    </section>
    {error && !selectedId ? <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
    {selectedId ? <div className="fixed inset-0 z-[90] flex bg-slate-900/40" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) selectOrder(""); }}>
      <aside ref={drawer} role="dialog" aria-modal="true" aria-labelledby="pi-finance-drawer-title" className="ml-auto flex h-full w-full max-w-[760px] flex-col bg-slate-50 shadow-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 py-3">
          <div><h2 id="pi-finance-drawer-title" className="text-base font-semibold text-slate-900">{detail ? piNumber(detail.order) : "PI财务明细"}</h2>
            {detail ? <p className="text-xs text-slate-500">{detail.order.customer_name_snapshot?.trim() || detail.order.customer_short_name} · 回款与费用</p> : null}</div>
          <button ref={drawerCloseButton} type="button" disabled={busy} onClick={() => selectOrder("")} aria-label="关闭PI财务明细"
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-50">关闭</button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
      {error ? <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
      {loading ? <p role="status" className="text-sm text-slate-500">正在加载PI财务明细…</p> : null}
      {detail ? <>
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-3"><PiPaymentStatusBadge payment={detail.payment_status} showRate/></div>
        <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-lg bg-slate-50 p-3">PI金额<br/><b>{detail.order.currency} {Number(detail.order.total_amount).toFixed(2)}</b></div>
          <div className="rounded-lg bg-blue-50 p-3">累计回款<br/><b>{detail.order.currency} {Number(detail.summary.received_order_currency).toFixed(2)}</b></div>
          <div className="rounded-lg bg-amber-50 p-3">待收金额<br/><b>{detail.order.currency} {Number(detail.summary.outstanding_order_currency).toFixed(2)}</b></div>
          <div className="rounded-lg bg-emerald-50 p-3">应计提成金额<br/><b>{amountText(detail.summary.commission_reference_cny)}</b><small className="block">默认等于实收口径毛利润；足额回款、费用核齐后可计提</small></div>
        </div>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
          <span>订单毛利润 {amountText(detail.summary.gross_profit_cny)}{detail.summary.profit_rate_pct !== null ? ` · ${Number(detail.summary.profit_rate_pct).toFixed(2)}%` : ""}{detail.summary.gross_profit_cny !== null && !detail.cost_review.reviewed ? " 暂估" : ""}</span>
          {detail.summary.received_cny !== null ? <span title="实收人民币减 PI 报价折算人民币；并非汇兑损益">实收与 PI 差额 {amountText(detail.summary.receipt_difference_cny)}</span> : null}
          <span title="按PI有效产品行的最新成本价乘以订单数量汇总">销售成本 {amountText(detail.summary.latest_cost_cny)}</span>
          <span>仓库费用 {amountText(detail.summary.warehouse_expenses_cny)}</span>
          <span>国际物流 CNY {Number(detail.summary.international_logistics_cny).toFixed(2)}</span>
          <span>报销费用 CNY {Number(detail.summary.finance_other_cny).toFixed(2)}</span>
          {detail.can_view_net_profit ? <><span>采购成本 {amountText(detail.summary.actual_purchase_cost_cny)}</span>
            <b className="text-emerald-800">{detail.cost_review.reviewed && detail.summary.net_profit_cny !== null ? "实际纯利" : "纯利暂估"} {amountText(detail.summary.net_profit_cny)}</b></> : null}
        </div>
        <div className="mt-3 rounded-lg border border-amber-100 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <span className="font-medium">{detail.cost_review.reviewed ? "费用已核齐" : "费用未核齐"} · {detail.summary.calculation_ready ? "成本可核算" : "成本或交货待补齐"}</span>
          {!detail.cost_review.reviewed ? <span className="ml-2">未登记费用不能视为零，利润仅供暂估。</span> : null}
          {!detail.summary.calculation_ready ? <span className="ml-2">应计提成金额待核算。</span> : null}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
          {detail.can_record_expense && !detail.cost_review.reviewed ? <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1"><input type="checkbox" checked={costsVerified}
              onChange={(event) => setCostsVerified(event.target.checked)} />已核实国际物流费和报销费用；未登记的费用确认为 0</label>
            <button type="button" disabled={busy || !costsVerified}
              onClick={() => void confirmCosts()} className="rounded border border-emerald-300 px-2 py-1 text-emerald-800 disabled:opacity-50">确认费用已核齐</button>
          </div> : null}
        </div>
      </section>
      {detail.payment_status.state !== "LEGACY" ? <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
        <h2 className="font-semibold text-slate-900">财务发货放行</h2>
        <p className="mt-1 text-xs text-slate-600">仅影响仓库交货代额度，不改变已收、待收、利润或提成。有效回款为 0 时不可放行；PI或回款变更、撤销或到期后自动失效。</p>
        {detail.active_release_id ? <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
          <p className="font-medium text-emerald-900">财务已放行 · 仍有待收货款</p>
          {detail.shipment_releases.filter((item) => item.id === detail.active_release_id).map((item) =>
            <p key={item.id} className="mt-1 text-xs text-emerald-800">{item.confirmed_by_name} · {new Date(item.confirmed_at).toLocaleString("zh-CN")} · {item.reason} · 到期 {new Date(item.expires_at).toLocaleString("zh-CN")}</p>)}
          {detail.can_manage_shipment_release ? <div className="mt-2 flex flex-wrap gap-2">
            <input aria-label="撤销放行原因" placeholder="撤销原因（至少5字）" maxLength={500} value={releaseRevokeReason}
              onChange={(event) => setReleaseRevokeReason(event.target.value)} className="h-9 min-w-52 flex-1 rounded-lg border px-2" />
            <button type="button" disabled={busy || releaseRevokeReason.trim().length < 5} onClick={() => void revokeShipmentRelease()}
              className="rounded-lg border border-rose-300 px-3 text-rose-700 disabled:opacity-50">撤销放行</button>
          </div> : null}
        </div> : null}
        {!detail.active_release_id && detail.can_manage_shipment_release && detail.shipment_release_block_reason
          ? <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">{detail.shipment_release_block_reason}</p> : null}
        {!detail.active_release_id && detail.can_manage_shipment_release && !detail.shipment_release_block_reason
          && (detail.payment_status.state === "PARTIAL" || detail.payment_status.state === "PARTIAL_BLOCKED") ? <div className="mt-3 space-y-2">
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            PI应收 {detail.payment_status.currency} {Number(detail.order.total_amount).toFixed(2)}；
            已收 {detail.payment_status.currency} {detail.payment_status.received.toFixed(2)}；
            仍待收 {detail.payment_status.currency} {detail.payment_status.due.toFixed(2)}。
            确认后可交货代全部剩余产品，但待收款不会变为已收。
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label>原因类型 <span className="text-rose-600">*</span><select value={releaseReasonCode}
              onChange={(event) => setReleaseReasonCode(event.target.value)} className="mt-1 h-9 w-full rounded-lg border px-2">
              <option value="">请选择原因</option>
              <option value="FX_DIFFERENCE">汇率差</option><option value="BANK_FEE">银行手续费</option>
              <option value="ROUNDING">尾差</option><option value="OTHER">其他已核实原因</option>
              <option value="OUTSTANDING_BALANCE">未收尾款仍同意发货</option>
            </select></label>
            <label>回款凭证号（选填）<input value={releaseReference} maxLength={120}
              onChange={(event) => setReleaseReference(event.target.value)} className="mt-1 h-9 w-full rounded-lg border px-2" /></label>
          </div>
          <label className="block">核实原因 <span className="text-rose-600">*</span><textarea value={releaseReason} maxLength={500}
            onChange={(event) => setReleaseReason(event.target.value)} rows={2} placeholder="说明差额来源和核对依据，不得将未收尾款当作已收"
            className="mt-1 w-full rounded-lg border p-2" /></label>
          <label className="flex items-start gap-2 text-xs text-slate-700"><input type="checkbox" checked={releaseAcknowledged}
            onChange={(event) => setReleaseAcknowledged(event.target.checked)} className="mt-0.5" />
            我已核实实际到账及剩余应收；放行仅解除交货代限额，不代表客户已结清。</label>
          <button type="button" disabled={busy || !releaseAcknowledged || !releaseReasonCode || releaseReason.trim().length < 5}
            onClick={() => void confirmShipmentRelease()} className="rounded-lg bg-blue-600 px-3 py-2 text-white disabled:opacity-50">确认财务放行</button>
        </div> : null}
        {detail.shipment_releases.length ? <details className="mt-3 text-xs text-slate-600"><summary className="cursor-pointer">查看放行记录</summary>
          <ul className="mt-2 space-y-1">{detail.shipment_releases.map((item) =>
            <li key={item.id}>{new Date(item.confirmed_at).toLocaleString("zh-CN")} · {item.confirmed_by_name} · {item.status === "REVOKED" ? "已撤销" : detail.active_release_id === item.id ? "生效中" : "已失效"} · {item.reason}{item.revocation_note ? `；撤销：${item.revocation_note}` : ""}</li>)}</ul>
        </details> : null}
      </section> : null}
      <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
        <div className="flex flex-wrap items-end gap-2"><label>结算月份
          <input type="month" value={settlementInput} disabled={!detail.can_record_expense || busy}
            onChange={(event) => setSettlementInput(event.target.value)}
            className="mt-1 block h-9 rounded-lg border border-slate-200 px-2" /></label>
          {detail.can_record_expense ? <button type="button" disabled={busy || !settlementInput || settlementInput === detail.settlement_month}
            onClick={() => void saveSettlementMonth()} className="h-9 rounded-lg border border-blue-300 px-3 text-blue-700 disabled:opacity-50">保存月份</button> : null}</div>
      </section>
      {detail.summary.commission_reference_cny !== null && detail.can_record_expense ? <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
        <h2 className="font-semibold">调整应计提成金额</h2>
        <p className="mt-1 text-xs text-slate-500">默认毛利润 {amountText(detail.summary.gross_profit_cny)}；调整须说明原因，订单或费用变更后自动失效。</p>
        {detail.commission_adjustment ? <p className="mt-1 text-xs text-amber-700">当前为财务调整值：{detail.commission_adjustment.reason}</p> : null}
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label>金额 CNY<input type="number" min="0" step="0.01" value={commissionInput}
            onChange={(event) => setCommissionInput(event.target.value)} className="mt-1 block h-9 w-36 rounded-lg border px-2" /></label>
          <label className="min-w-48 flex-1">调整原因<input value={commissionReason} maxLength={500}
            onChange={(event) => setCommissionReason(event.target.value)} className="mt-1 block h-9 w-full rounded-lg border px-2" /></label>
          <button type="button" disabled={busy || commissionInput.trim() === "" || commissionReason.trim().length < 2}
            onClick={() => void saveCommissionAdjustment()} className="h-9 rounded-lg border border-blue-300 px-3 text-blue-700 disabled:opacity-50">保存调整</button>
        </div>
      </section> : null}
      {detail.can_record_receipt || detail.can_record_expense ? <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-base font-semibold">登记财务流水</h2>
        <p className="mt-1 text-xs text-slate-500"><span className="text-rose-600">*</span> 为必填项</p>
        <div className="mt-3 flex flex-wrap gap-2" aria-label="流水类型">
          {(Object.keys(label) as Kind[]).filter((item) => item === "RECEIPT" ? detail.can_record_receipt : detail.can_record_expense).map((item) =>
            <button key={item} type="button" aria-pressed={kind === item} onClick={() => changeKind(item)}
              className={`rounded-lg border px-3 py-1.5 text-sm ${kind === item ? "border-blue-600 bg-blue-50 font-medium text-blue-700" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}>{label[item]}</button>)}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-sm">发生日期 <span aria-hidden="true" className="text-rose-600">*</span><input type="date" required value={entryDate} onChange={(event) => setEntryDate(event.target.value)} className="mt-1 block h-9 w-full rounded-lg border px-2" /></label>
          {kind === "RECEIPT" ? <label className="text-sm">实际入账币种 <span aria-hidden="true" className="text-rose-600">*</span><AppSelect required forceSearch aria-label="搜索并选择实际入账币种" value={receiptCurrency} onChange={(event) => {
            const next = event.target.value; setReceiptCurrency(next); setReceiptFx(""); setOrderFx("");
            setPaymentAccountId(detail.payment_accounts.find((account) => account.active && account.currency === next)?.id || "");
          }} className="mt-1 block h-9 w-full rounded-lg border px-2">
            {!detail.payment_accounts.some((account) => account.active) ? <option value={detail.order.currency}>暂无启用收款账户</option> : null}
            {[...new Set(detail.payment_accounts.filter((account) => account.active).map((account) => account.currency))].map((code) => <option key={code} value={code}>{code} · {QUOTE_CURRENCIES.find(([currency]) => currency === code)?.[1] || code}</option>)}
          </AppSelect></label> : <label className="text-sm">币种<span className="mt-1 flex h-9 items-center rounded-lg border bg-slate-50 px-2">CNY（人民币费用）</span></label>}
          <label className="text-sm">{kind === "RECEIPT" ? `实际到账（${receiptCurrency}）` : "费用金额（CNY）"} <span aria-hidden="true" className="text-rose-600">*</span><input type="number" min="0.01" step="0.01" required value={amount} onChange={(event) => setAmount(event.target.value)} className="mt-1 block h-9 w-full rounded-lg border px-2" /></label>
          {kind === "RECEIPT" && receiptCurrency !== "CNY" ? <label className="text-sm">人民币折算汇率（1 {receiptCurrency} = CNY） <span aria-hidden="true" className="text-rose-600">*</span><input
            type="text" inputMode="decimal" placeholder="例如 7.2500" required value={receiptFx} onChange={(event) => setReceiptFx(event.target.value)}
            className="mt-1 block h-9 w-full rounded-lg border px-2" />
            <small className="mt-1 block text-slate-500">本笔人民币：{convertPiReceipt(Number(amount), receiptFx.trim()) == null
              ? "待填写" : `CNY ${convertPiReceipt(Number(amount), receiptFx.trim())!.toFixed(2)}`}</small></label> : null}
          {kind === "RECEIPT" && receiptCurrency !== detail.order.currency && detail.order.currency !== "CNY" ? <label className="text-sm">PI抵扣汇率（1 {receiptCurrency} = {detail.order.currency}） <span aria-hidden="true" className="text-rose-600">*</span><input
            type="text" inputMode="decimal" required value={orderFx} onChange={(event) => setOrderFx(event.target.value)}
            className="mt-1 block h-9 w-full rounded-lg border px-2" />
            <small className="mt-1 block text-slate-500">本笔抵扣：{convertPiReceipt(Number(amount), orderFx.trim()) == null
              ? "待填写" : `${detail.order.currency} ${convertPiReceipt(Number(amount), orderFx.trim())!.toFixed(2)}`}</small></label> : null}
          {kind === "RECEIPT" && detail.order.currency === "CNY" && receiptCurrency !== "CNY" ? <p className="text-xs text-slate-500">本笔抵扣 PI：CNY {convertPiReceipt(Number(amount), receiptFx.trim())?.toFixed(2) || "待填写"}</p> : null}
          {kind === "RECEIPT" ? <label className="text-sm">实际到账账户 <span aria-hidden="true" className="text-rose-600">*</span><select required value={paymentAccountId} onChange={(event) => setPaymentAccountId(event.target.value)} className="mt-1 block h-9 w-full rounded-lg border px-2">
            <option value="">请选择收款账户</option>{detail.payment_accounts.filter((account) => account.active && account.currency === receiptCurrency).map((account) =>
              <option key={account.id} value={account.id}>{account.label} · {account.currency}{account.id === detail.order.payment_account_id ? "（PI原账户）" : ""}</option>)}
            </select></label> : null}
          {kind === "OTHER_COST" ? <label className="text-sm">费用项目 <span aria-hidden="true" className="text-rose-600">*</span><input required minLength={2} value={itemName} maxLength={100} onChange={(event) => setItemName(event.target.value)} className="mt-1 block h-9 w-full rounded-lg border px-2" /></label> : null}
          <label className="text-sm">银行/付款凭证号<input value={reference} maxLength={120} onChange={(event) => setReference(event.target.value)} className="mt-1 block h-9 w-full rounded-lg border px-2" /></label>
          <label className="text-sm sm:col-span-2">说明<input value={note} maxLength={500}
            onChange={(event) => setNote(event.target.value)} className="mt-1 block h-9 w-full rounded-lg border px-2" /></label>
        </div>
        <button type="button" disabled={!canWrite || busy} onClick={() => void submit()} className="mt-3 rounded-lg bg-blue-600 px-4 py-2 text-sm text-white disabled:opacity-50">{busy ? "保存中…" : "确认登记"}</button>
        <p className="mt-2 text-xs text-slate-500">每笔可选择实际到账币种和账户；跨币种须填写本笔折算汇率，不沿用PI报价汇率。错误流水须冲正再登记。</p>
      </section> : null}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-base font-semibold">回款与费用流水</h2>
        <div className="overflow-x-auto">
        <table className="mt-3 w-full min-w-[800px] text-left text-sm"><thead><tr className="border-b bg-slate-50 text-slate-600"><th className="p-2">日期</th><th className="p-2">类型</th><th className="p-2">实际到账／原币</th><th className="p-2">抵扣PI</th><th className="p-2">人民币</th><th className="p-2">项目 / 凭证 / 说明</th><th className="p-2">操作</th></tr></thead>
          <tbody>{detail.entries.map((entry) => <tr key={entry.id} className="border-b"><td className="p-2">{entry.entry_date}</td><td className="p-2">{entry.direction === -1 ? "冲正 · " : ""}{label[entry.entry_kind]}</td>
            <td className="p-2 tabular-nums">{entry.direction === -1 ? "−" : ""}{entry.currency} {Number(entry.amount).toFixed(2)}</td>
            <td className="p-2 tabular-nums">{entry.entry_kind === "RECEIPT" ? `${entry.direction === -1 ? "−" : ""}${detail.order.currency} ${Number(entry.applied_order_amount).toFixed(2)}` : "—"}</td>
            <td className="p-2 tabular-nums">{entry.amount_cny == null ? "未确认" : `${entry.direction === -1 ? "−" : ""}CNY ${Number(entry.amount_cny).toFixed(2)}`}</td>
            <td className="p-2 text-slate-600">{[entry.payment_account_id ? detail.payment_accounts.find((account) => account.id === entry.payment_account_id)?.label || "历史收款账户" : null,
              entry.receipt_fx_cny_per_unit == null ? null : `人民币汇率 ${Number(entry.receipt_fx_cny_per_unit)}`,
              entry.receipt_fx_order_per_unit == null ? null : `PI汇率 ${Number(entry.receipt_fx_order_per_unit)}`,
              entry.item_name, entry.reference_number, entry.note].filter(Boolean).join(" · ") || "—"}</td>
            <td className="p-2">{entry.direction === 1 && !reversed.has(entry.id) && (entry.entry_kind === "RECEIPT" ? detail.can_record_receipt : detail.can_record_expense)
              ? <button type="button" onClick={() => { setReverseId(entry.id); setReverseReason(""); }} className="text-amber-700 hover:underline">冲正</button> : "—"}</td></tr>)}</tbody></table></div>
        {!detail.entries.length ? <p className="py-6 text-center text-sm text-slate-500">暂无财务流水</p> : null}
        {reverseId ? <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 p-3 text-sm"><span>冲正原因</span>
          <input aria-label="冲正原因" value={reverseReason} onChange={(event) => setReverseReason(event.target.value)} className="h-9 min-w-60 flex-1 rounded-lg border px-2" />
          <button type="button" disabled={busy || reverseReason.trim().length < 2} onClick={() => void reverse()} className="rounded-lg bg-amber-600 px-3 py-2 text-white disabled:opacity-50">确认冲正</button>
          <button type="button" onClick={() => setReverseId("")} className="rounded-lg border px-3 py-2">取消</button></div> : null}
      </section>
    </> : null}
        </div>
      </aside>
    </div> : null}
  </main>;
}
