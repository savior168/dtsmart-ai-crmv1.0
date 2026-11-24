import { NextRequest, NextResponse } from "next/server";
import { authErrorStatus, hasPermission, requireUser } from "@/lib/auth/current-user";
import { assertSupplierRoleAllowed } from "@/lib/auth/supplier-role-boundary";
import { sqlErrorMessage } from "@/lib/sales-flow";

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, account } = await requireUser();
    assertSupplierRoleAllowed(account.role);
    const { id } = await context.params;
    const body = await request.json() as Record<string, unknown>;
    const allocationId = String(body.allocation_id ?? "");
    const updatePurchasePrice = body.update_purchase_price === true;
    const updateLatestCost = body.update_latest_cost === true;
    const expectedPurchase = body.expected_purchase_price_cny == null ? null : Number(body.expected_purchase_price_cny);
    const newPurchase = body.new_purchase_price_cny == null ? null : Number(body.new_purchase_price_cny);
    const expectedCost = body.expected_latest_cost_cny == null ? null : Number(body.expected_latest_cost_cny);
    const newCost = body.new_latest_cost_cny == null ? null : Number(body.new_latest_cost_cny);
    const reason = String(body.reason ?? "").trim();
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const validMoney = (value: number | null) => value !== null && Number.isFinite(value) && value >= 0
      && value <= 999999999999.99 && Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;

    if (!uuid.test(id) || !uuid.test(allocationId) || (!updatePurchasePrice && !updateLatestCost)
      || reason.length < 2 || reason.length > 500
      || (updatePurchasePrice && (!hasPermission(account, "stock.procurement.edit")
        || !validMoney(expectedPurchase) || !validMoney(newPurchase)))
      || (!updatePurchasePrice && (expectedPurchase !== null || newPurchase !== null))
      || (updateLatestCost && (!hasPermission(account, "stock.actual_cost.edit")
        || !validMoney(newCost) || (expectedCost !== null && !validMoney(expectedCost))))
      || (!updateLatestCost && (expectedCost !== null || newCost !== null))) {
      return NextResponse.json({ error: "请核对可修改的来源价格、送货单和2至500字更正原因" }, { status: 400 });
    }
    if (updateLatestCost && account.role !== "WAREHOUSE" && account.role !== "ADMIN") {
      return NextResponse.json({ error: "无最新成本价修改权限" }, { status: 403 });
    }

    const { error } = await supabase.rpc("correct_supplier_receipt_prices", {
      p_stock_order_id: id,
      p_allocation_id: allocationId,
      p_update_purchase_price: updatePurchasePrice,
      p_expected_purchase_price_cny: expectedPurchase,
      p_new_purchase_price_cny: newPurchase,
      p_update_latest_cost: updateLatestCost,
      p_expected_latest_cost_cny: expectedCost,
      p_new_latest_cost_cny: newCost,
      p_reason: reason,
    });
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = sqlErrorMessage(error, "回货来源价格更正失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}
