import { NextRequest, NextResponse } from "next/server";
import { authErrorStatus, hasPermission, requirePermission } from "@/lib/auth/current-user";
import { assertSupplierRoleAllowed } from "@/lib/auth/supplier-role-boundary";
import { sqlErrorMessage } from "@/lib/sales-flow";
import { createAdminClient } from "@/lib/supabase/admin";

const uuid = /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i;
const date = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: NextRequest) {
  try {
    const { supabase, account } = await requirePermission("suppliers.returns.view");
    assertSupplierRoleAllowed(account.role);
    const supplierId = request.nextUrl.searchParams.get("supplier_id") || "";
    const noteId = request.nextUrl.searchParams.get("note_id") || "";
    const noteSearch = (request.nextUrl.searchParams.get("note_search") || "").trim();
    const returnPage = Number(request.nextUrl.searchParams.get("return_page") || "1");
    if (supplierId && !uuid.test(supplierId) || noteId && !uuid.test(noteId)) throw new Error("供应商或送货单参数无效");
    if (noteSearch.length > 80 || !Number.isSafeInteger(returnPage) || returnPage < 1 || returnPage > 10000) throw new Error("搜索或分页参数无效");
    const admin = createAdminClient();
    const suppliers = await admin.from("suppliers")
      .select("id,system_code,is_active").order("system_code").limit(1000);
    if (suppliers.error) throw suppliers.error;
    if (!supplierId) return NextResponse.json({ suppliers: suppliers.data || [], notes: [], returns: [], sources: [] });
    let noteQuery = admin.from("supplier_delivery_notes").select("id,note_number,document_date,supplier_id")
        .eq("supplier_id", supplierId).eq("number_pending", false).is("merged_into_id", null)
        .order("document_date", { ascending: false }).limit(100);
    if (noteSearch) noteQuery = noteQuery.ilike("note_number", `%${noteSearch.replace(/[%_,]/g, "")}%`);
    const [notes, returns] = await Promise.all([
      noteQuery,
      admin.from("supplier_returns").select("id,delivery_note_id,returned_on,reason,status,recorded_at,review_note,reversal_reason,supplier_delivery_notes(note_number),supplier_return_lines(id,stock_order_item_id,quantity,purchase_unit_price_cny,amount_cny,receipt_allocation_id,supplier_receipt_allocations!supplier_return_lines_receipt_allocation_id_fkey(product_snapshot))")
        .eq("supplier_id", supplierId).order("recorded_at", { ascending: false })
        .range((returnPage - 1) * 50, returnPage * 50 - 1),
    ]);
    if (notes.error || returns.error) throw notes.error || returns.error;
    let sources: unknown[] = [];
    if (noteId && (account.role === "WAREHOUSE" || account.role === "ADMIN")
      && hasPermission(account, "suppliers.returns.manage") && hasPermission(account, "stock.update")
      && hasPermission(account, "stock.procurement.edit")) {
      const selectedNote = await admin.from("supplier_delivery_notes").select("id")
        .eq("id", noteId).eq("supplier_id", supplierId).eq("number_pending", false)
        .is("merged_into_id", null).maybeSingle();
      if (selectedNote.error || !selectedNote.data) throw new Error("送货单不属于当前供应商");
      const result = await supabase.rpc("supplier_return_sources", {
        p_supplier_id: supplierId, p_note_id: noteId,
      });
      if (result.error) throw result.error;
      sources = Array.isArray(result.data) ? result.data : [];
    }
    return NextResponse.json({ suppliers: suppliers.data || [], notes: notes.data || [],
      returns: returns.data || [], sources,
      has_more_notes: (notes.data || []).length === 100,
      has_more_returns: (returns.data || []).length === 50, return_page: returnPage });
  } catch (cause) {
    const message = sqlErrorMessage(cause, "退货记录加载失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, account } = await requirePermission("suppliers.returns.view");
    assertSupplierRoleAllowed(account.role);
    const body = await request.json() as Record<string, unknown>;
    const action = String(body.action || "");
    const canManage = (account.role === "WAREHOUSE" || account.role === "ADMIN")
      && hasPermission(account, "suppliers.returns.manage") && hasPermission(account, "stock.update")
      && hasPermission(account, "stock.procurement.edit");
    const canCredit = (account.role === "FINANCE" || account.role === "ADMIN")
      && hasPermission(account, "suppliers.returns.credit");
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
