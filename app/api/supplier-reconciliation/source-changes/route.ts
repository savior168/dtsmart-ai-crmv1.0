import { NextRequest, NextResponse } from "next/server";
import { authErrorStatus, hasPermission, requirePermission } from "@/lib/auth/current-user";
import { sqlErrorMessage } from "@/lib/sales-flow";
import { createAdminClient } from "@/lib/supabase/admin";

async function requireFinance() {
  const context = await requirePermission("supplier.reconciliation.manage");
  if (!["FINANCE", "ADMIN"].includes(context.account.role)
    || !hasPermission(context.account, "supplier.documents.view")) throw new Error("FORBIDDEN");
  return context;
}

export async function GET(request: NextRequest) {
  try {
    await requireFinance();
    const page = Number(request.nextUrl.searchParams.get("page") || 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) throw new Error("页码无效");
    const admin = createAdminClient();
    const { data, error, count } = await admin.from("supplier_receipt_source_change_requests")
      .select("id,stock_order_id,original_allocation_id,quantity,destination_supplier_id,destination_note_number,destination_document_date,destination_purchase_unit_price_cny,destination_latest_cost_cny,reason,requested_at,source_note_id", { count: "exact" })
      .eq("status", "PENDING").order("requested_at", { ascending: true })
      .range((page - 1) * 50, page * 50 - 1);
    if (error) throw error;
    const requests = data || [];
    const sourceIds = [...new Set(requests.map((row) => row.source_note_id).filter((value): value is string => Boolean(value)))];
    const supplierIds = [...new Set(requests.map((row) => row.destination_supplier_id))];
    const orderIds = [...new Set(requests.map((row) => row.stock_order_id))];
    const receiptIds = [...new Set(requests.map((row) => row.original_allocation_id))];
    const [sources, suppliers, orders, receipts] = await Promise.all([
      sourceIds.length ? admin.from("supplier_delivery_notes").select("id,note_number,supplier_id,document_date,paper_total_cny").in("id", sourceIds) : Promise.resolve({ data: [], error: null }),
      supplierIds.length ? admin.from("suppliers").select("id,system_code").in("id", supplierIds) : Promise.resolve({ data: [], error: null }),
      orderIds.length ? admin.from("stock_orders").select("id,order_number,stock_number").in("id", orderIds) : Promise.resolve({ data: [], error: null }),
      receiptIds.length ? admin.from("supplier_receipt_allocations").select("id,purchase_unit_price_cny").in("id", receiptIds) : Promise.resolve({ data: [], error: null }),
    ]);
    if (sources.error || suppliers.error || orders.error || receipts.error) throw sources.error || suppliers.error || orders.error || receipts.error;
    const sourceById = new Map((sources.data || []).map((row) => [row.id, row]));
    const originalSupplierIds = [...new Set((sources.data || []).map((row) => row.supplier_id))];
    const originals = originalSupplierIds.length ? await admin.from("suppliers")
      .select("id,system_code").in("id", originalSupplierIds) : { data: [], error: null };
    if (originals.error) throw originals.error;
    const supplierById = new Map([...(suppliers.data || []), ...(originals.data || [])].map((row) => [row.id, row.system_code]));
    const orderById = new Map((orders.data || []).map((row) => [row.id, row.order_number || row.stock_number]));
    const receiptById = new Map((receipts.data || []).map((row) => [row.id, row]));
    return NextResponse.json({ page, total: count || 0, data: requests.map((row) => ({ ...row,
      order_number: orderById.get(row.stock_order_id) || "—",
      source_note_number: sourceById.get(row.source_note_id)?.note_number || "—",
      source_supplier_id: sourceById.get(row.source_note_id)?.supplier_id || null,
      source_document_date: sourceById.get(row.source_note_id)?.document_date || null,
      source_paper_total_cny: sourceById.get(row.source_note_id)?.paper_total_cny ?? null,
      source_supplier_code: supplierById.get(sourceById.get(row.source_note_id)?.supplier_id || "") || "—",
      destination_supplier_code: supplierById.get(row.destination_supplier_id) || "—",
      corrected_amount_cny: Number(receiptById.get(row.original_allocation_id)?.purchase_unit_price_cny || 0) * row.quantity,
    })) });
  } catch (error) {
    const message = sqlErrorMessage(error, "来源更正申请加载失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase } = await requireFinance();
    const body = await request.json() as Record<string, unknown>;
    const reviewNote = String(body.review_note || "").trim();
    if (typeof body.change_id !== "string"
      || !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(body.change_id)
      || typeof body.approve !== "boolean"
      || typeof body.acknowledged !== "boolean"
      || reviewNote.length < 2 || reviewNote.length > 500) {
      throw new Error("请确认申请、审核结论及至少2字审核说明");
    }
    const { data, error } = await supabase.rpc("review_supplier_receipt_source_change", {
      p_change_id: body.change_id, p_approve: body.approve,
      p_acknowledged: body.acknowledged, p_review_note: reviewNote,
    });
    if (error) throw error;
    return NextResponse.json({ data });
  } catch (error) {
    const message = sqlErrorMessage(error, "来源更正审核失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}
