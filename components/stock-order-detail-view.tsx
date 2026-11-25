"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  FileDown,
  LoaderCircle,
  PackageCheck,
  Save,
  Send,
} from "lucide-react";
import { STOCK_STATUS_LABELS, type StockOrderStatus } from "@/lib/types";
import { AppDateTimeField } from "@/components/ui/app-date-time-field";
import { CountryLabel } from "@/components/country-label";
import { localDateTimeInput } from "@/lib/date-time";
import { summarizeProductSpecificationsSnapshot } from "@/lib/product-specifications";
import { StockProgressCell } from "@/components/stock-progress-cell";
import { PiAmendmentWarehousePanel } from "@/components/pi-amendment-panels";
import { ArchivedPiRequirementAttachments, PiRequirementAttachments, type PiRequirementAttachment } from "@/components/pi-requirement-attachments";
import type { WarehousePiChange } from "@/lib/orders/pi-amendment-view";
import { AppDialog, ConfirmDialog } from "@/components/ui/app-dialog";
import { AppPagination } from "@/components/ui/app-pagination";
import { STOCK_ITEM_PROGRESS, stockItemProgress, stockItemProgressKey, stockProgressLabel, summarizeStockProgress, type StockItemProgressKey } from "@/lib/stock-progress";
import { matchActiveSupplierCode } from "@/lib/suppliers/match-code";
import { SupplierDeliveryNoteFiles, type SupplierDeliveryNoteView } from "@/components/supplier-delivery-note-files";
import { AppSelect } from "@/components/ui/app-select";
import { summarizeReceiptPurchasePrices, summarizeReceiptSources } from "@/lib/stock-receipt-source-summary";
type Item = {
  id: string;
  line_number: number;
  product_type_snapshot: string | null;
  product_specifications_snapshot: Record<string, string> | null;
  product_color_snapshot: string | null;
  item_name: string;
  brand: string | null;
  model: string | null;
  quality: string | null;
  description: string | null;
  description_zh: string | null;
  procurement_cost?: number | null;
  estimated_unit_cost_cny: number | null;
  warehouse_actual_unit_cost_cny: number | null;
  warehouse_actual_cost_updated_at: string | null;
  can_edit_actual_cost?: boolean;
  procurement_cost_confirmed?: boolean;
  warehouse_note?: string | null;
  quantity: number;
  received_quantity: number;
  prepared_quantity: number;
  shipped_quantity: number;
  preparation_status: StockOrderStatus;
  warehouse_supplier_code: string | null;
  preparation_requirement: string | null;
  internal_note: string | null;
};
type Event = {
  id: string;
  from_status: string | null;
  to_status: StockOrderStatus;
  note: string | null;
  created_by: string | null;
  created_at: string;
  creator?: { name?: string | null; email?: string } | null;
};
type CorrectionDraft = {
  itemId: string;
  received: string;
  prepared: string;
  supplierCode: string;
  reason: string;
  revertStart: boolean;
};
type ShipmentDraft = {
  lines: Array<{ itemId: string; quantity: string }>;
  note: string;
};
type ExpenseDraft = { id: string; type: "PACKAGING" | "SHIPPING" | "OTHER"; amount: string; supplierCode: string;
  noteId: string; item: string; description: string };
type HistoricalExpenseDraft = { shipmentId?: string; entryId?: string; type: ExpenseDraft["type"]; expected: string;
  amount: string; supplierCode: string; noteId: string; item: string; description: string; reason: string };
const newExpenseDraft = (): ExpenseDraft => ({ id: crypto.randomUUID(), type: "PACKAGING", amount: "",
  supplierCode: "", noteId: "", item: "", description: "" });
type BatchReceiptLine = {
  rowId: string;
  itemId: string;
  supplierId: string;
  supplierCode: string;
  noteNumber: string;
  documentDate: string;
  quantity: string;
  unitPrice: string;
  note: string;
};
type BatchReceiptSourceDraft = { supplierId: string; supplierCode: string; noteNumber: string; documentDate: string };
type SupplierOption = { id: string; system_code: string; settlement_cycle: string; short_name?: string | null; english_short_name?: string | null };
function resolveSupplierInput(suppliers: SupplierOption[], input: string) {
  const byCode = matchActiveSupplierCode(suppliers, input);
  if (byCode) return byCode;
  // The supplier API omits names for code-only warehouse accounts.
  const name = input.trim().toLocaleLowerCase();
  if (!name) return undefined;
  const matches = suppliers.filter((supplier) => [supplier.short_name, supplier.english_short_name]
    .some((value) => value?.trim().toLocaleLowerCase() === name));
  return matches.length === 1 ? matches[0] : undefined;
}
const supplierCodeSearchOptions = (suppliers: SupplierOption[]) => <>
  <option value="">搜索或输入供应商代码</option>
  {suppliers.map((supplier) => <option key={supplier.id} value={supplier.system_code}
    data-search-text={[supplier.system_code, supplier.short_name, supplier.english_short_name].filter(Boolean).join(" ")}
    data-secondary-label={[supplier.short_name, supplier.english_short_name].filter(Boolean).join(" · ")}>{supplier.system_code}</option>)}
</>;
type Receipt = { id: string; stock_order_item_id: string; supplier_code: string; note_number: string;
  number_pending: boolean; document_date: string; quantity: number; purchase_unit_price_cny: number;
  warehouse_actual_unit_cost_cny: number | null;
  correction_of: string | null; remaining_quantity: number };
