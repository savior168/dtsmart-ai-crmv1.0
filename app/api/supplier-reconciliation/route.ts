import { NextRequest, NextResponse } from "next/server";
import { authErrorStatus, hasPermission, requirePermission } from "@/lib/auth/current-user";
import { sqlErrorMessage } from "@/lib/sales-flow";
import { createAdminClient } from "@/lib/supabase/admin";
import { assertSupplierRoleAllowed } from "@/lib/auth/supplier-role-boundary";
import { checkStatusRequiresDocuments, isSupplierNoteCheckStatus } from "@/lib/suppliers/note-check-status";

export async function GET(request: NextRequest) {
  try {
    const { supabase, account } = await requirePermission("supplier.reconciliation.view");
    assertSupplierRoleAllowed(account.role);
    const canViewDocuments = hasPermission(account, "supplier.documents.view");
    const params = request.nextUrl.searchParams;
    const from = params.get("from") || "";
    const to = params.get("to") || "";
    const supplierId = params.get("supplier_id") || null;
    const search = (params.get("search") || "").trim();
    const checkStatus = params.get("check_status") || "";
    const amountFocus = params.get("amount_focus") || "";
    const sort = params.get("sort") || "document_date";
    const direction = params.get("direction") || "desc";
    const page = Number(params.get("page") || 1);
    const pageSize = Number(params.get("page_size") || 50);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)
      || from > to || !Number.isSafeInteger(page) || page < 1 || page > 100000
      || ![10, 20, 50, 100].includes(pageSize)
      || supplierId && !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/.test(supplierId)
      || search.length > 80
      || checkStatus && !isSupplierNoteCheckStatus(checkStatus)
      || amountFocus && !["PAID", "UNPAID"].includes(amountFocus)
      || !["document_date", "supplier_code", "note_number", "quantity", "due", "paid", "unpaid"].includes(sort)
      || !["asc", "desc"].includes(direction)
      || params.has("format")) {
      throw new Error("请选择有效日期范围、供应商和搜索词");
    }
    if (checkStatus && isSupplierNoteCheckStatus(checkStatus) && checkStatusRequiresDocuments(checkStatus) && !canViewDocuments) {
      throw new Error("无纸单查看权限，不能按此核对状态筛选");
    }
    const { data, error } = await supabase.rpc(search ? "supplier_reconciliation_report_search_checked_sorted" : "supplier_reconciliation_report_checked_sorted", {
      p_date_from: from, p_date_to: to, p_supplier_id: supplierId,
      p_limit: pageSize, p_offset: (page - 1) * pageSize,
      p_check_status: checkStatus || null,
      p_amount_focus: amountFocus || null,
      p_sort: sort, p_direction: direction,
      ...(search ? { p_search: search } : {}),
    });
    if (error) throw error;
    const notes = Array.isArray(data?.notes) ? data.notes as Array<{ id: string }> : [];
    const verificationResult = notes.length ? await supabase.rpc("supplier_note_paper_statuses", {
      p_note_ids: notes.map((note) => note.id),
    }) : { data: [], error: null };
    if (verificationResult.error) throw verificationResult.error;
    const verificationStatuses = (Array.isArray(verificationResult.data) ? verificationResult.data : []) as Array<{
      note_id: string; verified: boolean; previously_verified: boolean; confirmed_at: string | null;
    }>;
    const verificationByNote = new Map(verificationStatuses.map((item) => [item.note_id, item]));
    const admin = createAdminClient();
    const pendingResult = notes.length ? await admin.from("supplier_delivery_notes")
      .select("id,number_pending,updated_at,merged_into_id,voided_at,voided_by,void_reason").in("id", notes.map((note) => note.id)) : { data: [], error: null };
    if (pendingResult.error) throw pendingResult.error;
    const pendingById = new Map((pendingResult.data || []).map((row) => [row.id, row]));
    const returnResult = notes.length ? await admin.from("supplier_returns")
      .select("delivery_note_id,status,supplier_return_lines(quantity,amount_cny)")
      .in("delivery_note_id", notes.map((note) => note.id))
      .in("status", ["PENDING", "DISPUTED", "CREDITED", "REVERSAL_REQUESTED", "REVERSAL_APPROVED"])
      : { data: [], error: null };
    if (returnResult.error) throw returnResult.error;
    const returnsByNote = new Map<string, { pending_cny: number; credit_cny: number; credit_quantity: number }>();
    for (const entry of returnResult.data || []) {
      const current = returnsByNote.get(entry.delivery_note_id) || { pending_cny: 0, credit_cny: 0, credit_quantity: 0 };
      const amount = (entry.supplier_return_lines || []).reduce((sum, line) => sum + Number(line.amount_cny), 0);
      const quantity = (entry.supplier_return_lines || []).reduce((sum, line) => sum + Number(line.quantity), 0);
      if (["PENDING", "DISPUTED"].includes(entry.status)) current.pending_cny += amount;
      else { current.credit_cny += amount; current.credit_quantity += quantity; }
      returnsByNote.set(entry.delivery_note_id, current);
    }
    const attachmentResult = canViewDocuments && notes.length ? await admin.from("attachments")
      .select("id,supplier_delivery_note_id,filename,mime_type,size_bytes,created_at")
      .in("supplier_delivery_note_id", notes.map((note) => note.id)).is("supplier_photo_superseded_at", null).order("created_at") : { data: [] as Array<{ id: string; supplier_delivery_note_id: string | null; filename: string; mime_type: string; size_bytes: number; created_at: string }>, error: null };
    if (attachmentResult.error) throw attachmentResult.error;
    const paymentFlags = notes.length ? await admin.from("supplier_payments")
      .select("id,documents_pending_at_payment").in("delivery_note_id", notes.map((note) => note.id))
      : { data: [], error: null };
    if (paymentFlags.error) throw paymentFlags.error;
    const pendingAtPayment = new Map((paymentFlags.data || []).map((payment) => [payment.id, payment.documents_pending_at_payment]));
    const accountAllocations = notes.length && ["FINANCE", "ADMIN"].includes(account.role) ? await admin.from("supplier_account_payment_allocations")
      .select("id,delivery_note_id,account_payment_id,amount_cny")
      .in("delivery_note_id", notes.map((note) => note.id)).is("reversed_at", null)
      : { data: [], error: null };
    if (accountAllocations.error) throw accountAllocations.error;
    const accountPaymentIds = [...new Set((accountAllocations.data || []).map((allocation) => allocation.account_payment_id))];
    const accountPayments = accountPaymentIds.length ? await admin.from("supplier_account_payments")
      .select("id,paid_on,payment_method,payment_reference").in("id", accountPaymentIds)
      : { data: [], error: null };
    if (accountPayments.error) throw accountPayments.error;
    const accountPaymentById = new Map((accountPayments.data || []).map((payment) => [payment.id, payment]));
    const accountPaymentsByNote = new Map<string, Array<{ id: string; amount_cny: number; paid_on: string; method: string; reference: string; source: string }>>();
    for (const allocation of accountAllocations.data || []) {
      const payment = accountPaymentById.get(allocation.account_payment_id);
      if (!payment) throw new Error("供应商总账付款分配缺少付款流水，请联系财务核对");
      const list = accountPaymentsByNote.get(allocation.delivery_note_id) || [];
      list.push({ id: allocation.id, amount_cny: Number(allocation.amount_cny), paid_on: payment.paid_on,
        method: payment.payment_method, reference: payment.payment_reference, source: "ACCOUNT" });
      accountPaymentsByNote.set(allocation.delivery_note_id, list);
    }
    const attachmentsByNote = new Map<string, NonNullable<typeof attachmentResult.data>>();
    for (const attachment of attachmentResult.data || []) {
      const list = attachmentsByNote.get(attachment.supplier_delivery_note_id!) || [];
      list.push(attachment);
      attachmentsByNote.set(attachment.supplier_delivery_note_id!, list);
    }
    const financeData = { ...data };
    delete financeData.legacy_unlinked;
    return NextResponse.json({ ...financeData, can_view_documents: canViewDocuments, can_manage_documents: hasPermission(account, "supplier.documents.manage"), can_void_documents: hasPermission(account, "supplier.documents.void"), notes: notes.map((note) => ({
      ...note, note_number: !canViewDocuments ? "无权限查看" : pendingById.get(note.id)?.number_pending ? "待补送货单号" : (note as { note_number?: string }).note_number,
      number_pending: Boolean(pendingById.get(note.id)?.number_pending),
      merged_into_id: pendingById.get(note.id)?.merged_into_id || null,
      voided_at: pendingById.get(note.id)?.voided_at || null,
      voided_by: pendingById.get(note.id)?.voided_by || null,
      void_reason: pendingById.get(note.id)?.void_reason || null,
      paper_verified: Boolean(verificationByNote.get(note.id)?.verified),
      paper_previously_verified: Boolean(verificationByNote.get(note.id)?.previously_verified),
      paper_verified_at: verificationByNote.get(note.id)?.confirmed_at || null,
      return_pending_cny: returnsByNote.get(note.id)?.pending_cny || 0,
      return_credit_cny: returnsByNote.get(note.id)?.credit_cny || 0,
      return_credit_quantity: returnsByNote.get(note.id)?.credit_quantity || 0,
      updated_at: pendingById.get(note.id)?.updated_at || (note as { updated_at?: string }).updated_at,
      attachments: attachmentsByNote.get(note.id) || [],
      payments: [...((note as { payments?: Array<{ id: string }> }).payments || []).map((payment) => ({
        ...payment, documents_pending_at_payment: pendingAtPayment.get(payment.id) ?? null,
      })), ...(accountPaymentsByNote.get(note.id) || [])].sort((a, b) =>
        String((a as { paid_on?: string }).paid_on || "").localeCompare(String((b as { paid_on?: string }).paid_on || ""))),
    })) });
  } catch (error) {
    const message = sqlErrorMessage(error, "供应商对账加载失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}
