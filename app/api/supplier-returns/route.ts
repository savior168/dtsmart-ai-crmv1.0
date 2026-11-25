import { NextRequest, NextResponse } from "next/server";
import { authErrorStatus, hasPermission, requirePermission } from "@/lib/auth/current-user";
import { sqlErrorMessage } from "@/lib/sales-flow";
import { createAdminClient } from "@/lib/supabase/admin";

const uuid = /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i;
const date = /^\d{4}-\d{2}-\d{2}$/;

async function businessOrderNumbers(admin: ReturnType<typeof createAdminClient>, orderIds: string[]) {
  const numbers = new Map<string, string>();
  const fallbackIds = new Map<string, string>();
  for (let offset = 0; offset < orderIds.length; offset += 100) {
    const orders = await admin.from("stock_orders").select("id,sales_order_id,warehouse_reference_number")
      .in("id", orderIds.slice(offset, offset + 100));
    if (orders.error) throw orders.error;
    for (const order of orders.data || []) {
      if (order.warehouse_reference_number) numbers.set(order.id, order.warehouse_reference_number);
      else if (order.sales_order_id) fallbackIds.set(order.id, order.sales_order_id);
    }
  }
  const salesIds = [...new Set(fallbackIds.values())];
  const salesNumbers = new Map<string, string>();
  for (let offset = 0; offset < salesIds.length; offset += 100) {
    const orders = await admin.from("sales_orders").select("id,warehouse_reference_number")
      .in("id", salesIds.slice(offset, offset + 100));
    if (orders.error) throw orders.error;
    for (const order of orders.data || []) if (order.warehouse_reference_number) salesNumbers.set(order.id, order.warehouse_reference_number);
  }
  for (const [stockId, salesId] of fallbackIds) {
    const number = salesNumbers.get(salesId);
    if (number) numbers.set(stockId, number);
  }
  return numbers;
}

const returnRecordSelect = "id,supplier_id,delivery_note_id,returned_on,reason,status,recorded_at,review_note,reversal_reason,suppliers(system_code,short_name,english_short_name),supplier_delivery_notes(note_number),supplier_return_lines(id,stock_order_item_id,quantity,purchase_unit_price_cny,amount_cny,receipt_allocation_id,supplier_receipt_allocations!supplier_return_lines_receipt_allocation_id_fkey(product_snapshot))";