type Payload = {
  order: {
    id: string;
    quote_id: string;
    sales_order_id: string;
    quote_number: string;
    order_number: string;
    warehouse_reference_number: string | null;
    stock_number: string;
    customer_short_name: string;
    customer_name: string | null;
    customer_name_snapshot?: string | null;
    destination_country: string | null;
    delivery_recipient: string | null;
    delivery_address: string | null;
    forwarder_address: string | null;
    forwarder_recipient: string | null;
    forwarder_phone: string | null;
    pi_created_at: string | null;
    pi_preparer?: { name?: string | null; email?: string } | null;
    status: StockOrderStatus;
    stocking_requirements: string | null;
    order_change_note: string | null;
    status_note: string | null;
    expected_ready_at: string | null;
    created_at: string;
    updated_at: string;
    sales?: { name?: string | null; email?: string } | null;
  };
  items: Item[];
  cancelled_items?: Item[];
  receipts?: Receipt[];
  source_change_requests?: Array<{ id: string; status: "PENDING" | "APPLIED" | "REJECTED"; quantity: number; destination_supplier_code: string; destination_note_number: string; destination_purchase_unit_price_cny: number | null; destination_latest_cost_cny: number | null; reason: string; requested_at: string; stock_order_item_id: string | null }>;
  delivery_notes?: SupplierDeliveryNoteView[];
  events: Event[];
  amendments: WarehousePiChange[];
  amendment_highlights?: Array<{ line_number: number; kind: "ADDED" | "CHANGED" }>;
  requirement_attachments: PiRequirementAttachment[];
  event_count: number;
  expenses?: { packaging_cost_cny: number; procurement_expenses_cny: number; shipping_expenses_cny: number; updated_at: string } | null;
  expense_entries?: Array<{ id: string; expense_type: string; amount_cny: number; supplier_id: string | null; delivery_note_id: string | null; expense_item: string | null; description: string | null; created_at: string }>;
  expense_entry_corrections?: Array<{ id: string; entry_id: string; previous_cny: number; revised_cny: number; supplier_id: string | null; delivery_note_id: string | null; expense_item: string | null; description: string | null; reason: string; created_at: string }>;
  expense_corrections?: Array<{ id: string; shipment_id: string; expense_type: string; previous_cny: number; revised_cny: number; supplier_id: string | null; delivery_note_id: string | null; expense_item: string | null; description: string | null; reason: string; created_at: string }>;
  shipments?: Array<{ id: string; item_ids: string[]; shipment_lines: Array<{ item_id: string; quantity: number }> | null; packaging_cost_cny: number; procurement_expenses_cny: number; shipping_expenses_cny: number; handoff_note: string; created_at: string }>;
  shipment_feature_ready?: boolean;
  can_prepare: boolean;
  recalled_pi: boolean;
  can_view_pi: boolean;
  can_export: boolean;
  can_preview: boolean;
  can_submit: boolean;
  can_update: boolean;
  can_edit_receiving: boolean;
  can_view_procurement: boolean;
  can_view_supplier_code: boolean;
  can_edit_procurement: boolean;
  can_record_expense?: boolean;
  can_view_documents?: boolean;
  can_manage_suppliers: boolean;
  can_upload_delivery_note_files?: boolean;
  allowed_statuses: StockOrderStatus[];
};
const ITEM_STAGES: StockOrderStatus[] = ["WAITING", "PREPARING", "RECEIVED", "SORTING", "READY_TO_SHIP", "SHIPPED"];
const eventStageLabels: Record<string, string> = {
  DRAFT: "待完善备货信息", WAITING: "待仓库接单", PREPARING: "采购中", RECEIVED: "已回齐待理货",
  SORTING: "理货中", READY_TO_SHIP: "已理货待交货代", SHIPPED: "已交货代",
  SHORTAGE: "缺货异常", CANCELLED: "已取消", READY: "待仓库接单",
};
function readableEventNote(value: string | null) {
  if (!value) return "历史记录未填写说明";
  return value.replace(/\b(DRAFT|WAITING|PREPARING|RECEIVED|SORTING|READY_TO_SHIP|SHIPPED|SHORTAGE|CANCELLED|READY)\b/g,
    (status) => eventStageLabels[status] || status);
}
function parseProcurementCost(value: string) {
  const normalized = value.trim();
  if (!normalized) return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const amount = Number(normalized);
  return Number.isFinite(amount) && amount >= 0 && amount <= 999999999999.99 ? amount : null;
}
export function StockOrderDetailView({ id }: { id: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [procurementDraft, setProcurementDraft] = useState<Record<string, { cost: string; note: string }>>({});
  const [receivingDraft, setReceivingDraft] = useState<Record<string, { received: string; prepared: string; supplierCode: string }>>({});
  const [savingItemId, setSavingItemId] = useState<string | null>(null);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const orderVersion = useRef("");
  const sourceChangeFocusHandled = useRef("");
  const [receivingSearch, setReceivingSearch] = useState("");
  const [pendingOnly, setPendingOnly] = useState(false);
  const [stageFilter, setStageFilter] = useState<"ALL" | StockItemProgressKey>("ALL");
  const [itemPage, setItemPage] = useState(1);
  const [itemPageSize, setItemPageSize] = useState(20);
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [eventPage, setEventPage] = useState(1);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [batchStage, setBatchStage] = useState<"RECEIVED" | "READY_TO_SHIP" | null>(null);
  const [correction, setCorrection] = useState<CorrectionDraft | null>(null);
  const [actualCostDraft, setActualCostDraft] = useState<{ item: Item; value: string; reason: string } | null>(null);
  const [shipmentDraft, setShipmentDraft] = useState<ShipmentDraft | null>(null);
  const [expenseDrafts, setExpenseDrafts] = useState<ExpenseDraft[] | null>(null);
  const [expenseBatchId, setExpenseBatchId] = useState("");
  const [historicalExpenseDraft, setHistoricalExpenseDraft] = useState<HistoricalExpenseDraft | null>(null);
  const [batchReceiptDraft, setBatchReceiptDraft] = useState<BatchReceiptLine[] | null>(null);
  const [batchReceiptSourceDraft, setBatchReceiptSourceDraft] = useState<BatchReceiptSourceDraft>({ supplierId: "", supplierCode: "", noteNumber: "", documentDate: new Date().toLocaleDateString("en-CA") });
  const [reverseDraft, setReverseDraft] = useState<{ receipt: Receipt; quantity: string; reason: string } | null>(null);
  const [receiptPricingDraft, setReceiptPricingDraft] = useState<{ receipt: Receipt; purchasePrice: string; latestCost: string; reason: string; canEditPurchasePrice: boolean; canEditLatestCost: boolean } | null>(null);
  const [sourceCorrection, setSourceCorrection] = useState<{ receipt: Receipt; quantity: string; supplierId: string;
    supplierCode: string; noteNumber: string; documentDate: string; destinationPurchasePrice: string;
    destinationLatestCost: string; reason: string; requestId: string } | null>(null);
  const [sourceChangeNotice, setSourceChangeNotice] = useState("");
  const [receiptFocusItemId, setReceiptFocusItemId] = useState<string | null>(null);
  const [supplierOptions, setSupplierOptions] = useState<SupplierOption[]>([]);
  const [quickSupplier, setQuickSupplier] = useState<{ rowId: string; systemCode: string; shortName: string; mainProducts: string; settlementCycle: string; settlementDays: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [withdrawnOrderNumber, setWithdrawnOrderNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<StockOrderStatus>("PREPARING");
  const [progressNote, setProgressNote] = useState("");
  const [exceptionNote, setExceptionNote] = useState("");
  const [requirements, setRequirements] = useState("");
  const [expected, setExpected] = useState("");
  const load = useCallback(async () => {
    setLoading(true);
    const response = await fetch(`/api/stock-orders/${id}`, {
      cache: "no-store",
    });
    const body = await response.json().catch(() => ({}));
    setLoading(false);
    if (!response.ok) {
      if (response.status === 410 && body.withdrawn) {
        setData(null);
        setWithdrawnOrderNumber(String(body.order_number || ""));
        setError(body.message || "此PI订单已撤回，原备货单不再是仓库待办。");
        return;
      }
      setError(body.error || "备货详情加载失败");
      return;
    }
    setWithdrawnOrderNumber("");
    setData(body);
    setEventPage(1);
    setItems(body.items || []);
    setProcurementDraft(Object.fromEntries((body.items || []).map((item: Item) => [item.id, {
      cost: item.procurement_cost_confirmed ? Number(item.procurement_cost || 0).toFixed(2) : "",
      note: item.warehouse_note || "",
    }])));
    setSelectedItemIds([]);
    orderVersion.current = body.order.updated_at;
    setReceivingDraft(Object.fromEntries((body.items || []).map((item: Item) => [item.id, { received: String(item.received_quantity ?? 0), prepared: String(item.prepared_quantity ?? 0), supplierCode: item.warehouse_supplier_code || "" }])));
    setRequirements(body.order.stocking_requirements || "");
    setExpected(
      localDateTimeInput(body.order.expected_ready_at),
    );
    setStatus(body.allowed_statuses?.find((item: StockOrderStatus) => ["SHORTAGE", "CANCELLED"].includes(item)) || body.allowed_statuses?.[0] || body.order.status);
    setProgressNote("");
    setExceptionNote("");
    setError("");
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const changeId = new URLSearchParams(window.location.search).get("source_change_id") || "";
    if (!changeId || sourceChangeFocusHandled.current === changeId
      || !data?.source_change_requests?.some((change) => change.id === changeId)) return;
    sourceChangeFocusHandled.current = changeId;
    document.getElementById(`source-change-request-${changeId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [data?.source_change_requests]);
  async function loadEvents(page: number) {
    setEventsLoading(true);
    const response = await fetch(`/api/stock-orders/${id}/events?page=${page}`, { cache: "no-store" }).catch(() => null);
    const body = response ? await response.json().catch(() => ({})) : {};
    setEventsLoading(false);
    if (!response?.ok) { setError(body.error || "状态流转记录加载失败"); return; }
    setData((current) => current ? { ...current, events: body.data || [], event_count: body.count || 0 } : current);
    setEventPage(page);
    setError("");
  }
  const visibleItems = items.map((item, index) => ({ item, index })).filter(({ item }) => {
    if (stageFilter !== "ALL" && stockItemProgressKey(item) !== stageFilter) return false;
    if (pendingOnly && Number(receivingDraft[item.id]?.received ?? item.received_quantity) >= Number(item.quantity)) return false;
    const query = receivingSearch.trim().toLowerCase();
    return !query || [item.item_name, item.brand, item.model, receivingDraft[item.id]?.supplierCode].some((value) => String(value || "").toLowerCase().includes(query));
  });
  const totalItemPages = Math.max(1, Math.ceil(visibleItems.length / itemPageSize));
  const safeItemPage = Math.min(itemPage, totalItemPages);
  const paginatedItems = visibleItems.slice((safeItemPage - 1) * itemPageSize, safeItemPage * itemPageSize);
  const selectedItems = items.filter((item) => selectedItemIds.includes(item.id));
  const startableItems = selectedItems.filter((item) => item.preparation_status === "WAITING");
  const receivableItems = selectedItems.filter((item) => item.received_quantity < item.quantity);
  const preparableItems = selectedItems.filter((item) =>
    item.received_quantity === item.quantity && item.prepared_quantity < item.quantity);
  const shippableItems = selectedItems.filter((item) => item.prepared_quantity > item.shipped_quantity);
  const visibleIds = visibleItems.map(({ item }) => item.id);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((itemId) => selectedItemIds.includes(itemId));
  useEffect(() => {
    setItemPage(1);
    setSelectedItemIds([]);
  }, [receivingSearch, pendingOnly, stageFilter]);
  useEffect(() => {
    if (itemPage > totalItemPages) setItemPage(totalItemPages);
  }, [itemPage, totalItemPages]);
  const hasUnsavedQuantity = items.some((item) => {
    const draft = receivingDraft[item.id];
    return draft && (draft.received !== String(item.received_quantity)
      || draft.prepared !== String(item.prepared_quantity)
      || draft.supplierCode.trim() !== (item.warehouse_supplier_code || ""));
  });
  function updateItem(
    index: number,
    key: "description_zh" | "preparation_requirement",
    value: string,
  ) {
    setItems((current) =>
      current.map((item, row) =>
        row === index ? { ...item, [key]: value } : item,
      ),
    );
  }
  async function request(path: string, method: string, body?: object) {
    setBusy(true);
    setError("");
    const response = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      setError(result.error || "操作失败");
      return false;
    }
    await load();
    return result;
  }
  async function saveDraft() {
    return request(`/api/stock-orders/${id}/draft`, "PATCH", {
      stocking_requirements: requirements,
      expected_ready_at: expected ? new Date(expected).toISOString() : null,
      items,
    });
  }
  async function saveProcurement() {
    if (!data?.can_edit_procurement) return;
    const invalidItem = items.find((item) => {
      const value = procurementDraft[item.id]?.cost || "";
      return Boolean(value.trim()) && parseProcurementCost(value) === null;
    });
    if (invalidItem) {
      setError(`第 ${invalidItem.line_number} 项采购价无效：请输入非负金额，最多两位小数`);
      return;
    }
    const missingRequiredPrice = items.find((item) => {
      const supplierCode = receivingDraft[item.id]?.supplierCode.trim() || item.warehouse_supplier_code?.trim() || "";
      return Boolean(supplierCode) && parseProcurementCost(procurementDraft[item.id]?.cost || "") === null;
    });
    if (missingRequiredPrice) {
      setError(`第 ${missingRequiredPrice.line_number} 项已填写供应商编码，请先填写并保存采购价`);
      return;
    }
    const saved = await request(`/api/stock-orders/${id}/procurement`, "PATCH", {
      items: items.map((item) => ({
        line_number: item.line_number,
        procurement_cost: parseProcurementCost(procurementDraft[item.id]?.cost || ""),
        warehouse_note: (procurementDraft[item.id]?.note || "").trim() || null,
      })),
    });
    if (saved) setError("");
  }
  function saveLineOnBlur(item: Item, action: "RECEIVE" | "PREPARE") {
    const draft = receivingDraft[item.id];
    if (!draft) return;
    const raw = action === "RECEIVE" ? draft.received : draft.prepared;
    const supplierCode = draft.supplierCode.trim();
    const supplierCodeChanged = (item.warehouse_supplier_code || "") !== supplierCode;
    if (action === "RECEIVE" && supplierCodeChanged && supplierCode) {
      const draftCost = procurementDraft[item.id]?.cost;
      const savedCost = item.procurement_cost_confirmed && typeof item.procurement_cost === "number"
        ? Number(item.procurement_cost) : null;
      const parsedDraftCost = parseProcurementCost(draftCost || "");
      if (savedCost === null || (draftCost !== undefined && parsedDraftCost !== savedCost)) {
        setError(`第 ${item.line_number} 项请先录入并保存采购价，再填写供应商编码`);
        return;
      }
    }
    if (action === "RECEIVE" && String(item.received_quantity) === raw
      && (item.warehouse_supplier_code || "") === supplierCode) return;
    if (action === "PREPARE" && String(item.prepared_quantity) === raw) return;
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) > item.quantity
      || supplierCode.length > 100
      || (action === "RECEIVE" && Number(raw) < item.prepared_quantity)
      || (action === "PREPARE" && Number(raw) > Number(draft.received))) {
      setError(`第 ${item.line_number} 项未保存：数量须为0至订购数之间的整数，且已理货数≤已回货数；供应商编码最多100字`);
      return;
    }
    const submitted = { ...draft };
    const amount = Number(raw);
    const submittedNote = progressNote.trim();
    saveQueue.current = saveQueue.current.catch(() => undefined).then(async () => {
      setSavingItemId(item.id);
      setError("");
      try {
        const response = await fetch(`/api/stock-orders/${id}/progress`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, changes: [{ item_id: item.id, quantity: amount,
            supplier_code: supplierCode }], expected_updated_at: orderVersion.current, note: submittedNote }),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || "自动保存失败");
        orderVersion.current = body.data.updated_at;
        const saved = body.items?.[0] as Partial<Item> | undefined;
        setData((current) => current ? { ...current, order: { ...current.order, ...body.data } } : current);
        if (saved) setItems((current) => current.map((row) => row.id === item.id ? { ...row, ...saved } : row));
        setReceivingDraft((current) => {
          const latest = current[item.id];
          if (!latest || (action === "RECEIVE" && (latest.received !== submitted.received || latest.supplierCode !== submitted.supplierCode))
            || (action === "PREPARE" && latest.prepared !== submitted.prepared)) return current;
          return { ...current, [item.id]: { ...latest,
            received: String(saved?.received_quantity ?? latest.received),
            prepared: String(saved?.prepared_quantity ?? latest.prepared),
            supplierCode: saved?.warehouse_supplier_code ?? latest.supplierCode } };
        });
        const historyResponse = await fetch(`/api/stock-orders/${id}`, { cache: "no-store" }).catch(() => null);
        const latest = historyResponse?.ok ? await historyResponse.json().catch(() => null) as Payload | null : null;
        if (latest?.events) setData((current) => current ? {
          ...current,
          events: eventPage === 1 ? latest.events : current.events,
          event_count: latest.event_count,
        } : current);
      } catch (cause) {
        setError(`第 ${item.line_number} 项未保存：${cause instanceof Error ? cause.message : "请重试"}`);
      } finally {
        setSavingItemId(null);
      }
    });
  }
  async function submit() {
    if (!requirements.trim()) {
      setError("请填写整单备货要求");
      return;
    }
    if (items.some((item) => !item.description_zh?.trim())) {
      setError("请填写每项产品的中文质量或描述");
      return;
    }
    const saved = await saveDraft();
    if (saved) await request(`/api/stock-orders/${id}/submit`, "POST");
  }
  async function updateStatus() {
    if (!["SHORTAGE", "CANCELLED", "PREPARING"].includes(status)) { setError("常规备货状态请逐项更新产品"); return; }
    if (["SHORTAGE", "CANCELLED"].includes(status) && !exceptionNote.trim()) {
      setError("请填写缺货或取消原因");
      return;
    }
    await saveQueue.current;
    await request(`/api/stock-orders/${id}/status`, "PATCH", {
      status, note: exceptionNote.trim(),
    });
  }
  async function runProgress(action: "START", chosen: Item[]) {
    if (!data || busy) return;
    await saveQueue.current;
    if (hasUnsavedQuantity) { setError("还有未保存的数量或供应商编码，请确认自动保存完成后重试"); return; }
    await request(`/api/stock-orders/${id}/progress`, "PATCH", {
      action, changes: chosen.map((item) => ({ item_id: item.id })),
      expected_updated_at: orderVersion.current, note: progressNote.trim(),
    });
  }
  function openShipment(chosen: Item[]) {
    if (hasUnsavedQuantity) { setError("还有未保存的数量或供应商编码，请等待自动保存后重试"); return; }
    if (!chosen.length || chosen.some((item) => item.prepared_quantity <= item.shipped_quantity)) {
      setError("只能选择仍有已理货、未交货数量的产品");
      return;
    }
    setError("");
    setShipmentDraft({ lines: chosen.map((item) => ({ itemId: item.id,
      quantity: String(item.prepared_quantity - item.shipped_quantity) })),
      note: "" });
  }
  async function confirmShipment() {
    if (!shipmentDraft || busy) return;
    await saveQueue.current;
    if (hasUnsavedQuantity) { setError("还有未保存的数量或供应商编码，请等待自动保存后重试"); return; }
    if (!shipmentDraft.note.trim() || shipmentDraft.note.length > 1000) {
      setError("请填写货代交接信息（最多1000字）");
      return;
    }
    if (shipmentDraft.lines.some((line) => {
      const item = items.find((row) => row.id === line.itemId);
      const quantity = Number(line.quantity);
      return !item || !/^[1-9]\d*$/.test(line.quantity) || !Number.isSafeInteger(quantity)
        || quantity > item.prepared_quantity - item.shipped_quantity;
    })) {
      setError("本次交货数量须为正整数，且不能超过对应产品已理货未交货数量");
      return;
    }
    const success = await request(`/api/stock-orders/${id}/ship`, "PATCH", {
      lines: shipmentDraft.lines.map((line) => ({ item_id: line.itemId, quantity: Number(line.quantity) })),
      expected_updated_at: orderVersion.current,
      note: shipmentDraft.note.trim(), packaging_cost_cny: "0",
      procurement_expenses_cny: "0", shipping_expenses_cny: "0",
    });
    if (success) setShipmentDraft(null);
  }
  async function recordExpense() {
    if (!expenseDrafts?.length || busy) return;
    const entries = [];
    for (const draft of expenseDrafts) {
      const amount = draft.amount.trim();
      const supplier = (data?.delivery_notes || []).find((note) => !note.number_pending && note.supplier_code === draft.supplierCode && note.supplier_id);
      if (!/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?$/.test(amount) || Number(amount) <= 0) {
        setError("每项费用须填写大于零的金额，最多两位小数"); return;
      }
      if (draft.type === "PACKAGING" && (!supplier || !draft.noteId
        || !(data?.delivery_notes || []).some((note) => !note.number_pending && note.id === draft.noteId && note.supplier_code === draft.supplierCode))) {
        setError("每项包装费须选择当前备货单已关联的供应商及真实送货单"); return;
      }
      if (draft.type === "OTHER" && draft.item.trim().length < 2) {
        setError("每项其他费用须填写至少2字的费用项目"); return;
      }
      entries.push({ expense_type: draft.type, amount_cny: amount,
        supplier_id: draft.type === "PACKAGING" ? supplier?.supplier_id : null,
        delivery_note_id: draft.type === "PACKAGING" ? draft.noteId : null,
        expense_item: draft.type === "OTHER" ? draft.item.trim() : null,
        description: draft.description.trim() || null });
    }
    const saved = await request(`/api/stock-orders/${id}/expenses`, "POST", { entries, request_id: expenseBatchId });
    if (saved) setExpenseDrafts(null);
  }
  async function openExpense() {
    if (busy) return;
    setError("");
    setExpenseBatchId(crypto.randomUUID());
    setExpenseDrafts([newExpenseDraft()]);
  }
  function latestShipmentExpense(shipmentId: string, type: ExpenseDraft["type"], original: number) {
    const correction = (data?.expense_corrections || []).find((row) => row.shipment_id === shipmentId && row.expense_type === type);
    return { amount: Number(correction?.revised_cny ?? original), correction };
  }
  function openHistoricalExpense(shipmentId: string, type: ExpenseDraft["type"], original: number) {
    const current = latestShipmentExpense(shipmentId, type, original);
    const note = (data?.delivery_notes || []).find((row) => row.id === current.correction?.delivery_note_id);
    setError("");
    setHistoricalExpenseDraft({ shipmentId, type, expected: current.amount.toFixed(2), amount: current.amount.toFixed(2),
      supplierCode: note?.supplier_code || "", noteId: note?.id || "", item: current.correction?.expense_item || "",
      description: current.correction?.description || "", reason: "" });
  }
  function openEntryExpense(entry: NonNullable<Payload["expense_entries"]>[number]) {
    const correction = (data?.expense_entry_corrections || []).find((row) => row.entry_id === entry.id);
    const note = (data?.delivery_notes || []).find((row) => row.id === (correction?.delivery_note_id || entry.delivery_note_id));
    const amount = Number(correction?.revised_cny ?? entry.amount_cny).toFixed(2);
    setError("");
    setHistoricalExpenseDraft({ entryId: entry.id, type: entry.expense_type as ExpenseDraft["type"],
      expected: amount, amount, supplierCode: note?.supplier_code || "", noteId: note?.id || "",
      item: correction?.expense_item ?? entry.expense_item ?? "",
      description: correction?.description ?? entry.description ?? "", reason: "" });
  }
  async function correctHistoricalExpense() {
    if (!historicalExpenseDraft || busy) return;
    const draft = historicalExpenseDraft;
    const note = (data?.delivery_notes || []).find((row) => !row.number_pending && row.id === draft.noteId && row.supplier_code === draft.supplierCode);
    if (!/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?$/.test(draft.amount)
      || draft.reason.trim().length < 2
      || draft.type === "PACKAGING" && Number(draft.amount) > 0 && !note?.supplier_id
      || draft.type === "OTHER" && Number(draft.amount) > 0 && draft.item.trim().length < 2) {
      setError("请核对金额、真实送货单、费用项目和更正原因"); return;
    }
    const saved = await request(`/api/stock-orders/${id}/expenses/${draft.entryId ? "entries/corrections" : "corrections"}`, "POST", {
      ...(draft.entryId ? { entry_id: draft.entryId } : { shipment_id: draft.shipmentId }),
      expense_type: draft.type, expected_cny: draft.expected,
      revised_cny: draft.amount, supplier_id: draft.type === "PACKAGING" && Number(draft.amount) > 0 ? note?.supplier_id : null,
      delivery_note_id: draft.type === "PACKAGING" && Number(draft.amount) > 0 ? draft.noteId : null,
      expense_item: draft.type === "OTHER" ? draft.item.trim() : null,
      description: draft.type === "OTHER" ? draft.description.trim() : null, reason: draft.reason.trim(),
    });
    if (saved) setHistoricalExpenseDraft(null);
  }
  async function openReceipt(item: Item) {
    if (busy || hasUnsavedQuantity || item.received_quantity >= item.quantity) return;
    setError("");
    try {
      const options = await loadActiveSuppliers();
      setSupplierOptions(options);
      setQuickSupplier(null);
      const today = new Date().toLocaleDateString("en-CA");
      setBatchReceiptSourceDraft({ supplierId: "", supplierCode: "", noteNumber: "", documentDate: today });
      setBatchReceiptDraft([{ rowId: crypto.randomUUID(), itemId: item.id,
        supplierId: "", supplierCode: "", noteNumber: "", documentDate: today,
        quantity: String(item.quantity - item.received_quantity),
        unitPrice: item.procurement_cost_confirmed && typeof item.procurement_cost === "number"
          ? item.procurement_cost.toFixed(2) : "", note: "" }]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "供应商代码加载失败");
    }
  }
  async function loadActiveSuppliers() {
    const options: SupplierOption[] = [];
    for (let page = 1; page <= 10000; page++) {
      const response = await fetch(`/api/suppliers?active=true&page=${page}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "供应商代码加载失败");
      options.push(...((body.data || []) as SupplierOption[]));
      if (options.length >= body.count || !(body.data || []).length) break;
    }
    return options;
  }
  async function openBatchReceipt() {
    const eligible = receivableItems;
    if (busy || !eligible.length || hasUnsavedQuantity) {
      setError(hasUnsavedQuantity ? "请等待数量自动保存后再开始批量登记" : "请先勾选仍有未回货数量的产品项");
      return;
    }
    if (eligible.length > 500) { setError("单批最多可登记500项产品，请分批操作；每批仍会原子提交，不会部分入账。"); return; }
    setError("");
    try {
      const options = await loadActiveSuppliers();
      setSupplierOptions(options);
      setQuickSupplier(null);
      const today = new Date().toLocaleDateString("en-CA");
      const drafts = eligible.map((item): BatchReceiptLine => {
        return {
          rowId: crypto.randomUUID(),
          itemId: item.id,
          // A product's legacy/default supplier is not proof of this receipt's source.
          // Require an explicit source for every receipt batch to avoid silently
          // attributing new physical goods to a stale supplier or delivery note.
          supplierCode: "",
          supplierId: "",
          noteNumber: "",
          documentDate: today,
          quantity: String(item.quantity - item.received_quantity),
          unitPrice: item.procurement_cost_confirmed && typeof item.procurement_cost === "number" ? item.procurement_cost.toFixed(2) : "",
          note: "",
        };
      });
      setBatchReceiptSourceDraft({ supplierId: "", supplierCode: "", noteNumber: "", documentDate: today });
      setBatchReceiptDraft(drafts);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "供应商代码加载失败");
    }
  }
  function updateBatchReceiptLine(rowId: string, changes: Partial<BatchReceiptLine>) {
    setBatchReceiptDraft((current) => current?.map((line) => line.rowId === rowId ? { ...line, ...changes } : line) || null);
  }
  function addBatchReceiptSource(itemId: string) {
    const item = items.find((row) => row.id === itemId);
    if (!item) return;
    setBatchReceiptDraft((current) => {
      if (!current || current.length >= 500
        || current.filter((line) => line.itemId === itemId).length >= item.quantity - item.received_quantity) return current;
      const prior = [...current].reverse().find((line) => line.itemId === itemId);
      const next = [...current];
      const insertAt = next.findLastIndex((line) => line.itemId === itemId) + 1;
      next.splice(insertAt, 0, {
        rowId: crypto.randomUUID(), itemId,
        supplierId: prior?.supplierId || "", supplierCode: prior?.supplierCode || "", noteNumber: "",
        documentDate: prior?.documentDate || new Date().toLocaleDateString("en-CA"),
        quantity: "", unitPrice: "", note: "",
      });
      return next;
    });
  }
  function removeBatchReceiptSource(rowId: string) {
    setQuickSupplier((current) => current?.rowId === rowId ? null : current);
    setBatchReceiptDraft((current) => {
      if (!current || current.length <= 1) return current;
      const row = current.find((line) => line.rowId === rowId);
      if (!row || current.filter((line) => line.itemId === row.itemId).length <= 1) return current;
      return current.filter((line) => line.rowId !== rowId);
    });
  }
  function applyBatchSourceToAll() {
    if (!batchReceiptDraft?.length || !batchReceiptSourceDraft.supplierId || !batchReceiptSourceDraft.documentDate) return;
    setBatchReceiptDraft((current) => current?.map((line) => ({ ...line,
      supplierId: batchReceiptSourceDraft.supplierId, supplierCode: batchReceiptSourceDraft.supplierCode,
      noteNumber: batchReceiptSourceDraft.noteNumber.trim(), documentDate: batchReceiptSourceDraft.documentDate,
    })) || null);
  }
  async function confirmBatchReceipt() {
    if (!batchReceiptDraft?.length || busy) return;
    const invalid = batchReceiptDraft.find((line) => {
      const item = items.find((row) => row.id === line.itemId);
      const supplier = matchActiveSupplierCode(supplierOptions, line.supplierCode);
      const quantity = Number(line.quantity);
      const price = parseProcurementCost(line.unitPrice);
      return !item || !supplier || supplier.id !== line.supplierId
        || !/^\d{4}-\d{2}-\d{2}$/.test(line.documentDate)
        || !Number.isSafeInteger(quantity) || quantity <= 0
        || price === null;
    });
    const invalidAggregate = batchReceiptDraft.some((line) => {
      const item = items.find((row) => row.id === line.itemId);
      const total = batchReceiptDraft.filter((candidate) => candidate.itemId === line.itemId)
        .reduce((sum, candidate) => sum + Number(candidate.quantity || 0), 0);
      return !item || total > item.quantity - item.received_quantity;
    });
    if (invalid || invalidAggregate) {
      const item = invalid ? items.find((row) => row.id === invalid.itemId) : undefined;
      const offendingItem = item || items.find((row) => batchReceiptDraft.filter((candidate) => candidate.itemId === row.id)
        .reduce((sum, candidate) => sum + Number(candidate.quantity || 0), 0) > row.quantity - row.received_quantity);
      setError(`第 ${offendingItem?.line_number ?? "?"} 项填写不完整或该产品各来源回货数量合计超出未回货数。请检查供应商、日期、数量和单价；送货单号可后补。`);
      return;
    }
    setBusy(true);
    setError("");
    const response = await fetch(`/api/stock-orders/${id}/receipts/batch`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expected_updated_at: orderVersion.current, note: progressNote.trim(), lines: batchReceiptDraft.map((line) => ({
        stock_order_item_id: line.itemId, supplier_id: line.supplierId,
        note_number: line.noteNumber.trim(), document_date: line.documentDate,
        quantity: Number(line.quantity), purchase_unit_price_cny: line.unitPrice.trim(),
      })) }),
    }).catch(() => null);
    const body = response ? await response.json().catch(() => ({})) : {};
    setBusy(false);
    if (!response?.ok) { setError(body.error || "批量回货登记失败，请刷新核对后重试；未成功的批次不会部分入账"); return; }
    setBatchReceiptDraft(null);
    setSelectedItemIds((current) => current.filter((itemId) => !batchReceiptDraft.some((line) => line.itemId === itemId)));
    await load();
  }
  async function createQuickSupplier() {
    if (!data?.can_manage_suppliers || !quickSupplier || busy) return;
    const code = quickSupplier.systemCode.trim().toUpperCase();
    if (!quickSupplier.mainProducts.trim() || !quickSupplier.settlementCycle
      || (!code && quickSupplier.settlementCycle !== "CASH")) {
      setError("请填写供应商代码、主供产品和商务条件；无代码的现金结供应商可由系统生成代码");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/suppliers", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ system_code: code, short_name: quickSupplier.shortName.trim() || null,
          main_products: quickSupplier.mainProducts.trim(),
          settlement_cycle: quickSupplier.settlementCycle, settlement_days: quickSupplier.settlementDays }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "新增供应商失败");
      const supplier = body.data as SupplierOption;
      if (!supplier?.id || !supplier.system_code) throw new Error("供应商新增成功，但返回的档案不完整，请刷新后重试");
      setSupplierOptions((current) => [...current, supplier].sort((a, b) => a.system_code.localeCompare(b.system_code)));
      updateBatchReceiptLine(quickSupplier.rowId, { supplierId: supplier.id, supplierCode: supplier.system_code });
      setQuickSupplier(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "新增供应商失败");
    } finally {
      setBusy(false);
    }
  }
  async function confirmReverseReceipt() {
    if (!reverseDraft || busy) return;
    const quantity = Number(reverseDraft.quantity);
    const reason = reverseDraft.reason.trim();
    if (!Number.isSafeInteger(quantity) || quantity < 1
      || quantity > reverseDraft.receipt.remaining_quantity || !reason || reason.length > 1000) {
      setError("请输入不超过该笔可冲正数量的整数，并说明实物及送货单更正原因");
      return;
    }
    const success = await request(`/api/stock-orders/${id}/receipts/reverse`, "POST", {
      allocation_id: reverseDraft.receipt.id, quantity,
      expected_updated_at: orderVersion.current, reason,
    });
    if (success) setReverseDraft(null);
  }
  async function runBatchProgress(stage: "RECEIVED" | "READY_TO_SHIP") {
    await saveQueue.current;
    if (hasUnsavedQuantity) { setError("还有未保存的数量或供应商编码，请确认自动保存完成后重试"); setBatchStage(null); return; }
    if (stage === "READY_TO_SHIP" && preparableItems.length === 0) {
      setError("所选产品已理货完成，或尚未全部回货，无需重复操作");
      setBatchStage(null);
      return;
    }
    const success = await request(`/api/stock-orders/${id}/batch-progress`, "PATCH", {
      stage, item_ids: stage === "READY_TO_SHIP" ? preparableItems.map((item) => item.id) : selectedItemIds,
      expected_updated_at: orderVersion.current,
    });
    if (success) setBatchStage(null);
  }
  async function saveCorrection() {
    if (!correction || !data || busy) return;
    await saveQueue.current;
    if (hasUnsavedQuantity) { setError("还有未保存的数量或供应商编码，请等待自动保存完成后再更正"); return; }
    const item = items.find((row) => row.id === correction.itemId);
    const received = Number(correction.received);
    const prepared = Number(correction.prepared);
    if (item && !correction.revertStart && prepared === item.prepared_quantity) {
      setError("理货数量未变化；如是回货来源或数量录错，请前往回货记录核对更正");
      return;
    }
    if (!item || !/^\d+$/.test(correction.received) || !/^\d+$/.test(correction.prepared)
      || !Number.isSafeInteger(received) || !Number.isSafeInteger(prepared)
      || received > item.quantity || prepared > received || prepared < item.shipped_quantity
      || received < item.shipped_quantity || correction.supplierCode.trim().length > 100) {
      setError("更正数量须满足已发货数 ≤ 理货数 ≤ 回货数 ≤ 订购数；供应商编码最多100字");
      return;
    }
    const correctedSupplierCode = correction.supplierCode.trim();
    if ((item.warehouse_supplier_code || "") !== correctedSupplierCode && correctedSupplierCode
      && (!item.procurement_cost_confirmed || typeof item.procurement_cost !== "number")) {
      setError(`第 ${item.line_number} 项请先录入并保存采购价，再填写供应商编码`);
      return;
    }
    if (!correction.reason.trim()) { setError("请填写本次更正原因"); return; }
    if (correction.revertStart && (item.preparation_status !== "PREPARING"
      || item.received_quantity !== 0 || item.prepared_quantity !== 0 || item.shipped_quantity !== 0)) {
      setError("仅可撤回尚无实物进度的误点采购操作");
      return;
    }
    setBusy(true);
    setError("");
    const response = await fetch(`/api/stock-orders/${id}/corrections`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expected_updated_at: orderVersion.current, reason: correction.reason.trim(),
        changes: [{ item_id: item.id, received_quantity: received, prepared_quantity: prepared,
          supplier_code: correction.supplierCode, revert_start: correction.revertStart }] }),
    }).catch(() => null);
    const body = response ? await response.json().catch(() => ({})) : {};
    setBusy(false);
    if (!response?.ok) { setError(body.error || "进度更正失败，请刷新后重试"); return; }
    setCorrection(null);
    await load();
  }
  if (loading && !data)
    return (
      <main className="grid min-h-[70vh] place-items-center">
        <LoaderCircle className="animate-spin text-blue-600" />
      </main>
    );
  if (!data)
    return <main className="p-4 lg:p-6"><div className="mx-auto max-w-xl rounded-xl border border-amber-200 bg-white p-6">
      <h1 className="text-lg font-semibold text-slate-900">{withdrawnOrderNumber ? `订单 ${withdrawnOrderNumber} 已撤回` : "备货单不可查看"}</h1>
      <p className="mt-2 text-sm leading-6 text-slate-600">{error || "备货单不存在或您无权查看"}</p>
      <Link href="/stock-orders" className="mt-4 inline-flex rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">返回备货单列表</Link>
    </div></main>;
  const o = data.order;
  const amendmentHighlightByLine = new Map((data.amendment_highlights || []).map((item) => [item.line_number, item.kind]));
  const stockProgress = summarizeStockProgress(o.status, items);
  const showStockProgress = o.status !== "DRAFT" && !data.recalled_pi;
  const canExecute = data.can_update && ITEM_STAGES.includes(o.status) && o.status !== "SHIPPED" && !data.recalled_pi;
  const canViewProcurement = data.can_view_procurement;
  const canEditProcurement = data.can_edit_procurement;
  const receiptBackedItemIds = new Set((data.receipts || []).filter((receipt) => !receipt.correction_of && receipt.remaining_quantity > 0).map((receipt) => receipt.stock_order_item_id));
  const procurementRows = items.map((item) => {
    const price = canEditProcurement
      ? parseProcurementCost(procurementDraft[item.id]?.cost || "")
      : item.procurement_cost_confirmed ? Number(item.procurement_cost) : null;
    const estimate = item.estimated_unit_cost_cny;
    return { item, price, difference: price !== null && typeof estimate === "number" && Number.isFinite(estimate) ? Math.round((estimate - price) * 100) / 100 : null };
  });
  const procurementTotal = Math.round(procurementRows.reduce((sum, row) => sum + (row.price === null ? 0 : row.price * Number(row.item.quantity || 0)), 0) * 100) / 100;
  const missingProcurementCount = procurementRows.filter((row) => row.price === null).length;
  const completeCostDifference = procurementRows.length > 0 && procurementRows.every((row) => row.difference !== null);
  const costDifferenceTotal = completeCostDifference
    ? Math.round(procurementRows.reduce((sum, row) => sum + Number(row.difference) * Number(row.item.quantity || 0), 0) * 100) / 100
    : null;
  const unshippedItems = items.filter((item) => item.shipped_quantity < item.quantity);
  const canShip = canExecute && data.shipment_feature_ready !== false && unshippedItems.length > 0 && unshippedItems.every((item) =>
    item.received_quantity === item.quantity && item.prepared_quantity === item.quantity);
  const singleReceiptItemId = batchReceiptDraft?.length && batchReceiptDraft.every((line) => line.itemId === batchReceiptDraft[0].itemId)
    ? batchReceiptDraft[0].itemId : null;
  const singleReceiptItem = items.find((item) => item.id === singleReceiptItemId);
  const singleReceiptQuantity = batchReceiptDraft?.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0) || 0;
  return (
    <main className="p-4 lg:p-6">
      <div className="mx-auto max-w-[1660px]">
        <div className="mb-4 flex flex-wrap justify-between gap-3">
          <Link
            href="/stock-orders"
            className="inline-flex h-9 items-center gap-2 rounded-lg border bg-white px-3 text-sm"
          >
            <ArrowLeft size={16} />
            返回备货列表
          </Link>
          <div className="flex min-w-0 flex-wrap gap-2">
            {data.can_view_pi ? <Link
              href={`/orders/${o.sales_order_id}`}
              className="inline-flex h-9 items-center rounded-lg border px-3 text-sm text-blue-700"
            >
              查看PI订单 {o.warehouse_reference_number || o.order_number}
            </Link> : null}
            {data.can_preview && o.status !== "CANCELLED" ? <Link href={`/stock-orders/${id}/preview`} className="inline-flex h-9 items-center rounded-lg border px-3 text-sm text-blue-700">预览{data.can_export ? " / 打印" : "草稿"}</Link> : null}
            {data.can_export ? <details className="relative z-20">
              <summary className="flex h-9 cursor-pointer list-none items-center gap-2 rounded-lg border bg-white px-3 text-sm text-emerald-700 hover:bg-emerald-50"><FileDown size={16} />导出备货单<span aria-hidden="true">▾</span></summary>
              <div className="absolute right-0 top-full mt-1 min-w-44 rounded-lg border bg-white p-1 shadow-lg">
                <a href={`/api/stock-orders/${id}/export`} className="block rounded px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">导出 Excel</a>
                <Link href={`/stock-orders/${id}/preview?export=pdf`} target="_blank" rel="noopener noreferrer" title="打开打印窗口并选择另存为 PDF" className="block rounded px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">导出 PDF</Link>
              </div>
            </details> : null}
          </div>
        </div>
        <section className="rounded-xl border bg-white shadow-sm">
          <header className="flex flex-wrap items-start justify-between gap-4 border-b p-5">
            <div>
              <h1 className="text-xl font-bold">订单编号：{o.warehouse_reference_number || o.order_number}</h1>
              <p className="mt-1 text-sm text-slate-500">备货单：{o.stock_number} · PI订单：{o.order_number} · 销售员：{o.sales?.name || o.sales?.email || "—"} · 制单人：{o.pi_preparer?.name || o.pi_preparer?.email || o.sales?.name || "—"} · 创建时间：{o.pi_created_at ? new Date(o.pi_created_at).toLocaleString("zh-CN") : "—"}</p>
            </div>
            {<span className={`rounded px-3 py-1.5 text-sm ${data.recalled_pi || ["SHORTAGE", "CANCELLED"].includes(o.status) ? "bg-amber-50 text-amber-800" : "bg-blue-50 text-blue-800"}`}>
              {data.recalled_pi ? "已撤回（历史）" : stockProgressLabel(stockProgress)}
            </span>}
          </header>
          {data.recalled_pi ? <p className="border-b bg-amber-50 px-5 py-3 text-sm text-amber-800">这张备货单随 PI 撤回，当前不是仓库待办；原内容仅供追溯。请在 PI 草稿中修改并重新提交。</p> : null}
          {error ? (
            <div className="m-5 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">
              {error}
            </div>
          ) : null}
          {o.status_note?.trim() ? <p className="border-b bg-amber-50 px-5 py-2 text-sm text-amber-900"><b>状态备注：</b>{o.status_note}</p> : null}
          {o.order_change_note?.trim() ? <section className="border-b border-amber-200 bg-amber-50/70 px-5 py-3" aria-label="PI订单变更说明">
            <h2 className="text-sm font-semibold text-amber-950">PI订单变更说明 · 仓库请核对</h2>
            <p className="mt-1 text-xs text-amber-800">以下为制单人填写的当前说明；产品项与数量以本页正式备货明细为准。</p>
            <p className="mt-2 whitespace-pre-wrap break-words border-l-2 border-amber-500 pl-3 text-sm font-medium leading-6 text-amber-950">{o.order_change_note}</p>
          </section> : null}
          <div className="grid gap-3 border-b p-4 lg:grid-cols-2">
            <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4" aria-labelledby="stock-recipient-heading">
              <h2 id="stock-recipient-heading" className="mb-3 text-sm font-semibold text-slate-900">客户与交货地址核对</h2>
              <dl className="grid grid-cols-2 gap-x-5 gap-y-2.5 text-sm leading-5">
                <div className="min-w-0"><dt className="text-xs text-slate-500">客户名称</dt><dd className="break-words font-medium text-slate-900">{o.customer_name || "未填写"}</dd>{!o.customer_name_snapshot ? <span className="text-[11px] text-amber-700">历史单：当前档案名称，仅供参考</span> : null}</div>
                <div className="min-w-0"><dt className="text-xs text-slate-500">公司名称</dt><dd className="break-words font-medium text-slate-900">{o.customer_short_name || "—"}</dd></div>
                <div><dt className="text-xs text-slate-500">目的国家</dt><dd><CountryLabel value={o.destination_country}/></dd></div>
              </dl>
              <section className="mt-3 rounded-lg border border-blue-200 bg-blue-50/60 p-3" aria-label="货代收货信息">
                <h3 className="text-xs font-semibold text-blue-800">货代收货信息 · 仓库交货依据</h3>
                {o.forwarder_address ? <p className="mt-1 break-words text-sm text-slate-900">{o.forwarder_recipient || "收货人未填写"} · {o.forwarder_phone || "电话未填写"}<br/>{o.forwarder_address}</p>
                  : <p className="mt-1 text-sm font-medium text-rose-700">本单未记录货代收货快照；不得把客户收货地址当作货代地址，请联系 PI 创建人核对。</p>}
              </section>
              <section className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3" aria-label="客户收货信息">
                <h3 className="text-xs font-semibold text-slate-600">客户收货信息 · 仅供参考</h3>
                <p className="mt-1 break-words text-sm text-slate-700">{o.delivery_recipient || o.delivery_address ? [o.delivery_recipient, o.delivery_address].filter(Boolean).join(" · ") : "本单未填写"}</p>
              </section>
            </section>
            <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white">
            {showStockProgress ? <section className="min-w-0 bg-slate-50/70 p-4" aria-labelledby="stock-progress-heading">
              <h2 id="stock-progress-heading" className="mb-2 text-sm font-semibold text-slate-900">整单实物进度 · {stockProgress.ordered_units} 件</h2>
              <StockProgressCell progress={stockProgress} wide/>
              <details className="mt-2 text-xs leading-5 text-slate-500"><summary className="cursor-pointer font-medium text-blue-700">进度统计口径</summary><p className="mt-1">按件数统计，合计 100%；0% 阶段保留图例颜色，但不占进度条宽度。理货中的产品按实际件数分别计入“已回货待理货”和“已理货未交货代”，未完成整行理货不能交货代；“已交货代”仅表示仓库完成交接，不代表客户签收。</p></details>
            </section> : null}
            <section className={`min-w-0 border-t border-l-4 px-4 py-3 ${o.stocking_requirements?.trim() ? "border-l-amber-400 text-amber-900" : "border-l-slate-200 text-slate-600"}`} aria-labelledby="stock-requirements-heading">
              <h2 id="stock-requirements-heading" className="mb-1 text-sm font-semibold">整单理货要求</h2>
              <p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words pr-2 text-sm leading-5" tabIndex={0}>{o.stocking_requirements || "常规理货"}</p>
              <PiRequirementAttachments attachments={data.requirement_attachments || []} lineNumber={null} className="mt-2"/>
              <ArchivedPiRequirementAttachments attachments={data.requirement_attachments || []}/>
            </section>
            </div>
          </div>
          <PiAmendmentWarehousePanel stockId={id} amendments={data.amendments || []}
            canDecide={data.can_update} onUpdated={load}/>
          {data.cancelled_items?.length ? <section className="border-b bg-rose-50 px-5 py-3" aria-label="已删除的PI产品项">
            <h2 className="text-sm font-semibold text-rose-800">PI变更已删除产品项 · 保留历史到货与送货单凭据</h2>
            {data.cancelled_items.map((item) => <p key={item.id} className="mt-1 text-sm text-rose-700 line-through">
              第 {item.line_number} 项 · {item.item_name} · {item.brand || "—"} · {item.model || "—"} · {item.quality || "—"}
            </p>)}
          </section> : null}
          <div className="p-5 pt-0">
            <h2 className="mb-1 font-semibold">仓库产品明细</h2>
            {data.amendment_highlights?.length ? <p className="mb-2 text-xs text-slate-600" aria-label="最近一次已生效PI变更标记">最近一次已生效变更：<span className="ml-2 text-emerald-700">绿色 · 新增</span><span className="ml-3 text-amber-700">琥珀色 · 调整</span><span className="ml-3 text-rose-700">红色 · 已删除项见上方历史记录</span></p> : null}
            <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
              <input value={receivingSearch} onChange={(e) => setReceivingSearch(e.target.value)} placeholder="搜索产品、型号、供应商编码" className="h-9 min-w-64 rounded border px-3" />
              <label className="inline-flex items-center gap-2"><span className="text-slate-500">单项进度</span><select value={stageFilter} onChange={(e) => setStageFilter(e.target.value as "ALL" | StockItemProgressKey)} className="h-9 rounded border bg-white px-2"><option value="ALL">全部进度</option>{STOCK_ITEM_PROGRESS.map((stage) => <option key={stage.key} value={stage.key}>{stage.label}</option>)}</select></label>
              <label className="inline-flex items-center gap-2"><input type="checkbox" checked={pendingOnly} onChange={(e) => setPendingOnly(e.target.checked)} />仅看未回齐</label>
              {canExecute ? <label className="inline-flex items-center gap-2"><input type="checkbox" checked={allVisibleSelected} disabled={visibleIds.length === 0} onChange={(e) => setSelectedItemIds((current) => e.target.checked ? Array.from(new Set([...current, ...visibleIds])) : current.filter((itemId) => !visibleIds.includes(itemId)))} />选择当前筛选的 {visibleIds.length} 项（跨页）</label> : null}
              <span className="text-slate-500">筛选后 {visibleItems.length}/{items.length} 项{canExecute ? " · 已选 " + selectedItems.length + " 项" : ""}</span>
            </div>
            {canExecute ? <div className="mb-3 rounded-lg border border-blue-100 bg-blue-50 p-3 text-xs leading-5 text-blue-900">
              可勾选多项产品批量登记；每项都可指定自己的供应商、送货单、数量和采购单价，也可将首行的供应商及送货单信息一键应用到全批。整批原子提交，任一行错误都不会部分入账。理货数离开输入框后自动保存；已登记的送货单凭据通过“冲正并重登”更正，不覆盖历史记录。
            </div> : null}
            {canViewProcurement ? <section className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-100 bg-amber-50/60 px-3 py-2.5 text-sm" aria-label="采购金额汇总">
              <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
                <span className="font-medium text-slate-700">{missingProcurementCount ? "已录行参考采购金额" : "备货行参考采购金额"}：<strong className="text-amber-900">CNY {procurementTotal.toFixed(2)}</strong></span>
                <span className="font-medium text-slate-700">成本差价总额：<strong className={costDifferenceTotal !== null && costDifferenceTotal < 0 ? "text-rose-700" : "text-emerald-800"}>{costDifferenceTotal === null ? "待全部核价" : `CNY ${costDifferenceTotal.toFixed(2)}`}</strong></span>
                {missingProcurementCount ? <span className="text-xs text-amber-800">还有 {missingProcurementCount} 项未录采购价，当前采购金额为已录部分小计，差价待全部核价后计算</span> : null}
                <span className="text-xs text-slate-600">差价总额 =（PI 成本单价 − 采购单价）× 数量后汇总</span>
                {data.receipts?.length ? <span className="text-xs text-slate-600">已回货部分的正式应付以各张送货单的产品分配金额为准。</span> : null}
              </div>
              {canEditProcurement ? <button type="button" disabled={busy} onClick={() => void saveProcurement()} className="inline-flex h-9 items-center gap-2 rounded-lg bg-amber-700 px-3 text-sm font-medium text-white disabled:opacity-50"><Save size={15}/>{busy ? "正在保存…" : "保存采购信息"}</button> : null}
            </section> : null}
            {error ? <p role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
            <div role="region" aria-label="备货产品明细，可独立滚动" tabIndex={0} className="max-h-[min(65vh,720px)] overflow-auto overscroll-contain rounded-xl border">
              <table className="w-full min-w-[1880px] table-fixed text-left text-sm">
                <colgroup>
                  {[42, 48, 74, 74, 104, 112, 110, 170, 115, 140, ...(canViewProcurement ? [112, 120] : []), 58, 125, 105, 105, 180, 190, 150, ...(canViewProcurement ? [150] : []), ...(canExecute ? [112] : [])].map((width, index) => <col key={index} style={{ width }} />)}
                </colgroup>
                <thead className="sticky top-0 z-10 bg-slate-50 text-xs">
                  <tr>
                    {[
                      "选择",
                      "序号",
                      "产品类型",
                      "产品品牌",
                      "产品型号",
                      "产品质量",
                      "产品描述",
                      "中文质量/描述（仓库）",
                      "销售成本价（CNY/件）",
                      "最新成本价（CNY/件）",
                      ...(canViewProcurement ? ["采购价（CNY/件）", "成本差价（CNY/件）"] : []),
                      "数量",
                      canViewProcurement ? "回货来源（供应商 · 送货单）" : data.can_view_supplier_code ? "供应商编码" : "回货进度",
                      "累计已回货",
                      "已完成理货",
                      "单项进度",
                      "理货要求",
                      "销售备注",
                      ...(canViewProcurement ? ["仓库备注"] : []),
                      ...(canExecute ? ["操作"] : []),
                    ].map((x) => (
                      <th key={x} className={`break-words px-2 py-3 font-medium leading-4 ${x === "操作" ? "sticky right-0 z-20 border-l border-slate-200 bg-slate-50 shadow-[-4px_0_8px_-6px_#64748b]" : ""}`}>
                        {x}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {paginatedItems.map(({ item, index }) => (
                    <tr key={item.id} className={`border-t ${amendmentHighlightByLine.get(item.line_number) === "ADDED" ? "bg-emerald-50/80" : amendmentHighlightByLine.get(item.line_number) === "CHANGED" ? "bg-amber-50/80" : ""}`}>
                      <td className="px-3 py-3">{canExecute ? <input type="checkbox" aria-label={`选择第 ${item.line_number} 项进行批量备货操作`} checked={selectedItemIds.includes(item.id)} onChange={(event) => setSelectedItemIds((current) => event.target.checked ? [...current, item.id] : current.filter((value) => value !== item.id))} /> : null}</td>
                      <td className="px-3 py-3">{item.line_number}{amendmentHighlightByLine.has(item.line_number) ? <span className={`mt-1 block whitespace-nowrap text-[11px] font-medium ${amendmentHighlightByLine.get(item.line_number) === "ADDED" ? "text-emerald-700" : "text-amber-700"}`}>{amendmentHighlightByLine.get(item.line_number) === "ADDED" ? "本次新增" : "本次调整"}</span> : null}</td>
                      <td className="px-2 py-2 font-medium">
                        <div className="line-clamp-2 break-words leading-5" title={[item.product_type_snapshot || item.item_name || "—", item.product_type_snapshot && item.item_name !== item.product_type_snapshot ? item.item_name : ""].filter(Boolean).join(" · ")}>
                          {item.product_type_snapshot || item.item_name || "—"}{item.product_type_snapshot && item.item_name !== item.product_type_snapshot ? <small className="font-normal text-slate-500"> · {item.item_name}</small> : null}
                        </div>
                      </td>
                      <td className="px-2 py-2"><div className="line-clamp-2 break-words leading-5" title={item.brand || "-"}>{item.brand || "-"}</div></td>
                      <td className="px-2 py-2"><div className="line-clamp-2 break-words leading-5" title={item.model || "-"}>{item.model || "-"}</div></td>
                      <td className="px-2 py-2">
                        <div className="line-clamp-2 break-words leading-5" title={[item.quality || "-", item.product_color_snapshot ? `颜色：${item.product_color_snapshot}` : "", summarizeProductSpecificationsSnapshot(item.product_specifications_snapshot)].filter(Boolean).join(" · ")}>
                          {item.quality || "-"}{item.product_color_snapshot || item.product_specifications_snapshot ? <small className="text-slate-500"> · {[item.product_color_snapshot ? `颜色：${item.product_color_snapshot}` : "", summarizeProductSpecificationsSnapshot(item.product_specifications_snapshot)].filter(Boolean).join(" · ")}</small> : null}
                        </div>
                      </td>
                      <td className="px-2 py-2"><div className="line-clamp-2 break-words leading-5" title={item.description || "-"}>{item.description || "-"}</div></td>
                      <td className="px-2 py-2">
                        {data.can_prepare ? (
                          <input
                            value={item.description_zh || ""}
                            onChange={(e) =>
                              updateItem(
                                index,
                                "description_zh",
                                e.target.value,
                              )
                            }
                            placeholder="必填：采购备货中文质量/描述"
                            className="h-9 w-full min-w-0 rounded border px-2"
                          />
                        ) : (
                          <div className="line-clamp-2 break-words leading-5" title={item.description_zh || "-"}>{item.description_zh || "-"}</div>
                        )}
                      </td>
                      <td className="px-2 py-2">{item.estimated_unit_cost_cny === null ? "—" : Number(item.estimated_unit_cost_cny).toFixed(2)}</td>
                      <td className="min-w-[145px] px-2 py-2"><div className="space-y-1">
                        <div className="flex items-center gap-2 whitespace-nowrap">
                        <span className={`tabular-nums ${item.warehouse_actual_unit_cost_cny !== null && Number(item.warehouse_actual_unit_cost_cny) > Number(item.estimated_unit_cost_cny) ? "font-semibold text-amber-800" : item.warehouse_actual_unit_cost_cny !== null && Number(item.warehouse_actual_unit_cost_cny) < Number(item.estimated_unit_cost_cny) ? "font-semibold text-emerald-700" : ""}`}>{item.warehouse_actual_unit_cost_cny === null ? item.estimated_unit_cost_cny === null ? "—" : Number(item.estimated_unit_cost_cny).toFixed(2) : Number(item.warehouse_actual_unit_cost_cny).toFixed(2)}</span>
                        {item.can_edit_actual_cost ? <button type="button" disabled={busy} onClick={() => setActualCostDraft({ item, value: item.warehouse_actual_unit_cost_cny == null && item.estimated_unit_cost_cny == null ? "" : Number(item.warehouse_actual_unit_cost_cny ?? item.estimated_unit_cost_cny).toFixed(2), reason: "" })} className="text-xs text-blue-700 hover:underline disabled:opacity-40">修改</button> : null}</div>
                        {item.warehouse_actual_unit_cost_cny !== null ? <small className={`block whitespace-nowrap ${Number(item.warehouse_actual_unit_cost_cny) > Number(item.estimated_unit_cost_cny) ? "text-amber-800" : Number(item.warehouse_actual_unit_cost_cny) < Number(item.estimated_unit_cost_cny) ? "text-emerald-700" : "text-slate-500"}`}>{Number(item.warehouse_actual_unit_cost_cny) === Number(item.estimated_unit_cost_cny) ? "已核 · 一致" : `${Number(item.warehouse_actual_unit_cost_cny) > Number(item.estimated_unit_cost_cny) ? "↑ 涨" : "↓ 降"} ${Math.abs(Number(item.warehouse_actual_unit_cost_cny) - Number(item.estimated_unit_cost_cny)).toFixed(2)}`}</small> : null}
                      </div></td>
                      {canViewProcurement ? <>
                        <td className="px-2 py-2">{(() => {
                          const sourcePrices = summarizeReceiptPurchasePrices(data.receipts || [], item.id);
                          return <>
                            {canEditProcurement && !receiptBackedItemIds.has(item.id)
                              ? <input inputMode="decimal" value={procurementDraft[item.id]?.cost || ""} onChange={(event) => setProcurementDraft((current) => ({ ...current, [item.id]: { cost: event.target.value, note: current[item.id]?.note || "" } }))} placeholder="未录入" aria-label={`第 ${item.line_number} 项采购价（CNY/件）`} className="h-9 w-full min-w-0 rounded border px-2 text-right tabular-nums" />
                              : sourcePrices.length
                                ? sourcePrices.length === 1
                                  ? <span className="whitespace-nowrap text-xs font-medium tabular-nums" title={`唯一有效来源：${sourcePrices[0].supplier_code} · ${sourcePrices[0].note_number} · ${sourcePrices[0].quantity} 件`}>{sourcePrices[0].purchase_unit_price_cny === null ? "待录价" : sourcePrices[0].purchase_unit_price_cny.toFixed(2)}</span>
                                  : <div className="max-h-24 space-y-1 overflow-y-auto text-xs leading-4" aria-label={`第 ${item.line_number} 项按回货来源的采购价`}>
                                  {sourcePrices.map((source) => <div key={`${source.supplier_code}\u0000${source.note_number}\u0000${source.purchase_unit_price_cny ?? "missing"}`} className="break-words" title={`${source.purchase_unit_price_cny === null ? "采购价待录入" : `CNY ${source.purchase_unit_price_cny.toFixed(2)}/件`} · ${source.supplier_code} · ${source.note_number} · ${source.quantity} 件`}>
                                    <span className="font-medium tabular-nums">{source.purchase_unit_price_cny === null ? "待录价" : source.purchase_unit_price_cny.toFixed(2)}</span>
                                    <span className="text-slate-500"> · {source.supplier_code}/{source.note_number}</span>
                                  </div>)}
                                </div>
                                : <span className={item.procurement_cost_confirmed ? "tabular-nums" : "text-slate-400"}>{item.procurement_cost_confirmed ? Number(item.procurement_cost).toFixed(2) : "未录入"}</span>}
                            {canEditProcurement && receiptBackedItemIds.has(item.id) ? <button type="button" onClick={() => { setReceiptFocusItemId(item.id); document.getElementById("stock-receipt-records")?.scrollIntoView({ behavior: "smooth", block: "start" }); }} className="mt-1 block text-xs text-blue-700 hover:underline">更正采购价 ↓</button> : null}
                          </>;
                        })()}</td>
                        <td className={`px-2 py-2 text-right tabular-nums ${procurementRows[index]?.difference !== null && (procurementRows[index]?.difference ?? 0) < 0 ? "text-rose-700" : "text-emerald-700"}`}>{procurementRows[index]?.difference === null ? "—" : Number(procurementRows[index]?.difference).toFixed(2)}</td>
                      </> : null}
                      <td className="px-2 py-2">{item.quantity}</td>
                      <td className="px-2 py-2">
                        {!canViewProcurement ? (item.warehouse_supplier_code || `${item.received_quantity} / ${item.quantity} 件`) : (() => {
                          const activeSources = summarizeReceiptSources(data.receipts || [], item.id);
                          const sourceTotal = activeSources.reduce((sum, source) => sum + source.quantity, 0);
                          const sourceMismatch = sourceTotal !== item.received_quantity;
                          const pendingSources = (data.source_change_requests || []).filter((change) =>
                            change.status === "PENDING" && change.stock_order_item_id === item.id);
                          return <div className="max-h-28 space-y-1 overflow-y-auto text-xs" title={[
                            ...activeSources.map((source) => `${source.supplier_code} · ${source.note_number} · ${source.quantity} 件`),
                            ...pendingSources.map((change) => `待财务核对：${change.quantity} 件转至 ${change.destination_supplier_code} · ${change.destination_note_number}`),
                          ].join("\n")}>
                            {activeSources.map((source) => <div key={`${source.supplier_code}\u0000${source.note_number}`} className="break-all">{source.supplier_code} · {source.note_number} · {source.quantity} 件</div>)}
                            {sourceMismatch ? <div className="rounded bg-amber-50 px-1.5 py-1 font-medium text-amber-800" role="status">
                              来源合计 {sourceTotal} 件 ≠ 回货 {item.received_quantity} 件，请核对回货记录
                            </div> : null}
                            {pendingSources.map((change) => <div key={change.id} className="break-words rounded bg-amber-50 px-1.5 py-1 text-amber-800">
                              待财务核对：{change.quantity} 件转至 {change.destination_supplier_code} · {change.destination_note_number}（原来源暂有效）
                              <Link href="/supplier-reconciliation#supplier-source-change-review" className="ml-1 font-medium underline">打开财务审核入口 ↗</Link>
                            </div>)}
                            {!activeSources.length && !pendingSources.length ? <span className="text-slate-400">未关联送货单</span> : null}
                          </div>;
                        })()}
                      </td>
                      <td className="px-2 py-2">
                        <div className="space-y-1"><span>{item.received_quantity}</span>
                          {canExecute && canViewProcurement && item.received_quantity < item.quantity
                            ? <button type="button" disabled={busy} onClick={() => void openReceipt(item)} className="block whitespace-nowrap rounded border border-cyan-300 px-2 py-1 text-xs text-cyan-800 disabled:opacity-40">登记回货</button> : null}
                        </div>
                      </td>
                      <td className="px-2 py-2">
                        {canExecute ? <input inputMode="numeric" pattern="[0-9]*" maxLength={10} value={receivingDraft[item.id]?.prepared ?? "0"}
                          onChange={(e) => { if (/^\d{0,10}$/.test(e.target.value)) setReceivingDraft((current) => ({ ...current, [item.id]: { ...current[item.id], prepared: e.target.value } })); }}
                          onBlur={() => saveLineOnBlur(item, "PREPARE")}
                          aria-label={`第 ${item.line_number} 行累计已完成理货数量`} className="h-9 w-full min-w-0 rounded border px-2 text-right" /> : item.prepared_quantity}
                      </td>
                      <td className="border-r border-slate-100 px-2 py-2"><span className={`inline-block whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium ${stockItemProgress(item).tone}`}>{stockItemProgress(item).label}</span><small className="mt-1 block text-xs leading-4 text-slate-500">回货 {item.received_quantity}/{item.quantity} · 理货 {item.prepared_quantity}/{item.quantity}<br/>交货代 {item.shipped_quantity}/{item.quantity}</small>{savingItemId === item.id ? <small className="mt-1 block text-blue-700">正在自动保存…</small> : null}</td>
                      <td className="px-3 py-2">
                        {data.can_prepare ? (
                          <input
                            value={item.preparation_requirement || ""}
                            onChange={(e) =>
                              updateItem(
                                index,
                                "preparation_requirement",
                                e.target.value,
                              )
                            }
                            placeholder="无特殊要求时默认常规理货"
                            className="h-9 w-full min-w-0 rounded border px-2"
                          />
                        ) : (
                          <div className="line-clamp-2 break-words text-[13px] leading-5 text-slate-600" title={item.preparation_requirement?.trim() || "常规理货"}>{item.preparation_requirement?.trim() || "常规理货"}</div>
                        )}
                        <PiRequirementAttachments attachments={data.requirement_attachments || []} lineNumber={item.line_number} className="mt-1"/>
                      </td>
                      <td className="px-2 py-2"><div className="line-clamp-2 break-words text-[13px] leading-5 text-slate-600" title={item.internal_note || "-"}>{item.internal_note || "-"}</div></td>
                      {canViewProcurement ? <td className="px-2 py-2">{canEditProcurement ? <input value={procurementDraft[item.id]?.note || ""} onChange={(event) => setProcurementDraft((current) => ({ ...current, [item.id]: { cost: current[item.id]?.cost || "", note: event.target.value } }))} maxLength={1000} aria-label={`第 ${item.line_number} 项仓库备注`} placeholder="仓库补充说明" className="h-9 w-full min-w-0 rounded border px-2" /> : <div className="line-clamp-2 break-words text-[13px] leading-5 text-slate-600" title={item.warehouse_note || "-"}>{item.warehouse_note || "-"}</div>}</td> : null}
                      {canExecute ? <td className={`sticky right-0 z-10 border-l border-slate-200 px-2 py-2 shadow-[-4px_0_8px_-6px_#64748b] ${amendmentHighlightByLine.get(item.line_number) === "ADDED" ? "bg-emerald-50" : amendmentHighlightByLine.get(item.line_number) === "CHANGED" ? "bg-amber-50" : "bg-white"}`}><button type="button" disabled={busy || savingItemId !== null || hasUnsavedQuantity} onClick={() => setCorrection({
                        itemId: item.id, received: String(item.received_quantity), prepared: String(item.prepared_quantity),
                        supplierCode: item.warehouse_supplier_code || "", reason: "", revertStart: false,
                      })} className="whitespace-nowrap rounded border border-amber-300 px-3 py-1.5 text-amber-800 disabled:opacity-40">更正理货进度</button></td> : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <AppDialog open={actualCostDraft !== null} title="修改 PI 行参考成本" description="这是整条 PI 产品行的参考成本，不代表任何单一供应商或送货单的实际成本。各回货来源的最新成本和采购价请在下方送货单来源记录中分别维护。" onClose={() => { if (!busy) { setActualCostDraft(null); setError(""); } }}>
              {actualCostDraft ? <form className="space-y-3 text-sm" onSubmit={async (event) => {
                event.preventDefault();
                const value = parseProcurementCost(actualCostDraft.value);
                if (value === null) { setError("最新成本价须为非负金额，最多两位小数"); return; }
                const item = actualCostDraft.item;
                const saved = await request(`/api/stock-orders/${id}/actual-cost`, "PATCH", {
                  item_id: item.id, expected_cost_cny: item.warehouse_actual_unit_cost_cny ?? item.estimated_unit_cost_cny,
                  actual_cost_cny: value, reason: actualCostDraft.reason.trim(),
                });
                if (saved) setActualCostDraft(null);
              }}>
                <p>第 {actualCostDraft.item.line_number} 项 · 销售成本价 {actualCostDraft.item.estimated_unit_cost_cny == null ? "未留存" : `CNY ${Number(actualCostDraft.item.estimated_unit_cost_cny).toFixed(2)}`}</p>
                <label className="block">PI 行参考成本（CNY/件）<input inputMode="decimal" value={actualCostDraft.value} onChange={(event) => setActualCostDraft((current) => current ? { ...current, value: event.target.value } : null)} className="mt-1 block h-10 w-full rounded border px-3" required /></label>
                <label className="block">修改原因<input value={actualCostDraft.reason} onChange={(event) => setActualCostDraft((current) => current ? { ...current, reason: event.target.value } : null)} maxLength={500} minLength={2} className="mt-1 block h-10 w-full rounded border px-3" required /></label>
                {error ? <p role="alert" className="text-rose-700">{error}</p> : null}
                <div className="flex justify-end gap-2"><button type="button" onClick={() => setActualCostDraft(null)} className="rounded border px-3 py-2">取消</button><button type="submit" disabled={busy} className="rounded bg-blue-600 px-3 py-2 text-white disabled:opacity-50">确认修改</button></div>
              </form> : null}
            </AppDialog>
            {correction ? (() => {
              const item = items.find((row) => row.id === correction.itemId);
              if (!item) return null;
              const canRevertStart = item.preparation_status === "PREPARING" && item.received_quantity === 0
                && item.prepared_quantity === 0 && item.shipped_quantity === 0;
              const currentReceiptSources = summarizeReceiptSources(data.receipts || [], item.id);
              const sourceQuantityTotal = currentReceiptSources.reduce((sum, source) => sum + source.quantity, 0);
              const progressChanged = correction.revertStart || Number(correction.prepared) !== item.prepared_quantity;
              return <AppDialog open title={`更正第 ${item.line_number} 项理货进度`} description={`${item.model || item.item_name} · 更正只追加审计流水，不删除原记录。`} width="max-w-3xl" onClose={() => { if (!busy) { setCorrection(null); setError(""); } }}>
                <div className="space-y-3 text-sm" aria-label="更正单项实物进度">
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 leading-5 text-amber-950">
                    <p><strong>可更正：</strong>累计已完成理货数量；无回货、理货或交货代实物进度时，可撤回误点的“开始采购”。</p>
                    <p className="mt-1"><strong>回货凭据需留痕：</strong>累计回货由送货单记录汇总，不在此处直接改写。尚未理货的多登记数量可冲正；实物数量没错但供应商或送货单录错，应更正来源；已付款或已核对纸单须先由财务核对。</p>
                    {data.can_edit_procurement && data.receipts?.some((receipt) => receipt.stock_order_item_id === item.id && !receipt.correction_of && receipt.remaining_quantity > 0) ? <button type="button" onClick={() => { setCorrection(null); document.getElementById("receipt-history")?.scrollIntoView({ behavior: "smooth", block: "center" }); }} className="mt-1 font-medium text-amber-900 underline">前往回货记录核对更正</button> : null}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="min-w-0">累计已回货 <span className="text-xs text-slate-500">（送货单汇总，只读）</span><input readOnly value={correction.received} className="mt-1 h-10 w-full rounded border bg-slate-100 px-3"/></label>
                    <label className="min-w-0">累计已完成理货 <span className="text-xs text-emerald-700">（可更正）</span><input type="number" min={item.shipped_quantity} max={item.received_quantity} step={1} value={correction.prepared} onChange={(event) => setCorrection((current) => current ? { ...current, prepared: event.target.value } : current)} className="mt-1 h-10 w-full rounded border bg-white px-3"/></label>
                    <div className="min-w-0" aria-label="当前回货来源（按送货单汇总，只读）">
                      <span>当前回货来源 <span className="text-xs text-slate-500">（按送货单汇总，只读）</span></span>
                      {currentReceiptSources.length ? <div className="mt-1 min-h-10 rounded border bg-slate-50 px-3 py-2 text-xs leading-5">
                        {currentReceiptSources.map((source) => <div key={`${source.supplier_code}\u0000${source.note_number}`}>{source.supplier_code} · {source.note_number}：{source.quantity} 件</div>)}
                        <div className="mt-1 border-t border-slate-200 pt-1 font-medium">来源合计 {sourceQuantityTotal} 件 · 系统累计回货 {item.received_quantity} 件 · 已理货 {item.prepared_quantity} 件</div>
                        {sourceQuantityTotal !== item.received_quantity ? <div role="status" className="mt-1 text-amber-800">来源流水合计与累计回货数不一致，请先前往回货记录核对；此处仅更正理货数量。</div> : null}
                      </div> : <div className="mt-1 rounded border bg-slate-50 px-3 py-2 text-xs text-slate-600">暂无可汇总的送货单来源明细{item.warehouse_supplier_code ? `；历史默认供应商编码 ${item.warehouse_supplier_code} 不代表当前全部来源` : ""}</div>}
                    </div>
                  </div>
                  {canRevertStart ? <label className="flex items-center gap-2 text-amber-950"><input type="checkbox" checked={correction.revertStart} onChange={(event) => setCorrection((current) => current ? { ...current, revertStart: event.target.checked } : current)}/>撤回误点的“开始采购”，恢复为“待采购”（仅限尚无实物进度）</label> : null}
                  <label className="block">更正原因（必填）<textarea maxLength={1000} value={correction.reason} onChange={(event) => setCorrection((current) => current ? { ...current, reason: event.target.value } : current)} placeholder="例如：录入错误，实物已重新核对，累计理货数应为12件" className="mt-1 min-h-20 w-full rounded border bg-white px-3 py-2"/></label>
                  {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p> : null}
                  <div className="flex justify-end gap-2 border-t pt-3"><button type="button" disabled={busy} onClick={() => setCorrection(null)} className="rounded-lg border px-4 py-2">取消</button><button type="button" disabled={busy || savingItemId !== null || hasUnsavedQuantity || !progressChanged} onClick={() => void saveCorrection()} className="rounded-lg bg-amber-700 px-4 py-2 font-medium text-white disabled:opacity-40">{busy ? "正在保存…" : "确认更正并记入流水"}</button></div>
                </div>
              </AppDialog>;
            })() : null}
            {visibleItems.length > 20 ? <AppPagination page={safeItemPage} pageSize={itemPageSize} total={visibleItems.length} itemLabel="项产品" onPage={setItemPage} onPageSize={(size) => { setItemPageSize(size); setItemPage(1); }} pageSizes={[20, 50, 100]} /> : null}
          </div>
          {canExecute ? <section className="mx-5 mb-5 rounded-xl border border-blue-100 bg-blue-50/50 p-4 text-sm">
            <h2 className="font-semibold">仓库快捷操作</h2>
            <p className="mt-1 text-slate-600">登记回货时记录实际数量、供应商与采购价；送货单号可后补。纸单核对须补齐真实单号及凭证，实际已付款可先登记并保留待补事项；理货数量可自动保存。</p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <input value={progressNote} onChange={(event) => setProgressNote(event.target.value)} maxLength={1000} aria-label="本次仓库进度操作说明" placeholder="本次操作说明：数量更正原因或货代交接信息" className="h-10 min-w-64 flex-1 rounded-lg border bg-white px-3"/>
              <button disabled={busy || hasUnsavedQuantity || receivableItems.length === 0} onClick={() => void openBatchReceipt()} className="h-10 rounded-lg border border-cyan-300 bg-white px-4 font-medium text-cyan-800 disabled:opacity-40">选中 {receivableItems.length} 项批量登记回货</button>
              <button disabled={busy || hasUnsavedQuantity || startableItems.length === 0} onClick={() => void runProgress("START", startableItems)} className="h-10 rounded-lg border border-blue-300 bg-white px-4 text-blue-800 disabled:opacity-40">选中 {startableItems.length} 项开始采购</button>
              <button disabled={busy || hasUnsavedQuantity || preparableItems.length === 0} onClick={() => setBatchStage("READY_TO_SHIP")} className="h-10 rounded-lg border border-violet-300 bg-white px-4 text-violet-800 disabled:opacity-40">选中 {preparableItems.length} 项标记理货完成</button>
              <button disabled={busy || hasUnsavedQuantity || data.shipment_feature_ready === false || shippableItems.length === 0} onClick={() => openShipment(shippableItems)} className="h-10 rounded-lg border border-emerald-300 bg-white px-4 font-medium text-emerald-800 disabled:opacity-40">选中 {shippableItems.length} 项指定数量交货代</button>
              <button disabled={busy || hasUnsavedQuantity || !canShip} onClick={() => openShipment(unshippedItems)} className="h-10 rounded-lg bg-emerald-600 px-4 font-medium text-white disabled:opacity-40">{stockProgress.shipped_units ? "剩余产品交货代" : "整单交货代"}</button>
            </div>
            {selectedItems.length ? <p className="mt-2 text-xs text-blue-800">已选择 {selectedItems.length} 项；各操作只处理按钮标出的符合条件项目，已完成或尚不符合条件的项目会跳过。交货确认时逐项填写本次件数，可分批交接同一产品；批量理货不会自动发货。</p> : null}
            {data.shipment_feature_ready === false ? <p role="status" className="mt-2 text-xs text-amber-800">交货代费用记录尚未就绪，暂不可发货；采购、回货和理货操作不受影响。</p> : null}
            {!canShip ? <p className="mt-2 text-xs text-slate-500">“剩余产品交货代”需全部剩余件数已理货；分批交接请选择已理货的产品项并指定件数。</p> : null}
          </section> : null}
          {canViewProcurement && data.delivery_notes?.length ? <section className="mx-5 mb-5 rounded-xl border bg-white p-4 text-sm"><div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-semibold">送货单纸单凭证</h2><p className="mt-1 text-xs text-slate-500">已确认单号按供应商与单号共用纸单；待补单号需核对实物后关联，不能仅凭相同照片自动合并。</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">{data.delivery_notes.reduce((count, note) => count + note.attachments.length, 0)} 张照片 · {data.delivery_notes.filter((note) => note.attachments.length === 0).length} 张单待补</span></div><div className="mt-3 grid gap-2 xl:grid-cols-2">{data.delivery_notes.map((note) => <SupplierDeliveryNoteFiles key={note.id} note={note} relatedNotes={data.delivery_notes} canUpload={data.can_upload_delivery_note_files} onUploaded={() => void load()}/>)}</div></section> : null}
          {data.can_view_documents && !canViewProcurement && data.delivery_notes?.length ? <section className="mx-5 mb-5 rounded-xl border bg-white p-4 text-sm"><h2 className="font-semibold">送货单纸单凭证</h2><div className="mt-3 grid gap-2 xl:grid-cols-2">{data.delivery_notes.map((note) => <SupplierDeliveryNoteFiles key={note.id} note={note} relatedNotes={data.delivery_notes} canUpload={data.can_upload_delivery_note_files} onUploaded={() => void load()}/>)}</div></section> : null}
          {canViewProcurement && data.receipts?.length ? <section id="receipt-history" className="mx-5 mb-5 rounded-xl border bg-white p-4 text-sm">
            <h2 id="stock-receipt-records" className="scroll-mt-24 font-semibold">回货送货单记录</h2>
            <p className="mt-1 text-xs text-slate-500">未理货数量可冲正；已理货或交货代的数量不可直接减少，来源录错可更正。涉及付款或已核对单据时，由财务审核。</p>
            {sourceChangeNotice ? <p role="status" className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-amber-900">{sourceChangeNotice}</p> : null}
            {data.source_change_requests?.length ? <div className="mt-2 rounded-lg border border-amber-100 bg-amber-50/50 p-2 text-xs"><strong>回货来源更正申请</strong>{data.source_change_requests.map((change) => <p id={`source-change-request-${change.id}`} key={change.id} className="mt-1 scroll-mt-24">
              {new Date(change.requested_at).toLocaleString("zh-CN")} · 第 {items.find((item) => item.id === change.stock_order_item_id)?.line_number || "—"} 项 · {change.quantity} 件：转至 {change.destination_supplier_code} · {change.destination_note_number} · 采购价 CNY {change.destination_purchase_unit_price_cny == null ? "待补" : Number(change.destination_purchase_unit_price_cny).toFixed(2)} / 最新成本 CNY {change.destination_latest_cost_cny == null ? "待补" : Number(change.destination_latest_cost_cny).toFixed(2)} · {change.status === "PENDING" ? "待财务核对，原来源和原账款暂未变" : change.status === "APPLIED" ? "财务已核准，来源已转移并留痕" : "财务已驳回，请核对后重填"}
            </p>)}</div> : null}
            <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[980px] text-left text-xs">
              <thead><tr className="border-b text-slate-500"><th className="py-2">产品行</th><th>供应商代码</th><th>送货单号</th><th>送货日期</th><th>本次回货</th><th>最新成本价</th><th>采购单价</th><th>金额</th><th>操作</th></tr></thead>
              <tbody>{data.receipts.map((receipt) => {
                const item = items.find((row) => row.id === receipt.stock_order_item_id);
                const reversible = Math.min(receipt.remaining_quantity,
                  Math.max(0, (item?.received_quantity || 0) - Math.max(item?.prepared_quantity || 0, item?.shipped_quantity || 0)));
                return <tr key={receipt.id} className={`border-b last:border-0 ${receiptFocusItemId === receipt.stock_order_item_id ? "bg-blue-50" : ""} ${receipt.correction_of ? "text-rose-700" : ""}`}>
                  <td className="py-2">第 {item?.line_number || "—"} 项</td><td>{receipt.supplier_code}</td><td>{receipt.note_number}</td>
                  <td>{receipt.document_date}</td><td>{receipt.quantity}{receipt.correction_of ? "（冲正）" : ""}</td>
                  <td>{receipt.warehouse_actual_unit_cost_cny == null ? <span className="text-slate-400">未录入</span> : `CNY ${Number(receipt.warehouse_actual_unit_cost_cny).toFixed(2)}`}</td>
                  <td>CNY {Number(receipt.purchase_unit_price_cny).toFixed(2)}</td><td>CNY {(receipt.quantity * Number(receipt.purchase_unit_price_cny)).toFixed(2)}</td>
                  <td>{!receipt.correction_of && receipt.remaining_quantity > 0 ? <div className="flex flex-wrap gap-2">
                    {(data.can_edit_procurement || item?.can_edit_actual_cost) ? <button type="button" disabled={busy} onClick={() => { setError(""); setReceiptPricingDraft({ receipt, purchasePrice: Number(receipt.purchase_unit_price_cny).toFixed(2), latestCost: receipt.warehouse_actual_unit_cost_cny == null ? "" : Number(receipt.warehouse_actual_unit_cost_cny).toFixed(2), reason: "", canEditPurchasePrice: data.can_edit_procurement, canEditLatestCost: Boolean(item?.can_edit_actual_cost) }); }} className="whitespace-nowrap text-violet-700 hover:underline disabled:opacity-40" title="更正该产品行、供应商和送货单对应的采购价及/或最新成本价">更正来源价格</button> : null}
                    {data.can_edit_procurement && (item?.prepared_quantity || 0) > 0 ? <button type="button" disabled={busy || hasUnsavedQuantity} onClick={async () => { setError(""); setSourceChangeNotice(""); setSourceCorrection({ receipt, quantity: String(receipt.remaining_quantity), supplierId: "", supplierCode: "", noteNumber: "", documentDate: receipt.document_date, destinationPurchasePrice: "", destinationLatestCost: "", reason: "", requestId: crypto.randomUUID() }); try { setSupplierOptions(await loadActiveSuppliers()); } catch { setError("供应商列表加载失败，请稍后重试"); } }} className="whitespace-nowrap text-amber-700 hover:underline disabled:opacity-40" title="更正供应商或送货单，不改变实物数量">更正来源</button> : null}
                    {data.can_edit_procurement && reversible > 0 ? <button type="button" disabled={busy || hasUnsavedQuantity} onClick={() => { setError(""); setReverseDraft({ receipt, quantity: String(reversible), reason: "" }); }} className="whitespace-nowrap text-rose-700 hover:underline disabled:opacity-40" title={`最多可冲正 ${reversible} 件未理货回货`}>冲正 {reversible} 件</button> : null}
                  </div> : "—"}</td>
                </tr>;
              })}</tbody></table></div>
          <AppDialog open={sourceCorrection !== null} title="改正已理货／交货代回货来源" description="将录错来源的指定数量转至正确供应商送货单，累计回货、理货和交货代数量不变。目标采购价与最新成本价必须按新供应商、送货单实际填写，不沿用原来源价格。已发生付款、付款分配、包装／送货费用或现金实付的单据转交财务复核，原流水不变；仅核对纸单不会锁住更正，更正后原纸单核对状态将失效并需重新核对。" onClose={() => { if (!busy) { setSourceCorrection(null); setError(""); } }}>
            {sourceCorrection ? <form className="space-y-3 text-sm" onSubmit={async (event) => {
              event.preventDefault();
              const quantity = Number(sourceCorrection.quantity);
              const destinationPurchasePrice = parseProcurementCost(sourceCorrection.destinationPurchasePrice);
              const destinationLatestCost = parseProcurementCost(sourceCorrection.destinationLatestCost);
              if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > sourceCorrection.receipt.remaining_quantity
                || !sourceCorrection.supplierId || !sourceCorrection.noteNumber.trim() || !sourceCorrection.documentDate
                || destinationPurchasePrice === null || destinationLatestCost === null
                || sourceCorrection.reason.trim().length < 2) { setError("请核对数量、目标供应商/送货单、采购价、最新成本价及至少2字更正原因"); return; }
              const saved = await request(`/api/stock-orders/${id}/receipts/source-correction`, "POST", {
                allocation_id: sourceCorrection.receipt.id, quantity, supplier_id: sourceCorrection.supplierId,
                note_number: sourceCorrection.noteNumber.trim(), document_date: sourceCorrection.documentDate,
                expected_updated_at: orderVersion.current, reason: sourceCorrection.reason.trim(),
                request_id: sourceCorrection.requestId,
                destination_purchase_unit_price_cny: destinationPurchasePrice,
                destination_latest_cost_cny: destinationLatestCost,
              });
              if (saved) {
                setSourceChangeNotice(saved.pending_finance
                  ? "已提交财务核对申请；原来源、付款和应付暂未变化，财务可核对目标来源价格后批准。"
                  : "回货来源及目标来源价格已留痕更正，请核对新送货单纸单凭证。");
                setSourceCorrection(null);
              }
            }}>
              <p className="rounded-lg bg-slate-50 p-2">原来源：{sourceCorrection.receipt.supplier_code} · {sourceCorrection.receipt.note_number} · 可更正 {sourceCorrection.receipt.remaining_quantity} 件</p>
              <label className="block">转至正确来源的数量<input required type="number" min={1} max={sourceCorrection.receipt.remaining_quantity} step={1} value={sourceCorrection.quantity} onChange={(event) => setSourceCorrection((current) => current && { ...current, quantity: event.target.value })} className="mt-1 h-10 w-full rounded-lg border px-3"/></label>
              <label className="block">正确供应商代码<AppSelect required forceSearch allowCustomValue searchMaxLength={40} placeholderValue="" value={sourceCorrection.supplierCode} onChange={(event) => { const supplier = resolveSupplierInput(supplierOptions, event.target.value); setSourceCorrection((current) => current && { ...current, supplierCode: supplier?.system_code || event.target.value.toUpperCase(), supplierId: supplier?.id || "" }); }} className="mt-1 h-10 w-full">{supplierCodeSearchOptions(supplierOptions)}</AppSelect></label>
              <label className="block">正确送货单号<input required maxLength={100} value={sourceCorrection.noteNumber} onChange={(event) => setSourceCorrection((current) => current && { ...current, noteNumber: event.target.value })} className="mt-1 h-10 w-full rounded-lg border px-3"/></label>
              <label className="block">送货日期<input required type="date" value={sourceCorrection.documentDate} onChange={(event) => setSourceCorrection((current) => current && { ...current, documentDate: event.target.value })} className="mt-1 h-10 w-full rounded-lg border px-3"/></label>
              <div className="grid gap-3 sm:grid-cols-2"><label className="block">目标来源采购价（CNY/件）<input required inputMode="decimal" placeholder="按新供应商纸单填写" value={sourceCorrection.destinationPurchasePrice} onChange={(event) => setSourceCorrection((current) => current && { ...current, destinationPurchasePrice: event.target.value })} className="mt-1 h-10 w-full rounded-lg border px-3"/></label><label className="block">目标来源最新成本价（CNY/件）<input required inputMode="decimal" placeholder="按新供应商成本填写" value={sourceCorrection.destinationLatestCost} onChange={(event) => setSourceCorrection((current) => current && { ...current, destinationLatestCost: event.target.value })} className="mt-1 h-10 w-full rounded-lg border px-3"/></label></div>
              <label className="block">更正原因（必填）<textarea required minLength={2} maxLength={500} value={sourceCorrection.reason} onChange={(event) => setSourceCorrection((current) => current && { ...current, reason: event.target.value })} className="mt-1 min-h-20 w-full rounded-lg border px-3 py-2"/></label>
              {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p> : null}
              <div className="flex justify-end gap-2 border-t pt-3"><button type="button" disabled={busy} onClick={() => setSourceCorrection(null)} className="rounded-lg border px-4 py-2">取消</button><button type="submit" disabled={busy || !sourceCorrection.supplierId} className="rounded-lg bg-amber-700 px-4 py-2 text-white disabled:opacity-40">确认留痕更正</button></div>
            </form> : null}
          </AppDialog>
          </section> : null}
          <AppDialog open={receiptPricingDraft !== null} title="更正回货来源价格" description="按当前产品行、供应商及送货单更正采购价和/或最新成本价。两项同时更正时在同一事务内保存；原记录及修改原因留痕，已付款送货单仍须财务处理。" onClose={() => { if (!busy) { setReceiptPricingDraft(null); setError(""); } }}>
            {receiptPricingDraft ? <form className="space-y-3 text-sm" onSubmit={async (event) => {
              event.preventDefault();
              const draft = receiptPricingDraft;
              const purchase = draft.canEditPurchasePrice ? parseProcurementCost(draft.purchasePrice) : null;
              const latestCostText = draft.latestCost.trim();
              const latestCost = draft.canEditLatestCost && latestCostText ? parseProcurementCost(latestCostText) : null;
              const currentPurchase = Number(draft.receipt.purchase_unit_price_cny);
              const currentCost = draft.receipt.warehouse_actual_unit_cost_cny == null ? null : Number(draft.receipt.warehouse_actual_unit_cost_cny);
              const updatePurchase = draft.canEditPurchasePrice && purchase !== null && Math.round(purchase * 100) !== Math.round(currentPurchase * 100);
              const updateCost = draft.canEditLatestCost && latestCost !== null
                && (currentCost === null || Math.round(latestCost * 100) !== Math.round(currentCost * 100));
              if ((draft.canEditPurchasePrice && purchase === null)
                || (draft.canEditLatestCost && latestCostText !== "" && latestCost === null)
                || (draft.canEditLatestCost && currentCost !== null && latestCostText === "")
                || (!updatePurchase && !updateCost) || draft.reason.trim().length < 2) {
                setError("请至少更正一项价格，并填写有效金额及至少2字修改原因"); return;
              }
              const saved = await request(`/api/stock-orders/${id}/receipts/pricing`, "PATCH", {
                allocation_id: draft.receipt.id,
                update_purchase_price: updatePurchase,
                expected_purchase_price_cny: updatePurchase ? currentPurchase : null,
                new_purchase_price_cny: updatePurchase ? purchase : null,
                update_latest_cost: updateCost,
                expected_latest_cost_cny: updateCost ? currentCost : null,
                new_latest_cost_cny: updateCost ? latestCost : null,
                reason: draft.reason.trim(),
              });
              if (saved) setReceiptPricingDraft(null);
            }}>
              <p className="rounded-lg bg-slate-50 p-2">产品行第 {items.find((item) => item.id === receiptPricingDraft.receipt.stock_order_item_id)?.line_number || "—"} 项 · 供应商 {receiptPricingDraft.receipt.supplier_code} · 送货单 {receiptPricingDraft.receipt.note_number}</p>
              {receiptPricingDraft.canEditPurchasePrice ? <label className="block">采购价（CNY/件）<input inputMode="decimal" value={receiptPricingDraft.purchasePrice} onChange={(event) => setReceiptPricingDraft((current) => current && { ...current, purchasePrice: event.target.value })} className="mt-1 h-10 w-full rounded border px-3"/></label> : null}
              {receiptPricingDraft.canEditLatestCost ? <label className="block">最新成本价（CNY/件）<input inputMode="decimal" placeholder="未录入" value={receiptPricingDraft.latestCost} onChange={(event) => setReceiptPricingDraft((current) => current && { ...current, latestCost: event.target.value })} className="mt-1 h-10 w-full rounded border px-3"/></label> : null}
              <label className="block">更正原因（必填）<textarea required minLength={2} maxLength={500} value={receiptPricingDraft.reason} onChange={(event) => setReceiptPricingDraft((current) => current && { ...current, reason: event.target.value })} className="mt-1 min-h-20 w-full rounded border px-3 py-2"/></label>
              {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p> : null}
              <div className="flex justify-end gap-2 border-t pt-3"><button type="button" disabled={busy} onClick={() => setReceiptPricingDraft(null)} className="rounded border px-4 py-2">取消</button><button type="submit" disabled={busy} className="rounded bg-violet-700 px-4 py-2 text-white disabled:opacity-40">{busy ? "正在保存…" : "确认留痕更正"}</button></div>
            </form> : null}
          </AppDialog>
          <AppDialog open={reverseDraft !== null} title="冲正回货送货单记录" description="保留原始记录并追加反向账目；已理货或交货代的数量不可冲正。请先核对实物、纸质单据及财务付款。" onClose={() => { if (!busy) { setReverseDraft(null); setError(""); } }}>
            {reverseDraft ? <form onSubmit={(event) => { event.preventDefault(); void confirmReverseReceipt(); }} className="space-y-3 text-sm">
              <p>供应商 {reverseDraft.receipt.supplier_code} · 送货单 {reverseDraft.receipt.note_number} · 当前可冲正 {reverseDraft.receipt.remaining_quantity} 件</p>
              <label className="block">冲正数量（必填）<input required type="number" min={1} max={reverseDraft.receipt.remaining_quantity} step={1} value={reverseDraft.quantity} onChange={(event) => setReverseDraft((current) => current && { ...current, quantity: event.target.value })} className="mt-1 h-10 w-full rounded-lg border px-3"/></label>
              <label className="block">实物及送货单更正原因（必填）<textarea required maxLength={1000} value={reverseDraft.reason} onChange={(event) => setReverseDraft((current) => current && { ...current, reason: event.target.value })} className="mt-1 min-h-20 w-full rounded-lg border px-3 py-2"/></label>
              {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p> : null}
              <div className="flex justify-end gap-2 border-t pt-3"><button type="button" disabled={busy} onClick={() => setReverseDraft(null)} className="rounded-lg border px-4 py-2">取消</button><button type="submit" disabled={busy} className="rounded-lg bg-rose-700 px-4 py-2 text-white disabled:opacity-40">{busy ? "正在冲正…" : "确认冲正"}</button></div>
            </form> : null}
          </AppDialog>
          <AppDialog open={batchReceiptDraft !== null} title={singleReceiptItem ? "单项产品分来源登记回货" : "批量登记产品回货"} width="max-w-7xl" description="同一产品可按不同供应商或送货单拆分数量；各来源合计不得超过剩余未回数量，整批一次提交。" onClose={() => { if (!busy) { setBatchReceiptDraft(null); setQuickSupplier(null); setError(""); } }}>
            {batchReceiptDraft?.length ? <form onSubmit={(event) => { event.preventDefault(); void confirmBatchReceipt(); }} className="space-y-4 text-sm">
              {singleReceiptItem ? <p role="status" className={`rounded-lg px-3 py-2 text-sm ${singleReceiptQuantity > singleReceiptItem.quantity - singleReceiptItem.received_quantity ? "bg-rose-50 text-rose-700" : "bg-cyan-50 text-cyan-900"}`}>第 {singleReceiptItem.line_number} 项 · 本次已分配 {singleReceiptQuantity} / 剩余可回 {singleReceiptItem.quantity - singleReceiptItem.received_quantity} 件；每行可选不同供应商和送货单。</p> : null}
              {!singleReceiptItem ? <div className="rounded-lg border border-cyan-100 bg-cyan-50 p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><div><strong className="text-cyan-950">本批统一来源（同一供应商/送货单时填写一次）</strong><p className="mt-1 text-xs text-cyan-900">应用后会填入所有已选产品；来源不同的产品可在下方逐项修改，或使用“拆分来源”登记多家供应商/多张送货单。回货数量和采购单价仍逐项核对。</p></div></div>
                <div className="grid gap-2 md:grid-cols-[1fr_1.2fr_180px_auto] md:items-end">
                  <label className="text-xs text-slate-700">供应商代码<AppSelect aria-label="本批统一供应商代码" forceSearch allowCustomValue searchMaxLength={40} placeholderValue="" value={batchReceiptSourceDraft.supplierCode} className="mt-1 h-9 w-full" onChange={(event) => { const supplier = resolveSupplierInput(supplierOptions, event.target.value); setBatchReceiptSourceDraft((current) => ({ ...current, supplierCode: supplier?.system_code || event.target.value.toUpperCase(), supplierId: supplier?.id || "" })); }}>{supplierCodeSearchOptions(supplierOptions)}</AppSelect>{batchReceiptSourceDraft.supplierCode && !batchReceiptSourceDraft.supplierId ? <small className="text-amber-700">代码或名称未匹配启用档案</small> : null}</label>
                  <label className="text-xs text-slate-700">供应商纸质送货单号（可后补）<input aria-label="本批统一送货单号" maxLength={100} value={batchReceiptSourceDraft.noteNumber} onChange={(event) => setBatchReceiptSourceDraft((current) => ({ ...current, noteNumber: event.target.value }))} className="mt-1 h-9 w-full rounded border bg-white px-2"/></label>
                  <label className="text-xs text-slate-700">送货日期<input aria-label="本批统一送货日期" required type="date" max={new Date().toLocaleDateString("en-CA")} value={batchReceiptSourceDraft.documentDate} onChange={(event) => setBatchReceiptSourceDraft((current) => ({ ...current, documentDate: event.target.value }))} className="mt-1 h-9 w-full rounded border bg-white px-2"/></label>
                  <button type="button" onClick={applyBatchSourceToAll} disabled={busy || !batchReceiptSourceDraft.supplierId || !batchReceiptSourceDraft.documentDate} className="h-9 rounded-lg border border-cyan-300 bg-white px-3 text-cyan-900 disabled:opacity-40">应用到本批产品</button>
                </div>
              </div> : null}
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full min-w-[1080px] text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600"><tr><th className="px-2 py-2">产品项</th><th className="px-2 py-2">剩余未回</th><th className="px-2 py-2">本次回货数量 *</th><th className="px-2 py-2">供应商代码 *</th><th className="px-2 py-2">送货单号（可后补）</th><th className="px-2 py-2">送货日期 *</th><th className="px-2 py-2">采购单价 CNY /件 *</th><th className="px-2 py-2">操作</th></tr></thead>
                  <tbody>{batchReceiptDraft.map((line) => {
                    const item = items.find((row) => row.id === line.itemId);
                    const supplier = matchActiveSupplierCode(supplierOptions, line.supplierCode);
                    if (!item) return null;
                    const itemSourceRows = batchReceiptDraft.filter((candidate) => candidate.itemId === item.id);
                    const sourceIndex = itemSourceRows.findIndex((candidate) => candidate.rowId === line.rowId) + 1;
                    return <tr key={line.rowId} className="border-t align-top">
                      <td className="max-w-48 px-2 py-2"><strong>产品第 {item.line_number} 项 · 来源 {sourceIndex}/{itemSourceRows.length}</strong><span className="mt-1 block break-words text-slate-600">{[item.item_name, item.brand, item.model, item.quality].filter(Boolean).join(" · ")}</span>{itemSourceRows.length > 1 ? <small className="mt-1 block text-cyan-800">同一 PI 产品拆分采购；各来源回货数量合计不得超过剩余未回数</small> : null}</td>
                      <td className="px-2 py-2 pt-4 text-right tabular-nums">{item.quantity - item.received_quantity}</td>
                      <td className="px-2 py-2"><input aria-label={`第 ${item.line_number} 项本次回货数量`} required type="number" min={1} max={item.quantity - item.received_quantity} step={1} value={line.quantity} onChange={(event) => updateBatchReceiptLine(line.rowId, { quantity: event.target.value })} className="h-9 w-24 rounded border px-2 text-right"/></td>
                      <td className="px-2 py-2"><AppSelect aria-label={`第 ${item.line_number} 项供应商代码`} forceSearch allowCustomValue searchMaxLength={40} placeholderValue="" required value={line.supplierCode} className={`h-9 w-36 ${supplier ? "" : "border-amber-400"}`} onChange={(event) => { const matched = resolveSupplierInput(supplierOptions, event.target.value); updateBatchReceiptLine(line.rowId, { supplierCode: matched?.system_code || event.target.value.toUpperCase(), supplierId: matched?.id || "" }); }}>{supplierCodeSearchOptions(supplierOptions)}</AppSelect>{!supplier ? <small className="mt-1 block text-amber-700">{line.supplierCode ? "代码或名称未匹配启用档案" : "请选择启用供应商"}</small> : null}{!supplier && line.supplierCode.trim() && data.can_manage_suppliers ? <button type="button" onClick={() => { setError(""); setQuickSupplier((current) => current?.rowId === line.rowId ? null : { rowId: line.rowId, systemCode: /^[A-Z0-9-]+$/i.test(line.supplierCode.trim()) ? line.supplierCode.trim().toUpperCase() : "", shortName: /^[A-Z0-9-]+$/i.test(line.supplierCode.trim()) ? "" : line.supplierCode.trim(), mainProducts: "", settlementCycle: "", settlementDays: "" }); }} className="mt-1 block text-amber-800 underline">在此新增供应商档案</button> : null}</td>
                      <td className="px-2 py-2"><input aria-label={`第 ${item.line_number} 项送货单号`} maxLength={100} value={line.noteNumber} onChange={(event) => updateBatchReceiptLine(line.rowId, { noteNumber: event.target.value })} className="h-9 w-36 rounded border px-2"/>{singleReceiptItem ? (() => {
                        const seen = new Set<string>();
                        const recentNotes = (data.receipts || []).filter((receipt) => {
                          if (receipt.correction_of || receipt.remaining_quantity <= 0 || receipt.number_pending || !supplierOptions.some((option) => option.system_code === receipt.supplier_code)) return false;
                          const key = `${receipt.supplier_code}\u0000${receipt.note_number}`;
                          if (seen.has(key)) return false;
                          seen.add(key);
                          return true;
                        }).slice(0, 5);
                        return recentNotes.length ? <div className="mt-1 flex max-w-36 flex-wrap gap-1">{recentNotes.map((receipt) => <button key={`${receipt.supplier_code}\u0000${receipt.note_number}`} type="button" title="复用这张已关联送货单；请核对纸单，采购单价仍需逐行核对" onClick={() => { const selected = supplierOptions.find((option) => option.system_code === receipt.supplier_code); if (selected) updateBatchReceiptLine(line.rowId, { supplierId: selected.id, supplierCode: selected.system_code, noteNumber: receipt.note_number, documentDate: receipt.document_date }); }} className="rounded border px-1.5 py-0.5 text-cyan-800 hover:border-cyan-500">{receipt.supplier_code} · {receipt.note_number}</button>)}</div> : null;
                      })() : null}</td>
                      <td className="px-2 py-2"><input aria-label={`第 ${item.line_number} 项送货日期`} required type="date" max={new Date().toLocaleDateString("en-CA")} value={line.documentDate} onChange={(event) => updateBatchReceiptLine(line.rowId, { documentDate: event.target.value })} className="h-9 w-36 rounded border px-2"/></td>
                      <td className="px-2 py-2"><input aria-label={`第 ${item.line_number} 项采购单价`} required inputMode="decimal" value={line.unitPrice} onChange={(event) => updateBatchReceiptLine(line.rowId, { unitPrice: event.target.value })} className="h-9 w-28 rounded border px-2 text-right"/></td>
                      <td className="px-2 py-2"><div className="flex flex-col items-start gap-1">{sourceIndex === itemSourceRows.length && itemSourceRows.length < item.quantity - item.received_quantity ? <><button type="button" title="为同一 PI 产品增加一条供应商/送货单分配，不会增加订单产品数量" onClick={() => addBatchReceiptSource(item.id)} disabled={busy || batchReceiptDraft.length >= 500} className="whitespace-nowrap text-blue-700 hover:underline disabled:opacity-40">＋ 拆分来源</button><small className="max-w-32 text-slate-500">新增行沿用供应商，可修改；单号、数量及单价逐行填写</small></> : null}{itemSourceRows.length > 1 ? <button type="button" onClick={() => removeBatchReceiptSource(line.rowId)} disabled={busy} className="whitespace-nowrap text-rose-700 hover:underline disabled:opacity-40">移除此来源</button> : null}</div></td>
                    </tr>;
                  })}</tbody>
                </table>
              </div>
              {quickSupplier ? <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
                <div className="flex items-center justify-between gap-2"><strong>新增供应商档案</strong><button type="button" onClick={() => setQuickSupplier(null)} className="text-amber-900 underline">取消</button></div>
                <p className="mt-1 text-xs text-amber-900">请先核对是否已有档案；新增成功后只应用到当前来源行。现金结无代码可留空，由系统生成代码。</p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <label>供应商代码（现金结可留空）<input maxLength={40} value={quickSupplier.systemCode} onChange={(event) => setQuickSupplier((current) => current && { ...current, systemCode: event.target.value })} className="mt-1 h-9 w-full rounded border bg-white px-2"/></label>
                  <label>供应商名称（选填）<input maxLength={200} value={quickSupplier.shortName} onChange={(event) => setQuickSupplier((current) => current && { ...current, shortName: event.target.value })} className="mt-1 h-9 w-full rounded border bg-white px-2"/></label>
                  <label>主供产品（必填）<input maxLength={2000} value={quickSupplier.mainProducts} onChange={(event) => setQuickSupplier((current) => current && { ...current, mainProducts: event.target.value })} className="mt-1 h-9 w-full rounded border bg-white px-2"/></label>
                  <label>商务条件（必填）<select value={quickSupplier.settlementCycle} onChange={(event) => setQuickSupplier((current) => current && { ...current, settlementCycle: event.target.value })} className="mt-1 h-9 w-full rounded border bg-white px-2"><option value="">请选择</option><option value="CASH">现金结</option><option value="WEEKLY">周结</option><option value="SEMI_MONTHLY">半月结</option><option value="MONTHLY">月结</option><option value="NET_DAYS">固定天数</option><option value="OTHER">其他</option></select></label>
                  {quickSupplier.settlementCycle === "NET_DAYS" ? <label>账期天数（必填）<input type="number" min={1} max={365} value={quickSupplier.settlementDays} onChange={(event) => setQuickSupplier((current) => current && { ...current, settlementDays: event.target.value })} className="mt-1 h-9 w-full rounded border bg-white px-2"/></label> : null}
                </div>
                <button type="button" disabled={busy} onClick={() => void createQuickSupplier()} className="mt-3 rounded-lg bg-amber-800 px-3 py-2 text-white disabled:opacity-40">{busy ? "正在新增…" : "保存供应商并选中当前来源"}</button>
              </div> : null}
              <label className="block">本批操作说明（选填）<textarea maxLength={1000} value={progressNote} onChange={(event) => setProgressNote(event.target.value)} placeholder="例如：同批次到货；如有差异请说明" className="mt-1 min-h-16 w-full rounded-lg border px-3 py-2"/></label>
              {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p> : null}
              <div className="flex justify-end gap-2 border-t pt-3"><button type="button" disabled={busy} onClick={() => { setBatchReceiptDraft(null); setQuickSupplier(null); }} className="rounded-lg border px-4 py-2">取消</button><button type="submit" disabled={busy || batchReceiptDraft.some((line) => !line.supplierId)} className="rounded-lg bg-cyan-700 px-4 py-2 font-medium text-white disabled:opacity-40">{busy ? "整批提交中…" : singleReceiptItem && batchReceiptDraft.length === 1 ? "确认登记回货" : `确认登记 ${batchReceiptDraft.length} 条回货来源`}</button></div>
            </form> : null}
          </AppDialog>
          <AppDialog open={shipmentDraft !== null} title="确认本批交货代数量" description="逐项填写本次交接件数，不超过已理货未交货数量；费用可在备货页独立登记，不必等到交货代。" onClose={() => { if (!busy) { setShipmentDraft(null); setError(""); } }}>
            {shipmentDraft ? <form onSubmit={(event) => { event.preventDefault(); void confirmShipment(); }} className="space-y-4 text-sm">
              <p className="rounded-lg bg-blue-50 p-3 text-blue-900">本次交接 {shipmentDraft.lines.length} 项、{shipmentDraft.lines.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0)} 件。请先核对实物和交接凭证。</p>
              <div className="max-h-64 space-y-2 overflow-y-auto rounded-lg border p-2">{shipmentDraft.lines.map((line) => { const item = items.find((row) => row.id === line.itemId); if (!item) return null; const available = item.prepared_quantity - item.shipped_quantity; return <label key={line.itemId} className="flex items-center justify-between gap-3 rounded border px-3 py-2"><span className="min-w-0 truncate">第 {item.line_number} 项 · {item.model || item.item_name}<small className="block text-slate-500">已交 {item.shipped_quantity}/{item.quantity} · 本次最多 {available} 件</small></span><input required type="number" min={1} max={available} step={1} aria-label={`第 ${item.line_number} 项本次交货代数量`} value={line.quantity} onChange={(event) => setShipmentDraft((current) => current && { ...current, lines: current.lines.map((row) => row.itemId === line.itemId ? { ...row, quantity: event.target.value } : row) })} className="h-9 w-24 rounded border px-2 text-right"/></label>; })}</div>
              <label className="block">货代交接信息（必填）<textarea required maxLength={1000} value={shipmentDraft.note} onChange={(event) => setShipmentDraft((current) => current && { ...current, note: event.target.value })} placeholder="货代名称、交接时间、运单号或交接凭证" className="mt-1 min-h-20 w-full rounded-lg border px-3 py-2"/></label>
              {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p> : null}
              {data.delivery_notes?.length ? <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3"><div><b className="text-amber-950">关联供应商送货单纸单照片</b><p className="mt-1 text-xs leading-5 text-amber-900">已确认单号共用同一纸单；待补单号须核对后关联。可现在上传，也可交货代后补传，不阻断交接。</p></div><div className="space-y-2">{data.delivery_notes.map((note) => <SupplierDeliveryNoteFiles key={note.id} note={note} relatedNotes={data.delivery_notes} compact canUpload={data.can_upload_delivery_note_files} onUploaded={() => void load()}/>)}</div><p className="text-xs text-amber-900">未上传 {data.delivery_notes.filter((note) => note.attachments.length === 0).length} 张送货单照片；仍可继续交货代，之后可在“送货单纸单凭证”中补充。</p></div> : <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">本 PI 尚无已登记的送货单回货记录；交货代后如需补录凭证，请先完善对应送货单关联。</p>}
              <div className="flex justify-end gap-2 border-t pt-4"><button type="button" disabled={busy} onClick={() => { setShipmentDraft(null); setError(""); }} className="rounded-lg border px-4 py-2">取消</button><button type="submit" disabled={busy} className="rounded-lg bg-emerald-600 px-4 py-2 font-medium text-white disabled:opacity-40">{busy ? "正在记录…" : "确认交货代（照片可稍后补传）"}</button></div>
            </form> : null}
          </AppDialog>
          <AppDialog open={expenseDrafts !== null} title="登记备货费用" description="可添加多项；供应商包装费须关联真实送货单。" width="max-w-2xl" onClose={() => { if (!busy) { setExpenseDrafts(null); setError(""); } }}>
            {expenseDrafts ? <form onSubmit={(event) => { event.preventDefault(); void recordExpense(); }} className="space-y-3 text-sm">
              <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">{expenseDrafts.map((draft, index) => {
                const update = (changes: Partial<ExpenseDraft>) => setExpenseDrafts((current) => current?.map((row) => row.id === draft.id ? { ...row, ...changes } : row) || null);
                return <div key={draft.id} className="space-y-2 rounded-lg border p-3">
                  <div className="flex items-center justify-between"><strong>费用 {index + 1}</strong>{expenseDrafts.length > 1 ? <button type="button" disabled={busy} onClick={() => setExpenseDrafts((current) => current?.filter((row) => row.id !== draft.id) || null)} className="text-rose-700">移除</button> : null}</div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block">费用类型<AppSelect value={draft.type} onChange={(event) => update({ type: event.target.value as ExpenseDraft["type"], supplierCode: "", noteId: "" })} className="mt-1 h-10 w-full"><option value="PACKAGING">供应商包装费</option><option value="SHIPPING">出货费用</option><option value="OTHER">其他费用</option></AppSelect></label>
                    <label className="block">金额（CNY）<input required inputMode="decimal" value={draft.amount} onChange={(event) => update({ amount: event.target.value })} className="mt-1 h-10 w-full rounded border px-3" placeholder="本次实际发生金额"/></label>
                  </div>
                  {draft.type === "PACKAGING" ? <div className="space-y-2 rounded-lg border p-3">
                    {!(data?.delivery_notes || []).some((note) => !note.number_pending) ? <p className="text-amber-700">此备货单尚无已补全号码的真实送货单；请先登记或补全回货来源，再关联包装费。</p> : null}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block">供应商（必填）<AppSelect required forceSearch value={draft.supplierCode} onChange={(event) => update({ supplierCode: event.target.value, noteId: "" })} className="mt-1 h-10 w-full"><option value="">请选择供应商</option>{[...new Set((data?.delivery_notes || []).filter((note) => !note.number_pending).map((note) => note.supplier_code))].filter(Boolean).map((code) => <option key={code} value={code}>{code}</option>)}</AppSelect></label>
                      <label className="block">送货单（必填）<AppSelect required value={draft.noteId} onChange={(event) => update({ noteId: event.target.value })} className="mt-1 h-10 w-full"><option value="">请选择关联送货单</option>{(data?.delivery_notes || []).filter((note) => !note.number_pending && note.supplier_code === draft.supplierCode).map((note) => <option key={note.id} value={note.id}>{note.note_number} · {note.document_date}</option>)}</AppSelect></label>
                    </div>
                  </div> : null}
                  {draft.type === "OTHER" ? <label className="block">费用项目（必填）<input required minLength={2} maxLength={100} value={draft.item} onChange={(event) => update({ item: event.target.value })} className="mt-1 h-10 w-full rounded border px-3"/></label> : null}
                  <label className="block">说明（选填）<textarea maxLength={500} rows={2} value={draft.description} onChange={(event) => update({ description: event.target.value })} className="mt-1 w-full rounded border px-3 py-2"/></label>
                </div>;
              })}</div>
              <button type="button" disabled={busy || expenseDrafts.length >= 20} onClick={() => setExpenseDrafts((current) => current && [...current, newExpenseDraft()])} className="rounded border border-blue-200 px-3 py-2 text-blue-700 disabled:opacity-40">＋ 增加费用项</button>
              {error ? <p role="alert" className="text-rose-700">{error}</p> : null}
              <div className="flex justify-end gap-2"><button type="button" disabled={busy} onClick={() => setExpenseDrafts(null)} className="rounded border px-4 py-2">取消</button><button type="submit" disabled={busy} className="rounded bg-blue-600 px-4 py-2 text-white disabled:opacity-40">{busy ? "正在登记…" : `确认登记 ${expenseDrafts.length} 项`}</button></div>
            </form> : null}
          </AppDialog>
          <AppDialog open={historicalExpenseDraft !== null} title="核对更正费用" description="原记录保留审计轨迹；包装费更正为正数时必须核对并绑定本备货单真实供应商送货单。" onClose={() => { if (!busy) { setHistoricalExpenseDraft(null); setError(""); } }}>
            {historicalExpenseDraft ? <form onSubmit={(event) => { event.preventDefault(); void correctHistoricalExpense(); }} className="space-y-3 text-sm">
              <p>费用类型：{historicalExpenseDraft.type === "PACKAGING" ? "包装费用" : historicalExpenseDraft.type === "SHIPPING" ? "出货费用" : "其他费用"} · 当前 CNY {historicalExpenseDraft.expected}</p>
              <label className="block">核实后金额（CNY）<input required inputMode="decimal" value={historicalExpenseDraft.amount} onChange={(event) => setHistoricalExpenseDraft((current) => current && { ...current, amount: event.target.value })} className="mt-1 h-10 w-full rounded border px-3"/></label>
              {historicalExpenseDraft.type === "PACKAGING" && Number(historicalExpenseDraft.amount) > 0 ? <div className="space-y-3 rounded-lg border p-3">
                <label className="block">已关联供应商（必填）<AppSelect required forceSearch value={historicalExpenseDraft.supplierCode} onChange={(event) => setHistoricalExpenseDraft((current) => current && { ...current, supplierCode: event.target.value, noteId: "" })} className="mt-1 h-10 w-full"><option value="">请选择供应商</option>{[...new Set((data?.delivery_notes || []).filter((note) => !note.number_pending).map((note) => note.supplier_code))].filter(Boolean).map((code) => <option key={code} value={code}>{code}</option>)}</AppSelect></label>
                <label className="block">真实送货单（必填）<AppSelect required value={historicalExpenseDraft.noteId} onChange={(event) => setHistoricalExpenseDraft((current) => current && { ...current, noteId: event.target.value })} className="mt-1 h-10 w-full"><option value="">请选择送货单</option>{(data?.delivery_notes || []).filter((note) => !note.number_pending && note.supplier_code === historicalExpenseDraft.supplierCode).map((note) => <option key={note.id} value={note.id}>{note.note_number} · {note.document_date}</option>)}</AppSelect></label>
              </div> : null}
              {historicalExpenseDraft.type === "OTHER" && Number(historicalExpenseDraft.amount) > 0 ? <><label className="block">费用项目（必填）<input required minLength={2} maxLength={100} value={historicalExpenseDraft.item} onChange={(event) => setHistoricalExpenseDraft((current) => current && { ...current, item: event.target.value })} className="mt-1 h-10 w-full rounded border px-3"/></label><label className="block">费用说明（选填）<textarea maxLength={500} value={historicalExpenseDraft.description} onChange={(event) => setHistoricalExpenseDraft((current) => current && { ...current, description: event.target.value })} className="mt-1 min-h-20 w-full rounded border px-3 py-2"/></label></> : null}
              <label className="block">更正原因（必填）<textarea required minLength={2} maxLength={500} value={historicalExpenseDraft.reason} onChange={(event) => setHistoricalExpenseDraft((current) => current && { ...current, reason: event.target.value })} className="mt-1 min-h-20 w-full rounded border px-3 py-2"/></label>
              {error ? <p role="alert" className="text-rose-700">{error}</p> : null}<div className="flex justify-end gap-2"><button type="button" disabled={busy} onClick={() => setHistoricalExpenseDraft(null)} className="rounded border px-4 py-2">取消</button><button type="submit" disabled={busy} className="rounded bg-blue-600 px-4 py-2 text-white disabled:opacity-40">确认更正</button></div>
            </form> : null}
          </AppDialog>
          <ConfirmDialog open={batchStage !== null} title="确认选中产品已完成理货？"
            description={`仅将选中且已回齐、尚未理货完成的 ${preparableItems.length} 项更新至订购数；其他已选项目会跳过。所有回货必须已逐项关联供应商及送货单；此操作不会补录回货。`}
            confirmLabel="确认更新实物进度" busy={busy} onCancel={() => { if (!busy) setBatchStage(null); }} onConfirm={() => { if (batchStage) void runBatchProgress(batchStage); }}/>
          {data.can_prepare ? (
            <section className="mx-5 mb-5 rounded-xl border border-blue-100 bg-blue-50/50 p-4">
              <h2 className="font-semibold">仓库完善备货信息</h2>
              <div className="mt-3 grid gap-3 md:grid-cols-[1fr_260px]">
                <label className="text-sm">
                  <span className="mb-1 block text-slate-600">
                    整单备货要求（必填）
                  </span>
                  <textarea
                    rows={3}
                    value={requirements}
                    onChange={(e) => setRequirements(e.target.value)}
                    placeholder="例如：按型号分袋、贴客户标签、易碎屏单独加固"
                    className="w-full rounded-lg border p-3"
                  />
                </label>
                <AppDateTimeField label="期望备齐时间" value={expected} onChange={setExpected} help="按您设备当地时间选择；如尚未确定可暂不安排。" />
              </div>
              <div className="mt-3 flex justify-end gap-2">
                <button
                  disabled={busy}
                  onClick={() => void saveDraft()}
                  className="inline-flex h-10 items-center gap-2 rounded-lg border bg-white px-4 text-sm"
                >
                  <Save size={16} />
                  保存待完善内容
                </button>
                {data.can_submit ? (
                  <button
                    disabled={busy}
                    onClick={() => void submit()}
                    className="inline-flex h-10 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm text-white"
                  >
                    <Send size={16} />
                    确认备货草稿
                  </button>
                ) : null}
              </div>
            </section>
          ) : null}
          {data.can_update && data.allowed_statuses.some((key) => ["SHORTAGE", "CANCELLED"].includes(key)) ? (
            <section className="mx-5 mb-5 rounded-xl border border-emerald-100 bg-emerald-50/50 p-4">
              <h2 className="font-semibold">整单异常处理</h2>
              <p className="mt-1 text-xs text-slate-600">常规进度请在产品明细逐项更新；整单缺货或取消才使用此入口。</p>
              <div className="mt-3 grid gap-3 md:grid-cols-[220px_1fr_auto]">
                <select
                  value={status}
                  onChange={(e) =>
                    setStatus(e.target.value as StockOrderStatus)
                  }
                  className="h-10 rounded-lg border bg-white px-3 text-sm"
                >
                  {data.allowed_statuses.filter((key) => ["SHORTAGE", "CANCELLED"].includes(key) || (o.status === "SHORTAGE" && key === "PREPARING")).map((key) => (
                    <option key={key} value={key}>
                      {STOCK_STATUS_LABELS[key]}
                    </option>
                  ))}
                </select>
                <input
                  value={exceptionNote}
                  onChange={(e) => setExceptionNote(e.target.value)}
                  maxLength={1000}
                  aria-label="本次整单异常处理原因"
                  placeholder={
                    status === "SHORTAGE" || status === "CANCELLED"
                      ? "必须填写本次缺货或取消的具体原因"
                      : "填写本次恢复备货的说明"
                  }
                  className="h-10 rounded-lg border px-3 text-sm"
                />
                <button
                  disabled={busy}
                  onClick={() => void updateStatus().catch((cause) => setError(cause instanceof Error ? cause.message : "回货数量格式不正确"))}
                  className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm text-white"
                >
                  <PackageCheck size={17} />
                  确认状态
                </button>
              </div>
            </section>
          ) : null}
          {data.can_record_expense || data.expenses ? <section className="mx-5 mb-5 rounded-xl border bg-slate-50 p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">备货费用明细（CNY）</h2><p className="mt-1 text-xs text-slate-500">包装费关联供应商和送货单并计入供应商对账；同纸单关联多个 PI 时，只填写本 PI 承担的份额。出货费、其他费不计入供应商账款。</p></div>{data.can_record_expense ? <button type="button" disabled={busy} onClick={() => void openExpense()} className="rounded-lg border border-blue-200 bg-white px-3 py-2 text-blue-700 disabled:opacity-40">＋ 登记费用</button> : null}</div>
            {data.expense_entries?.length ? <div className="mt-3 space-y-2">{data.expense_entries.map((entry) => {
              const correction = (data.expense_entry_corrections || []).find((row) => row.entry_id === entry.id);
              const amount = Number(correction?.revised_cny ?? entry.amount_cny);
              const noteId = correction ? correction.delivery_note_id : entry.delivery_note_id;
              const note = (data.delivery_notes || []).find((row) => row.id === noteId);
              return <div key={entry.id} className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border bg-white px-3 py-2"><span>{entry.expense_type === "PACKAGING" ? "包装费用" : entry.expense_type === "SHIPPING" ? "出货费用" : correction?.expense_item || entry.expense_item || "其他费用"}<small className="ml-2 text-slate-500">{entry.expense_type === "PACKAGING" && amount > 0 ? `供应商 ${note?.supplier_code || "已关联"} · 送货单 ${note?.note_number || "已关联"}` : "公司费用"}</small>{correction?.description || entry.description ? <small className="mt-1 block text-slate-500">{correction?.description || entry.description}</small> : null}{correction ? <small className="ml-2 text-slate-500" title={correction.reason}>已更正</small> : null}</span><span className="flex items-center gap-3 tabular-nums">CNY {amount.toFixed(2)}{data.can_record_expense ? <button type="button" disabled={busy} onClick={() => openEntryExpense(entry)} className="text-blue-700 hover:underline">核对更正</button> : null}</span></div>;
            })}</div> : null}
          </section> : null}
          {data.expenses ? (
            <section className="mx-5 mb-5 rounded-xl border bg-slate-50 p-4 text-sm">
              <h2 className="font-semibold">费用汇总（CNY）</h2>
              <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-slate-700">
                <span>包装费用：CNY {Number(data.expenses.packaging_cost_cny).toFixed(2)}</span>
                <span>出货费用：CNY {Number(data.expenses.shipping_expenses_cny).toFixed(2)}</span>
                <span>其他费用：CNY {Number(data.expenses.procurement_expenses_cny).toFixed(2)}</span>
              </div>
              {data.shipments?.length ? <div className="mt-3 space-y-2 border-t pt-3"><h3 className="font-medium">交货代记录与历史费用</h3>{data.shipments.map((shipment) => <div key={shipment.id} className="rounded-lg border bg-white p-3">
                <p className="font-medium">{new Date(shipment.created_at).toLocaleString("zh-CN")} · {shipment.item_ids.length} 项{shipment.shipment_lines ? `、${shipment.shipment_lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0)} 件` : "完整产品行（历史）"}</p>
                {shipment.shipment_lines ? <p className="mt-1 text-xs text-slate-600">{shipment.shipment_lines.map((line) => { const item = items.find((row) => row.id === line.item_id); return `${item ? `第 ${item.line_number} 项` : "产品"} ${line.quantity} 件`; }).join(" · ")}</p> : null}
                <p className="mt-1 break-words text-slate-600">{shipment.handoff_note}</p>
                <div className="mt-2 flex flex-wrap gap-3 text-xs">{([["PACKAGING", "包装费用", shipment.packaging_cost_cny], ["SHIPPING", "出货费用", shipment.shipping_expenses_cny], ["OTHER", "其他费用", shipment.procurement_expenses_cny]] as const).map(([type, label, original]) => {
                  const current = latestShipmentExpense(shipment.id, type, Number(original));
                  const note = (data.delivery_notes || []).find((row) => row.id === current.correction?.delivery_note_id);
                  return <div key={type} className="rounded border px-2 py-1">{label} CNY {current.amount.toFixed(2)}{type === "PACKAGING" && current.amount > 0 ? <span className={note ? "ml-1 text-emerald-700" : "ml-1 text-amber-700"}>{note ? `已核对 ${note.supplier_code} · ${note.note_number}` : "历史金额待核归属"}</span> : null}{current.correction ? <span className="ml-1 text-slate-500" title={current.correction.reason}>已更正</span> : null}{data.can_record_expense && (current.amount > 0 || current.correction) ? <button type="button" disabled={busy} onClick={() => openHistoricalExpense(shipment.id, type, Number(original))} className="ml-2 text-blue-700 hover:underline">核对更正</button> : null}</div>;
                })}</div>
              </div>)}</div> : null}
            </section>
          ) : null}
          <section className="border-t p-5">
            <h2 className="font-semibold">状态流转记录</h2>
            <div className="mt-3 space-y-2" aria-busy={eventsLoading}>
              {data.events.map((event) => (
                <div
                  key={event.id}
                  className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-50 p-3 text-sm"
                >
                  <time className="text-slate-500">
                    {new Date(event.created_at).toLocaleString("zh-CN")}
                  </time>
                  <span>
                    {event.from_status === event.to_status ? <b>实物进度更新</b> : event.from_status
                      ? `${STOCK_STATUS_LABELS[event.from_status as StockOrderStatus]} → `
                      : ""}
                    {event.from_status !== event.to_status ? <b>{STOCK_STATUS_LABELS[event.to_status]}</b> : null}
                  </span>
                  <span className="min-w-[240px] flex-1 break-words text-slate-600">
                    {readableEventNote(event.note)}
                  </span>
                  <span className="ml-auto text-xs text-slate-400">
                    操作人：{event.creator?.name || event.creator?.email || (event.created_by ? `未知用户（${event.created_by.slice(0, 8)}）` : "历史系统记录")}
                  </span>
                </div>
              ))}
              {!eventsLoading && data.events.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">暂无状态流转记录</p> : null}
            </div>
            {data.event_count > 10 ? <AppPagination page={eventPage} pageSize={10} total={data.event_count} itemLabel="条记录" onPage={(page) => void loadEvents(page)} onPageSize={() => {}} pageSizes={[10]} /> : null}
          </section>
        </section>
      </div>
    </main>
  );
}

