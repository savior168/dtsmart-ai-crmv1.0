import { NextResponse } from "next/server";
import { authErrorStatus, hasPermission, requirePermission } from "@/lib/auth/current-user";
import { sqlErrorMessage } from "@/lib/sales-flow";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadOrderCustomerNames } from "@/lib/order-customer-name";
import { loadPiPaymentStatusesForIds } from "@/lib/finance/pi-payment-status-query";
import { warehousePiAmendment, type PiAmendmentRecord } from "@/lib/orders/pi-amendment-view";
import { latestAppliedPiAmendmentHighlights } from "@/lib/orders/pi-amendment-highlights";
import { resolvePiRequirementAttachments } from "@/lib/orders/pi-requirement-attachment-view";
import { calculateActiveReceiptQuantity } from "@/lib/stock-receipt-source-summary";

export async function GET(_: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, account } = await requirePermission("stock.view");
    const { id } = await context.params;
    const canViewProcurement = !["SALES", "ORDER_CLERK"].includes(account.role) && hasPermission(account, "stock.procurement.edit");
    const canViewDocuments = !["SALES", "ORDER_CLERK"].includes(account.role) && hasPermission(account, "supplier.documents.view");
    const canManageDocuments = canViewDocuments && hasPermission(account, "supplier.documents.manage")
      && hasPermission(account, "stock.update") && canViewProcurement;
    const [{ data: order, error }, { data: items, error: itemError }, { data: events, count: eventCount, error: eventError }] = await Promise.all([
      supabase.from("stock_orders").select("id,quote_id,sales_order_id,quote_number,order_number,warehouse_reference_number,stock_number,sales_user_id,customer_short_name,destination_country,delivery_recipient,delivery_address,status,stocking_requirements,expected_ready_at,ready_at,created_at,updated_at,archived_at,sales:users!stock_orders_sales_user_id_fkey(name,email)").eq("id", id).maybeSingle(),
      supabase.from("stock_order_items").select("id,line_number,product_type_snapshot,product_specifications_snapshot,product_color_snapshot,item_name,brand,model,quality,description,description_zh,estimated_unit_cost_cny,warehouse_actual_unit_cost_cny,warehouse_actual_cost_updated_at,quantity,received_quantity,prepared_quantity,shipped_quantity,preparation_requirement,internal_note,preparation_status,pi_amendment_cancelled_at").eq("stock_order_id", id).order("line_number"),
      supabase.from("stock_order_events").select("id,from_status,to_status,created_by,created_at", { count: "exact" }).eq("stock_order_id", id).order("created_at", { ascending: false }).order("id", { ascending: false }).range(0, 9),
    ]);
    if (error) throw error;
    if (!order) {
      // A recalled direct PI is deliberately hidden from warehouse RLS. A
      // warehouse user who keeps its old detail tab open still needs a clear
      // handoff message, without regaining access to the withdrawn line data.
      if (account.role === "WAREHOUSE") {
        const withdrawn = await createAdminClient().from("stock_orders")
          .select("id,sales_order_id,warehouse_reference_number,status")
          .eq("id", id).eq("status", "DRAFT").not("warehouse_reference_number", "is", null).maybeSingle();
        if (withdrawn.error) throw withdrawn.error;
        const linked = withdrawn.data ? await createAdminClient().from("sales_orders")
          .select("confirmation_method,status").eq("id", withdrawn.data.sales_order_id).maybeSingle() : null;
        if (linked?.error) throw linked.error;
        const salesOrder = linked?.data;
        if (salesOrder?.confirmation_method === "DIRECT_PI" && salesOrder.status === "DRAFT") {
          return NextResponse.json({ withdrawn: true, order_number: withdrawn.data?.warehouse_reference_number,
            message: "此PI订单已由销售员撤回，原备货单不再是仓库待办；请等待销售员重新提交。" }, { status: 410 });
        }
      }
      return NextResponse.json({ error: "备货单不存在或您无权查看" }, { status: 404 });
    }
    if (itemError) throw itemError;
    if (eventError) throw eventError;
    const amendmentResult = await createAdminClient().from("pi_amendment_requests")
      .select("id,status,base_revision,applied_revision,reason,decision_note,created_at,decided_at,before_items,proposed_items,requirement_image_count,requirement_images_ready")
      .eq("stock_order_id", id).order("created_at", { ascending: false }).limit(20);
    if (amendmentResult.error) throw amendmentResult.error;
    const pendingAmendmentIds = (amendmentResult.data || []).filter((row) => row.status === "PENDING").map((row) => row.id);
    const pendingAmendmentImages = pendingAmendmentIds.length ? await createAdminClient().from("attachments")
      .select("id,pi_amendment_request_id,pi_amendment_item_id,filename")
      .in("pi_amendment_request_id", pendingAmendmentIds).eq("kind", "PI_AMENDMENT_REQUIREMENT") : null;
    if (pendingAmendmentImages?.error) throw pendingAmendmentImages.error;
    const requirementAttachments = await createAdminClient().from("attachments")
      .select("id,filename,mime_type,size_bytes,created_at,pi_line_number_snapshot,pi_product_label_snapshot,sales_order_item_id")
      .eq("sales_order_id", order.sales_order_id)
      .in("kind", ["PI_ORDER_REQUIREMENT", "PI_LINE_REQUIREMENT"]).order("created_at");
    if (requirementAttachments.error) throw requirementAttachments.error;
    const activePiItems = await createAdminClient().from("sales_order_items")
      .select("id,line_number,item_name,brand,model,quality")
      .eq("sales_order_id", order.sales_order_id);
    if (activePiItems.error) throw activePiItems.error;
    const amendments = (amendmentResult.data || []).map((item) => warehousePiAmendment({ ...item,
      requirement_images: (pendingAmendmentImages?.data || []).filter((image) => image.pi_amendment_request_id === item.id) } as PiAmendmentRecord));
    const latestHighlights = latestAppliedPiAmendmentHighlights((amendmentResult.data || []) as PiAmendmentRecord[]);
    const amendmentHighlights = (activePiItems.data || []).flatMap((item) => {
      const kind = latestHighlights.get(item.id);
      return kind && kind !== "REMOVED" ? [{ line_number: item.line_number, kind }] : [];
    });
    const hideSupplierCode = !canViewProcurement && !canViewDocuments;
    const redactWarehouseNote = account.role === "SALES" || account.role === "ORDER_CLERK";
    let visibleItems = (items || []).filter((item) => !item.pi_amendment_cancelled_at)
      .map((item) => redactWarehouseNote ? { ...item, internal_note: null } : item);
    const canEditActualCost = ["WAREHOUSE", "ADMIN"].includes(account.role)
      && hasPermission(account, "stock.actual_cost.edit") && !["DRAFT", "CANCELLED"].includes(order.status);
    visibleItems = visibleItems.map((item) => ({ ...item, can_edit_actual_cost: canEditActualCost }));
    if (!hideSupplierCode) {
      const codes = await createAdminClient().from("stock_order_items")
        .select("id,warehouse_supplier_code").eq("stock_order_id", id);
      if (codes.error) throw codes.error;
      const codeById = new Map((codes.data || []).map((item) => [item.id, item.warehouse_supplier_code]));
      visibleItems = visibleItems.map((item) => ({ ...item, warehouse_supplier_code: codeById.get(item.id) || null }));
    }
    if (canViewProcurement) {
      // Sensitive purchase fields are read with the server-only client, after
      // the caller's RLS-scoped stock-order lookup has established access.
      const procurement = await createAdminClient().from("stock_order_items")
        .select("id,procurement_cost,procurement_cost_confirmed,warehouse_note")
        .eq("stock_order_id", id);
      if (procurement.error) throw procurement.error;
      const procurementById = new Map((procurement.data || []).map((item) => [item.id, item]));
      visibleItems = visibleItems.map((item) => ({ ...item, ...procurementById.get(item.id) }));
    }
    // The RLS-scoped stock row establishes access; resolve only its linked PI snapshot.
    const piDelivery = await createAdminClient().from("sales_orders")
      .select("customer_name_snapshot,shipping_mark,forwarder_address,forwarder_recipient,forwarder_phone,prepared_by,confirmation_note,created_at").eq("id", order.sales_order_id).maybeSingle();
    if (piDelivery.error) throw piDelivery.error;
    Object.assign(order, { shipping_mark: piDelivery.data?.shipping_mark || null });
    const paymentStatuses = await loadPiPaymentStatusesForIds([order.sales_order_id]);
    Object.assign(order, { payment_status: paymentStatuses.get(order.sales_order_id) || null });
    const customerNames = await loadOrderCustomerNames([order.sales_order_id]);
    // The visible stock order establishes access before resolving its sales owner.
    // Warehouse RLS intentionally does not expose arbitrary users.
    const salesOwner = order.sales_user_id && !order.sales
      ? await createAdminClient().from("users").select("name,email").eq("id", order.sales_user_id).maybeSingle()
      : null;
    if (salesOwner?.error) throw salesOwner.error;
    const piPreparer = piDelivery.data?.prepared_by ? await createAdminClient().from("users")
      .select("name,email").eq("id", piDelivery.data.prepared_by).maybeSingle() : null;
    if (piPreparer?.error) throw piPreparer.error;
    // The event rows are permission-scoped above. Ordinary warehouse users cannot
    // SELECT other users through users RLS, so resolve only those actor IDs here.
    const actorIds = [...new Set((events || []).map((event) => event.created_by).filter(Boolean))];
    const actorResult = actorIds.length
      ? await createAdminClient().from("users").select("id,name,email").in("id", actorIds)
      : { data: [], error: null };
    if (actorResult.error) throw actorResult.error;
    const actors = new Map((actorResult.data || []).map((actor) => [actor.id, actor]));
    const privateNotes = !["SALES", "ORDER_CLERK"].includes(account.role) && events?.length
      ? await createAdminClient().from("stock_order_events").select("id,note").eq("stock_order_id", id).in("id", (events || []).map((event) => event.id))
      : { data: [], error: null };
    if (privateNotes.error) throw privateNotes.error;
    const noteByEventId = new Map((privateNotes.data || []).map((event) => [event.id, event.note]));
    const scopedEvents = (events || []).map((event) => ({ ...event,
      note: noteByEventId.get(event.id) || null,
      creator: actors.get(event.created_by) || null }));
    let expenses = null;
    let expenseEntries: Array<{ id: string; expense_type: string; amount_cny: number; supplier_id: string | null; delivery_note_id: string | null; expense_item: string | null; description: string | null; created_at: string }> = [];
    let expenseEntryCorrections: Array<{ id: string; entry_id: string; previous_cny: number; revised_cny: number; supplier_id: string | null; delivery_note_id: string | null; expense_item: string | null; description: string | null; reason: string; created_at: string }> = [];
    let expenseCorrections: Array<{ id: string; shipment_id: string; expense_type: string; previous_cny: number; revised_cny: number; supplier_id: string | null; delivery_note_id: string | null; expense_item: string | null; description: string | null; reason: string; created_at: string }> = [];
    let shipments = null;
    let receipts: Array<{ id: string; stock_order_item_id: string; quantity: number; purchase_unit_price_cny: number; warehouse_actual_unit_cost_cny: number | null; note_number: string; number_pending: boolean; document_date: string; supplier_code: string; correction_of: string | null; remaining_quantity: number }> = [];
    let sourceChangeRequests: Array<{ id: string; status: string; quantity: number; destination_supplier_code: string; destination_note_number: string; reason: string; requested_at: string; stock_order_item_id: string | null }> = [];
    let deliveryNotes: Array<{ id: string; supplier_code: string; note_number: string; number_pending: boolean; updated_at: string; document_date: string; attachments: Array<{ id: string; filename: string; mime_type: string | null; size_bytes: number | null; created_at: string }> }> = [];
    let shipmentFeatureReady = false;
    if (!hideSupplierCode && hasPermission(account, "stock.update")) {
      const [expenseResult, shipmentResult, entriesResult, correctionsResult, entryCorrectionsResult] = await Promise.all([
        supabase.from("stock_order_expenses")
          .select("packaging_cost_cny,procurement_expenses_cny,shipping_expenses_cny,updated_at")
          .eq("stock_order_id", id).maybeSingle(),
        supabase.from("stock_order_shipments")
          .select("id,item_ids,shipment_lines,packaging_cost_cny,procurement_expenses_cny,shipping_expenses_cny,handoff_note,created_by,created_at")
          .eq("stock_order_id", id).order("created_at", { ascending: false }),
        supabase.rpc("stock_order_expense_entries_for_detail", { p_stock_order_id: id }),
        supabase.rpc("stock_order_shipment_expense_corrections_for_detail", { p_stock_order_id: id }),
        supabase.rpc("stock_order_expense_entry_corrections_for_detail", { p_stock_order_id: id }),
      ]);
      if (expenseResult.error) throw expenseResult.error;
      if (shipmentResult.error && !["42P01", "PGRST205"].includes(shipmentResult.error.code || "")) throw shipmentResult.error;
      expenses = expenseResult.data;
      shipments = shipmentResult.data || [];
      if (entriesResult.error && !["42883", "PGRST202"].includes(entriesResult.error.code || "")) throw entriesResult.error;
      expenseEntries = (entriesResult.data || []) as typeof expenseEntries;
      if (correctionsResult.error && !["42883", "PGRST202"].includes(correctionsResult.error.code || "")) throw correctionsResult.error;
      expenseCorrections = (correctionsResult.data || []) as typeof expenseCorrections;
      if (entryCorrectionsResult.error && !["42883", "PGRST202"].includes(entryCorrectionsResult.error.code || "")) throw entryCorrectionsResult.error;
      expenseEntryCorrections = (entryCorrectionsResult.data || []) as typeof expenseEntryCorrections;
      shipmentFeatureReady = !shipmentResult.error;
    }
    if ((canViewProcurement || canViewDocuments) && visibleItems.length) {
      const admin = createAdminClient();
      const allocations = await admin.from("supplier_receipt_allocations")
        .select("id,stock_order_item_id,delivery_note_id,quantity,purchase_unit_price_cny,warehouse_actual_unit_cost_cny,correction_of,return_reversal_of")
        .in("stock_order_item_id", visibleItems.map((item) => item.id))
        .order("recorded_at", { ascending: false });
      if (allocations.error && !["42P01", "PGRST205"].includes(allocations.error.code || "")) throw allocations.error;
      const noteIds = [...new Set((allocations.data || []).map((row) => row.delivery_note_id))];
      const notes = noteIds.length ? await admin.from("supplier_delivery_notes")
        .select("id,supplier_id,note_number,number_pending,updated_at,document_date").in("id", noteIds) : { data: [], error: null };
      if (notes.error) throw notes.error;
      const supplierIds = [...new Set((notes.data || []).map((row) => row.supplier_id))];
      const suppliers = supplierIds.length ? await admin.from("suppliers")
        .select("id,system_code").in("id", supplierIds) : { data: [], error: null };
      if (suppliers.error) throw suppliers.error;
      const noteAttachments = noteIds.length ? await admin.from("attachments")
        .select("id,supplier_delivery_note_id,filename,mime_type,size_bytes,created_at,supplier_photo_superseded_at")
        .in("supplier_delivery_note_id", noteIds).order("created_at") : { data: [] as Array<{ id: string; supplier_delivery_note_id: string | null; filename: string; mime_type: string; size_bytes: number; created_at: string; supplier_photo_superseded_at: string | null }>, error: null };
      if (noteAttachments.error) throw noteAttachments.error;
      const originalAllocationIds = (allocations.data || []).filter((row) => !row.correction_of && !row.return_reversal_of).map((row) => row.id);
      const pendingReturns = originalAllocationIds.length ? await admin.from("supplier_returns")
        .select("id").in("delivery_note_id", noteIds).in("status", ["PENDING", "DISPUTED"]) : { data: [], error: null };
      if (pendingReturns.error) throw pendingReturns.error;
      const pendingReturnIds = (pendingReturns.data || []).map((row) => row.id);
      const pendingReturnLines = pendingReturnIds.length ? await admin.from("supplier_return_lines")
        .select("receipt_allocation_id,quantity").in("supplier_return_id", pendingReturnIds)
        .in("receipt_allocation_id", originalAllocationIds) : { data: [], error: null };
      if (pendingReturnLines.error) throw pendingReturnLines.error;
      const pendingReturnQuantityByAllocation = new Map<string, number>();
      for (const line of pendingReturnLines.data || []) {
        pendingReturnQuantityByAllocation.set(line.receipt_allocation_id,
          (pendingReturnQuantityByAllocation.get(line.receipt_allocation_id) || 0) + line.quantity);
      }
      const notesById = new Map((notes.data || []).map((row) => [row.id, row]));
      const codesById = new Map((suppliers.data || []).map((row) => [row.id, row.system_code]));
      const attachmentsByNoteId = new Map<string, NonNullable<typeof noteAttachments.data>>();
      for (const row of noteAttachments.data || []) {
        const list = attachmentsByNoteId.get(row.supplier_delivery_note_id!) || [];
        list.push(row);
        attachmentsByNoteId.set(row.supplier_delivery_note_id!, list);
      }
      const reversedById = new Map<string, number>();
      const correctionSourceById = new Map((allocations.data || []).filter((row) => row.correction_of)
        .map((row) => [row.id, row.correction_of]));
      for (const row of allocations.data || []) if (row.correction_of) {
        reversedById.set(row.correction_of, (reversedById.get(row.correction_of) || 0) - row.quantity);
      }
      for (const row of allocations.data || []) if (row.return_reversal_of) {
        const originalId = correctionSourceById.get(row.return_reversal_of);
        if (originalId) reversedById.set(originalId, (reversedById.get(originalId) || 0) - row.quantity);
      }
      receipts = canViewProcurement ? (allocations.data || []).filter((row) => !row.return_reversal_of).map((row) => {
        const note = notesById.get(row.delivery_note_id);
        return { id: row.id, stock_order_item_id: row.stock_order_item_id,
          quantity: row.quantity, purchase_unit_price_cny: row.purchase_unit_price_cny,
          warehouse_actual_unit_cost_cny: row.warehouse_actual_unit_cost_cny,
          correction_of: row.correction_of,
          remaining_quantity: row.correction_of ? 0 : calculateActiveReceiptQuantity(
            row.quantity,
            reversedById.get(row.id) || 0,
            pendingReturnQuantityByAllocation.get(row.id) || 0,
          ),
          note_number: !canViewDocuments ? "无权查看" : note?.number_pending ? "待补送货单号" : note?.note_number || "", number_pending: canViewDocuments && Boolean(note?.number_pending), document_date: note?.document_date || "",
          supplier_code: note ? codesById.get(note.supplier_id) || "" : "" };
      }) : [];
      deliveryNotes = canViewDocuments ? (notes.data || []).map((note) => ({ id: note.id, supplier_id: note.supplier_id,
        supplier_code: codesById.get(note.supplier_id) || "", note_number: note.number_pending ? "待补送货单号" : note.note_number,
        number_pending: note.number_pending, updated_at: note.updated_at,
        document_date: note.document_date,
        attachments: (attachmentsByNoteId.get(note.id) || []).filter((file) => !file.supplier_photo_superseded_at),
        superseded_attachments: (attachmentsByNoteId.get(note.id) || []).filter((file) => Boolean(file.supplier_photo_superseded_at)) })) : [];
    }
    if (!hideSupplierCode && hasPermission(account, "stock.update") && canViewProcurement) {
      const changes = await createAdminClient().from("supplier_receipt_source_change_requests")
        .select("id,status,quantity,original_allocation_id,destination_supplier_id,destination_note_number,destination_purchase_unit_price_cny,destination_latest_cost_cny,reason,requested_at")
        .eq("stock_order_id", id).order("requested_at", { ascending: false }).limit(30);
      if (changes.error) throw changes.error;
      const changeSupplierIds = [...new Set((changes.data || []).map((change) => change.destination_supplier_id))];
      const changeSuppliers = changeSupplierIds.length
        ? await createAdminClient().from("suppliers").select("id,system_code").in("id", changeSupplierIds)
        : { data: [], error: null };
      if (changeSuppliers.error) throw changeSuppliers.error;
      const changeSupplierCodes = new Map((changeSuppliers.data || []).map((supplier) => [supplier.id, supplier.system_code]));
      const itemByAllocationId = new Map(receipts.map((receipt) => [receipt.id, receipt.stock_order_item_id]));
      sourceChangeRequests = (changes.data || []).map((change) => ({
        id: change.id,
        status: change.status,
        quantity: change.quantity,
        destination_supplier_code: changeSupplierCodes.get(change.destination_supplier_id) || "供应商已停用",
        destination_note_number: change.destination_note_number,
        destination_purchase_unit_price_cny: change.destination_purchase_unit_price_cny,
        destination_latest_cost_cny: change.destination_latest_cost_cny,
        reason: change.reason,
        requested_at: change.requested_at,
        stock_order_item_id: itemByAllocationId.get(change.original_allocation_id) || null,
      }));
    }
    const warehouseEditor = !hideSupplierCode && (hasPermission(account, "stock.update")
      || hasPermission(account, "stock.prepare") || hasPermission(account, "stock.submit"));
    const recalledPi = order.status === "DRAFT" && Boolean(order.warehouse_reference_number);
    const transitions:Record<string,string[]>={WAITING:["PREPARING","SHORTAGE","CANCELLED"],PREPARING:["RECEIVED","SHORTAGE","CANCELLED"],RECEIVED:["SORTING","SHORTAGE","CANCELLED"],SORTING:["READY_TO_SHIP","SHORTAGE","CANCELLED"],READY_TO_SHIP:["SHIPPED","CANCELLED"],SHORTAGE:["PREPARING","CANCELLED"],DRAFT:[],SHIPPED:[],READY:[],CANCELLED:[]};
    const privateOrderNote = !hideSupplierCode ? await createAdminClient().from("stock_orders")
      .select("status_note").eq("id", id).single() : null;
    if (privateOrderNote?.error) throw privateOrderNote.error;
    return NextResponse.json({ order: { ...order, status_note: privateOrderNote?.data?.status_note || null, order_change_note: piDelivery.data?.confirmation_note || null, customer_name_snapshot: piDelivery.data?.customer_name_snapshot || null, forwarder_address: piDelivery.data?.forwarder_address || null, forwarder_recipient: piDelivery.data?.forwarder_recipient || null, forwarder_phone: piDelivery.data?.forwarder_phone || null, pi_created_at: piDelivery.data?.created_at || null, pi_preparer: piPreparer?.data || null, customer_name: customerNames.get(order.sales_order_id) || null, sales: order.sales || salesOwner?.data || null }, items: visibleItems, cancelled_items: (items || []).filter((item) => Boolean(item.pi_amendment_cancelled_at)).map((item) => redactWarehouseNote ? { ...item, internal_note: null } : item), amendment_highlights: amendmentHighlights, requirement_attachments: resolvePiRequirementAttachments(requirementAttachments.data || [], activePiItems.data || []), receipts, source_change_requests: sourceChangeRequests, delivery_notes: deliveryNotes, amendments, events: scopedEvents, event_count: eventCount || 0, ...(warehouseEditor ? { expenses, expense_entries: expenseEntries, expense_entry_corrections: expenseEntryCorrections, expense_corrections: expenseCorrections, shipments, shipment_feature_ready: shipmentFeatureReady } : {}), can_export: hasPermission(account, "stock.export") && !["DRAFT", "CANCELLED"].includes(order.status), can_preview: hasPermission(account, "stock.preview"), can_view_pi: account.role !== "WAREHOUSE" && hasPermission(account,"orders.view"), recalled_pi: recalledPi, can_prepare: warehouseEditor && hasPermission(account,"stock.prepare") && order.status==="DRAFT" && !recalledPi, can_submit: warehouseEditor && hasPermission(account, "stock.submit") && order.status==="DRAFT" && !recalledPi, can_update: warehouseEditor && hasPermission(account, "stock.update") && order.status!=="DRAFT", can_edit_receiving: warehouseEditor && hasPermission(account,"stock.update") && ["WAITING","PREPARING","RECEIVED","SORTING","SHORTAGE"].includes(order.status), can_view_procurement: canViewProcurement, can_view_documents: canViewDocuments, can_view_supplier_code: !hideSupplierCode, can_record_expense: ["WAREHOUSE", "ADMIN"].includes(account.role) && warehouseEditor && hasPermission(account, "stock.update") && !order.archived_at && !["DRAFT", "CANCELLED"].includes(order.status), can_edit_procurement: canViewProcurement && !order.archived_at && !["DRAFT", "CANCELLED"].includes(order.status), can_upload_delivery_note_files: canManageDocuments, can_manage_suppliers: hasPermission(account, "suppliers.manage"), allowed_statuses:transitions[order.status]||[] });
  } catch (error) {
    const message = sqlErrorMessage(error, "备货单详情加载失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}
