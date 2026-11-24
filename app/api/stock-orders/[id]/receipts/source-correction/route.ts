import { NextRequest, NextResponse } from "next/server";
import { authErrorStatus, hasPermission, requirePermission } from "@/lib/auth/current-user";
import { assertSupplierRoleAllowed } from "@/lib/auth/supplier-role-boundary";
import { sqlErrorMessage } from "@/lib/sales-flow";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, account } = await requirePermission("stock.update");
    assertSupplierRoleAllowed(account.role);
    if (!["WAREHOUSE", "ADMIN"].includes(account.role)) throw new Error("FORBIDDEN");
    if (!hasPermission(account, "stock.procurement.edit")) throw new Error("无采购核价权限");
    const { id } = await context.params;
    const body = await request.json() as Record<string, unknown>;
    const quantity = body.quantity;
    const noteNumber = String(body.note_number ?? "").trim();
    const reason = String(body.reason ?? "").trim();
    const date = String(body.document_date ?? "");
    const destinationPurchasePrice = body.destination_purchase_unit_price_cny;
    const destinationLatestCost = body.destination_latest_cost_cny;
    if (typeof body.allocation_id !== "string" || typeof body.supplier_id !== "string"
      || !Number.isSafeInteger(quantity) || Number(quantity) <= 0
      || typeof destinationPurchasePrice !== "number" || !Number.isFinite(destinationPurchasePrice)
      || destinationPurchasePrice < 0 || Math.round(destinationPurchasePrice * 100) !== destinationPurchasePrice * 100
      || typeof destinationLatestCost !== "number" || !Number.isFinite(destinationLatestCost)
      || destinationLatestCost < 0 || Math.round(destinationLatestCost * 100) !== destinationLatestCost * 100
      || noteNumber.length < 1 || noteNumber.length > 100 || noteNumber.startsWith("__PENDING__")
      || !/^\d{4}-\d{2}-\d{2}$/.test(date)
      || reason.length < 2 || reason.length > 500
      || !Number.isFinite(Date.parse(String(body.expected_updated_at ?? "")))) {
      throw new Error("请填写有效的更正数量、目标供应商采购价、最新成本价、真实送货单号、日期和原因");
    }
    const { data, error } = await supabase.rpc("correct_shipped_receipt_source_with_prices", {
      p_stock_order_id: id,
      p_allocation_id: body.allocation_id,
      p_quantity: quantity,
      p_supplier_id: body.supplier_id,
      p_note_number: noteNumber,
      p_document_date: date,
      p_expected_updated_at: body.expected_updated_at,
      p_reason: reason,
      p_destination_purchase_unit_price_cny: destinationPurchasePrice,
      p_destination_latest_cost_cny: destinationLatestCost,
    });
    if (error) {
      const protectedNote = /原送货单已有付款、包装费用或人工纸单核对记录|目标送货单日期不符、待补号或已有付款、费用、人工核对记录/.test(error.message);
      if (!protectedNote) throw error;
      const requestId = typeof body.request_id === "string" ? body.request_id : "";
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) {
        throw new Error("请刷新页面后重新提交财务核对申请");
      }
      const pending = await supabase.rpc("request_supplier_receipt_source_change_with_prices", {
        p_request_id: requestId, p_stock_order_id: id,
        p_allocation_id: body.allocation_id, p_quantity: quantity,
        p_supplier_id: body.supplier_id, p_note_number: noteNumber,
        p_document_date: date, p_expected_updated_at: body.expected_updated_at,
        p_reason: reason,
        p_destination_purchase_unit_price_cny: destinationPurchasePrice,
        p_destination_latest_cost_cny: destinationLatestCost,
      });
      if (pending.error) throw pending.error;
      return NextResponse.json({ data: pending.data, pending_finance: true }, { status: 202 });
    }
    return NextResponse.json({ data });
  } catch (error) {
    const message = sqlErrorMessage(error, "回货来源更正失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}