async function loadReturnRecords(admin: ReturnType<typeof createAdminClient>, options: {
  supplierId: string; status: string; from: string; to: string; search: string; returnId: string; page: number;
  recordedBy?: string;
}) {
  let matchingReturnIds: string[] | null = null;
  const search = options.search.replace(/[%_,().\\]/g, "");
  if (options.search && !search) throw new Error("请填写有效的送货单号或 PI 编号");
  if (search) {
    const ids = new Set<string>();
    let noteMatches = admin.from("supplier_delivery_notes").select("id")
      .ilike("note_number", `%${search}%`).limit(1001);
    if (options.supplierId) noteMatches = noteMatches.eq("supplier_id", options.supplierId);
    const noteRows = await noteMatches;
    if (noteRows.error) throw noteRows.error;
    if ((noteRows.data || []).length >= 1000) throw new Error("匹配送货单较多，请输入更完整的单号");
    const noteIds = (noteRows.data || []).map((row) => row.id);
    if (noteIds.length) {
      let noteReturnQuery = admin.from("supplier_returns").select("id").in("delivery_note_id", noteIds);
      if (options.supplierId) noteReturnQuery = noteReturnQuery.eq("supplier_id", options.supplierId);
      const noteReturns = await noteReturnQuery.limit(1001);
      if (noteReturns.error) throw noteReturns.error;
      if ((noteReturns.data || []).length >= 1000) throw new Error("匹配退货记录较多，请缩小查询范围");
      for (const row of noteReturns.data || []) ids.add(row.id);
    }

    if (/^D\d{6,}$/i.test(search) || /^PI[-A-Z0-9]{8,}$/i.test(search)) {
      const matchingOrders = await (search.toUpperCase().startsWith("PI")
        ? admin.from("stock_orders").select("id").eq("quote_number", search.toUpperCase()).limit(21)
        : admin.from("stock_orders").select("id").eq("warehouse_reference_number", search.toUpperCase()).limit(21));
      if (matchingOrders.error) throw matchingOrders.error;
      const orderIds = (matchingOrders.data || []).slice(0, 20).map((row) => row.id);
      if (search.toUpperCase().startsWith("D")) {
        const salesOrders = await admin.from("sales_orders").select("id")
          .eq("warehouse_reference_number", search.toUpperCase()).limit(21);
        if (salesOrders.error) throw salesOrders.error;
        const salesIds = (salesOrders.data || []).slice(0, 20).map((row) => row.id);
        if (salesIds.length) {
          const linkedStock = await admin.from("stock_orders").select("id").in("sales_order_id", salesIds).limit(21);
          if (linkedStock.error) throw linkedStock.error;
          orderIds.push(...(linkedStock.data || []).slice(0, 20).map((row) => row.id));
        }
      }
      const uniqueOrderIds = [...new Set(orderIds)];
      if (uniqueOrderIds.length) {
        const items = await admin.from("stock_order_items").select("id")
          .in("stock_order_id", uniqueOrderIds).limit(1001);
        if (items.error) throw items.error;
        if ((items.data || []).length >= 1000) throw new Error("订单关联产品较多，请输入更完整的 D/PI 单号");
        const itemIds = (items.data || []).map((row) => row.id);
        if (itemIds.length) {
          const lines = await admin.from("supplier_return_lines").select("supplier_return_id")
            .in("stock_order_item_id", itemIds).limit(1001);
          if (lines.error) throw lines.error;
          if ((lines.data || []).length >= 1000) throw new Error("匹配退货记录较多，请缩小查询范围");
          for (const row of lines.data || []) ids.add(row.supplier_return_id);
        }
      }
    }
    matchingReturnIds = [...ids];
  }

  let query = admin.from("supplier_returns").select(returnRecordSelect)
    .order("returned_on", { ascending: false }).order("recorded_at", { ascending: false })
    .range((options.page - 1) * 50, options.page * 50 - 1);
  if (options.recordedBy) query = query.eq("recorded_by", options.recordedBy);
  if (options.returnId) query = query.eq("id", options.returnId);
  else {
    if (options.supplierId) query = query.eq("supplier_id", options.supplierId);
    if (options.status) query = query.eq("status", options.status);
    if (options.from) query = query.gte("returned_on", options.from);
    if (options.to) query = query.lte("returned_on", options.to);
    if (matchingReturnIds) {
      if (!matchingReturnIds.length) return { rows: [], hasMore: false };
      query = query.in("id", matchingReturnIds);
    }
  }
  const result = await query;
  if (result.error) throw result.error;
  const rows = result.data || [];
  const itemIds = [...new Set(rows.flatMap((record) =>
    (record.supplier_return_lines || []).map((line) => line.stock_order_item_id).filter(Boolean)))];
  const itemOrders = new Map<string, string>();
  for (let offset = 0; offset < itemIds.length; offset += 100) {
    const items = await admin.from("stock_order_items").select("id,stock_order_id").in("id", itemIds.slice(offset, offset + 100));
    if (items.error) throw items.error;
    for (const item of items.data || []) if (item.stock_order_id) itemOrders.set(item.id, item.stock_order_id);
  }
  const orderNumbers = await businessOrderNumbers(admin, [...new Set(itemOrders.values())]);
  const enriched = rows.map((record) => ({
    ...record,
    supplier_return_lines: (record.supplier_return_lines || []).map((line) => {
      const orderId = line.stock_order_item_id ? itemOrders.get(line.stock_order_item_id) : null;
      return { ...line, order_reference_number: orderId ? orderNumbers.get(orderId) || null : null };
    }),
  })).map((record) => ({
    ...record,
    related_order_numbers: [...new Set(record.supplier_return_lines
      .map((line) => line.order_reference_number).filter((number): number is string => Boolean(number)))].sort(),
  }));
  return { rows: enriched, hasMore: options.returnId ? false : rows.length === 50 };
}

export async function GET(request: NextRequest) {
  try {
    const { supabase, account } = await requirePermission("suppliers.returns.view");
    const supplierId = request.nextUrl.searchParams.get("supplier_id") || "";
    const returnSupplierId = request.nextUrl.searchParams.get("return_supplier_id") || "";
    const noteId = request.nextUrl.searchParams.get("note_id") || "";
    const returnId = request.nextUrl.searchParams.get("return_id") || "";
    const returnStatus = request.nextUrl.searchParams.get("return_status") || "";
    const returnFrom = request.nextUrl.searchParams.get("return_from") || "";
    const returnTo = request.nextUrl.searchParams.get("return_to") || "";
    const returnSearch = (request.nextUrl.searchParams.get("return_search") || "").trim();
    const noteSearch = (request.nextUrl.searchParams.get("note_search") || "").trim();
    const noteFrom = request.nextUrl.searchParams.get("note_from") || "";
    const noteTo = request.nextUrl.searchParams.get("note_to") || "";
    const returnPage = Number(request.nextUrl.searchParams.get("return_page") || "1");
    if (supplierId && !uuid.test(supplierId) || returnSupplierId && !uuid.test(returnSupplierId) || noteId && !uuid.test(noteId) || returnId && !uuid.test(returnId)) throw new Error("供应商、送货单或退货记录参数无效");
    if (noteSearch.length > 80 || returnSearch.length > 80 || !Number.isSafeInteger(returnPage) || returnPage < 1 || returnPage > 10000) throw new Error("搜索或分页参数无效");
    if (!['', 'PENDING', 'CREDITED', 'DISPUTED', 'CANCELLED', 'REVERSAL_REQUESTED', 'REVERSAL_APPROVED', 'REVERSED'].includes(returnStatus)) throw new Error("退货记录状态无效");
    if ((noteFrom && !date.test(noteFrom)) || (noteTo && !date.test(noteTo)) || (noteFrom && noteTo && noteFrom > noteTo)) throw new Error("送货日期范围无效");
    if ((returnFrom && !date.test(returnFrom)) || (returnTo && !date.test(returnTo)) || (returnFrom && returnTo && returnFrom > returnTo)) throw new Error("退货日期范围无效");
    const admin = createAdminClient();
    const canReviewReturns = hasPermission(account, "suppliers.returns.credit");
    const resolvedSupplierId = supplierId;
    let resolvedReturnSupplierId = returnSupplierId;
    if (returnId) {
      const targetReturn = await admin.from("supplier_returns").select("id,supplier_id").eq("id", returnId).maybeSingle();
      if (targetReturn.error) throw targetReturn.error;
      if (!targetReturn.data || returnSupplierId && returnSupplierId !== targetReturn.data.supplier_id) throw new Error("退货记录不存在或不属于当前筛选供应商");
      resolvedReturnSupplierId = targetReturn.data.supplier_id;
    }
    const suppliers = await admin.from("suppliers")
      .select("id,system_code,short_name,english_short_name,is_active").order("system_code").limit(1000);
    if (suppliers.error) throw suppliers.error;
    const returnResult = await loadReturnRecords(admin, { supplierId: resolvedReturnSupplierId, status: returnStatus,
      from: returnFrom, to: returnTo, search: returnSearch, returnId, page: returnPage,
      recordedBy: canReviewReturns ? undefined : account.id });
    if (!resolvedSupplierId) return NextResponse.json({ suppliers: suppliers.data || [], notes: [], returns: returnResult.rows,
      sources: [], has_more_returns: returnResult.hasMore, return_page: returnPage });
    // Resolve the user-entered D reference through recorded receipt sources;
    // stock_orders.order_number is the system-generated PI identifier.
    let piNoteIds: string[] = [];
    let searchLimited = false;
    if (/^D\d{6,}$/i.test(noteSearch) || /^PI[-A-Z0-9]{8,}$/i.test(noteSearch)) {
      const matchingOrders = await (noteSearch.toUpperCase().startsWith("PI")
        ? admin.from("stock_orders").select("id").eq("quote_number", noteSearch.toUpperCase()).limit(21)
        : admin.from("stock_orders").select("id").eq("warehouse_reference_number", noteSearch.toUpperCase()).limit(21));
      if (matchingOrders.error) throw matchingOrders.error;
      searchLimited = (matchingOrders.data || []).length > 20;
      const orderIds = (matchingOrders.data || []).slice(0, 20).map((row) => row.id);
      if (noteSearch.toUpperCase().startsWith("D")) {
        const salesOrders = await admin.from("sales_orders").select("id")
          .eq("warehouse_reference_number", noteSearch.toUpperCase()).limit(21);
        if (salesOrders.error) throw salesOrders.error;
        searchLimited ||= (salesOrders.data || []).length > 20;
        const salesIds = (salesOrders.data || []).slice(0, 20).map((row) => row.id);
        if (salesIds.length) {
          const linkedStock = await admin.from("stock_orders").select("id")
            .in("sales_order_id", salesIds).limit(21);
          if (linkedStock.error) throw linkedStock.error;
          searchLimited ||= (linkedStock.data || []).length > 20;
          orderIds.push(...(linkedStock.data || []).slice(0, 20).map((row) => row.id));
        }
      }
      const uniqueOrderIds = [...new Set(orderIds)];
      if (uniqueOrderIds.length) {
        const items = await admin.from("stock_order_items").select("id").in("stock_order_id", uniqueOrderIds).limit(1001);
        if (items.error) throw items.error;
        searchLimited ||= (items.data || []).length >= 1000;
        const itemIds = (items.data || []).slice(0, 1000).map((row) => row.id);
        const foundNoteIds = new Set<string>();
        for (let offset = 0; offset < itemIds.length; offset += 100) {
          const allocations = await admin.from("supplier_receipt_allocations").select("delivery_note_id")
            .in("stock_order_item_id", itemIds.slice(offset, offset + 100)).limit(1001);
          if (allocations.error) throw allocations.error;
          searchLimited ||= (allocations.data || []).length >= 1000;
          for (const row of (allocations.data || []).slice(0, 1000)) if (row.delivery_note_id) foundNoteIds.add(row.delivery_note_id);
        }
        piNoteIds = [...foundNoteIds].slice(0, 100);
        searchLimited ||= foundNoteIds.size > 100;
      }
    }
    let noteQuery = admin.from("supplier_delivery_notes").select("id,note_number,document_date,supplier_id")
        .eq("supplier_id", resolvedSupplierId).eq("number_pending", false).is("merged_into_id", null)
        .order("document_date", { ascending: false }).limit(100);
    if (noteFrom) noteQuery = noteQuery.gte("document_date", noteFrom);
    if (noteTo) noteQuery = noteQuery.lte("document_date", noteTo);
    if (noteSearch) {
      const safeSearch = noteSearch.replace(/[%_,().\\]/g, "");
      if (!safeSearch) throw new Error("请填写有效的送货单号或 PI 编号");
      noteQuery = piNoteIds.length
        ? noteQuery.or(`note_number.ilike.%${safeSearch}%,id.in.(${piNoteIds.join(",")})`)
        : noteQuery.ilike("note_number", `%${safeSearch}%`);
    }
    const notes = await noteQuery;
    if (notes.error) throw notes.error;
    // Show the D references beside every candidate note, not only after a
    // warehouse user selects it. Read the recorded allocation relationship;
    // never infer a PI from a similar delivery-note number.
    const noteOrderNumbers: Record<string, string[]> = {};
    const candidateNoteIds = (notes.data || []).map((row) => row.id);
    if (candidateNoteIds.length) {
      const allocationLinks: Array<{ delivery_note_id: string; stock_order_item_id: string }> = [];
      for (let page = 0; page < 20; page += 1) {
        const batch = await admin.from("supplier_receipt_allocations").select("delivery_note_id,stock_order_item_id")
          .in("delivery_note_id", candidateNoteIds).order("id")
          .range(page * 1000, page * 1000 + 999);
        if (batch.error) throw batch.error;
        allocationLinks.push(...(batch.data || []));
        if ((batch.data || []).length < 1000) break;
        if (page === 19) throw new Error("匹配送货单的关联产品过多，请缩小送货日期或输入更完整的单号");
      }
      const itemIds = [...new Set(allocationLinks.map((row) => row.stock_order_item_id).filter(Boolean))];
      const itemOrderIds = new Map<string, string>();
      for (let offset = 0; offset < itemIds.length; offset += 100) {
        const items = await admin.from("stock_order_items").select("id,stock_order_id").in("id", itemIds.slice(offset, offset + 100));
        if (items.error) throw items.error;
        for (const item of items.data || []) if (item.stock_order_id) itemOrderIds.set(item.id, item.stock_order_id);
      }
      const orderNumbers = await businessOrderNumbers(admin, [...new Set(itemOrderIds.values())]);
      for (const link of allocationLinks) {
        const orderId = itemOrderIds.get(link.stock_order_item_id);
        const number = orderId ? orderNumbers.get(orderId) : null;
        if (number) (noteOrderNumbers[link.delivery_note_id] ||= []).push(number);
      }
      for (const noteId of Object.keys(noteOrderNumbers)) noteOrderNumbers[noteId] = [...new Set(noteOrderNumbers[noteId])].sort();
    }
    let sources: unknown[] = [];
    let selectedNoteData: { id: string; note_number: string; document_date: string } | null = null;
    let relatedOrderNumbers: string[] = [];
    let relatedOrdersLimited = false;
    if (noteId) {
      const selectedNote = await admin.from("supplier_delivery_notes").select("id,note_number,document_date")
        .eq("id", noteId).eq("supplier_id", resolvedSupplierId).eq("number_pending", false)
        .is("merged_into_id", null).maybeSingle();
      if (selectedNote.error || !selectedNote.data) throw new Error("送货单不属于当前供应商");
      selectedNoteData = selectedNote.data;
      const relatedAllocations = await admin.from("supplier_receipt_allocations").select("stock_order_item_id")
        .eq("delivery_note_id", noteId).limit(1001);
      if (relatedAllocations.error) throw relatedAllocations.error;
      relatedOrdersLimited = (relatedAllocations.data || []).length >= 1000;
      const relatedItemIds = [...new Set((relatedAllocations.data || []).slice(0, 1000)
        .map((row) => row.stock_order_item_id).filter(Boolean))];
      const relatedOrderIds = new Set<string>();
      for (let offset = 0; offset < relatedItemIds.length; offset += 100) {
        const relatedItems = await admin.from("stock_order_items").select("stock_order_id")
          .in("id", relatedItemIds.slice(offset, offset + 100));
        if (relatedItems.error) throw relatedItems.error;
        for (const row of relatedItems.data || []) if (row.stock_order_id) relatedOrderIds.add(row.stock_order_id);
      }
      const orderIds = [...relatedOrderIds];
      relatedOrderNumbers = [...(await businessOrderNumbers(admin, orderIds)).values()];
      relatedOrderNumbers = [...new Set(relatedOrderNumbers)].sort();
    }
    if (noteId && hasPermission(account, "suppliers.returns.manage") && hasPermission(account, "stock.update")
      && hasPermission(account, "stock.procurement.edit")) {
      const result = await supabase.rpc("supplier_return_sources", {
        p_supplier_id: resolvedSupplierId, p_note_id: noteId,
      });
      if (result.error) throw result.error;
      const rows = Array.isArray(result.data) ? result.data as Array<Record<string, unknown>> : [];
      const sourceOrderIds = [...new Set(rows.map((row) => String(row.stock_order_id || "")).filter((id) => uuid.test(id)))];
      const sourceOrderNumbers = await businessOrderNumbers(admin, sourceOrderIds);
      sources = rows.map((row) => ({ ...row,
        order_reference_number: sourceOrderNumbers.get(String(row.stock_order_id || "")) || null }));
    }
    return NextResponse.json({ suppliers: suppliers.data || [], notes: notes.data || [], note_order_numbers: noteOrderNumbers,
      returns: returnResult.rows, sources, selected_note: selectedNoteData,
      related_order_numbers: relatedOrderNumbers, related_orders_limited: relatedOrdersLimited,
      has_more_notes: (notes.data || []).length === 100 || searchLimited,
      has_more_returns: returnResult.hasMore, return_page: returnPage });
  } catch (cause) {
    const message = sqlErrorMessage(cause, "退货记录加载失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, account } = await requirePermission("suppliers.returns.view");
    const body = await request.json() as Record<string, unknown>;
    const action = String(body.action || "");
    const canManage = hasPermission(account, "suppliers.returns.manage") && hasPermission(account, "stock.update")
      && hasPermission(account, "stock.procurement.edit");
    const canCredit = hasPermission(account, "suppliers.returns.credit");
    const returnId = String(body.return_id || "");
    const reason = String(body.reason || "").trim();
    const note = String(body.note || "").trim();
    let result: { data: unknown; error: unknown };
    if (action === "RECORD" || action === "REPLACE") {
      if (!canManage) throw new Error("FORBIDDEN");
      const requestId = String(body.request_id || "");
      const supplierId = String(body.supplier_id || "");
      const noteId = String(body.note_id || "");
      const returnedOn = String(body.returned_on || "");
      const lines = body.lines;
      if (![requestId, supplierId, noteId].every((id) => uuid.test(id))
        || !date.test(returnedOn) || reason.length < 4 || reason.length > 1000
        || !Array.isArray(lines) || lines.length < 1 || lines.length > 100
        || lines.some((line) => !line || typeof line !== "object"
          || !uuid.test(String((line as Record<string, unknown>).receipt_allocation_id || ""))
          || !Number.isSafeInteger(Number((line as Record<string, unknown>).quantity))
          || Number((line as Record<string, unknown>).quantity) <= 0)) {
        throw new Error("请核对供应商、送货单、日期、退货原因及每项退货数量");
      }
      if (action === "REPLACE" && !uuid.test(returnId)) throw new Error("请选择待更正的退货记录");
      const normalizedLines = lines.map((line) => ({
          receipt_allocation_id: String((line as Record<string, unknown>).receipt_allocation_id),
          quantity: Number((line as Record<string, unknown>).quantity),
        }));
      result = action === "REPLACE"
        ? await supabase.rpc("replace_pending_supplier_return", {
          p_old_return_id: returnId, p_request_id: requestId, p_note_id: noteId,
          p_returned_on: returnedOn, p_reason: reason, p_lines: normalizedLines,
        })
        : await supabase.rpc("record_supplier_return", {
          p_request_id: requestId, p_supplier_id: supplierId, p_note_id: noteId,
          p_returned_on: returnedOn, p_reason: reason, p_lines: normalizedLines,
        });
    } else {
      if (!uuid.test(returnId)) throw new Error("退货记录无效");
      if (action === "REVIEW") {
        if (!canCredit) throw new Error("FORBIDDEN");
        result = await supabase.rpc("review_supplier_return", {
          p_return_id: returnId, p_approve: body.approve === true, p_note: note,
        });
      } else if (action === "CANCEL") {
        if (!canManage) throw new Error("FORBIDDEN");
        result = await supabase.rpc("cancel_pending_supplier_return", {
          p_return_id: returnId, p_reason: reason,
        });
      } else if (action === "REQUEST_REVERSAL") {
        if (!canManage) throw new Error("FORBIDDEN");
        result = await supabase.rpc("request_supplier_return_reversal", {
          p_return_id: returnId, p_reason: reason,
        });
      } else if (action === "APPROVE_REVERSAL") {
        if (!canCredit) throw new Error("FORBIDDEN");
        result = await supabase.rpc("approve_supplier_return_reversal", {
          p_return_id: returnId, p_approve: body.approve === true, p_note: note,
        });
      } else if (action === "FINALIZE_REVERSAL") {
        if (!canManage) throw new Error("FORBIDDEN");
        result = await supabase.rpc("finalize_supplier_return_reversal", {
          p_return_id: returnId,
        });
      } else throw new Error("退货操作无效");
    }
    if (result.error) throw result.error;
    return NextResponse.json({ data: result.data });
  } catch (cause) {
    const message = sqlErrorMessage(cause, "退货操作失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}
