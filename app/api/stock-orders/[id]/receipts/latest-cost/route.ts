import { NextRequest, NextResponse } from "next/server";
import { authErrorStatus, requirePermission } from "@/lib/auth/current-user";
import { sqlErrorMessage } from "@/lib/sales-flow";

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, account } = await requirePermission("stock.actual_cost.edit");
    if (account.role !== "WAREHOUSE" && account.role !== "ADMIN") throw new Error("FORBIDDEN");
    const { id } = await context.params;
    const body = await request.json() as Record<string, unknown>;
    const allocationId = String(body.allocation_id ?? "");
    const expected = body.expected_cost_cny == null ? null : Number(body.expected_cost_cny);
    const revised = Number(body.actual_cost_cny);
    const reason = String(body.reason ?? "").trim();
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const validMoney = (value: number) => Number.isFinite(value) && value >= 0
      && value <= 999999999999.99 && Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;
    if (!uuid.test(id) || !uuid.test(allocationId)
      || (expected !== null && !validMoney(expected)) || !validMoney(revised)
      || reason.length < 2 || reason.length > 500) {
      return NextResponse.json({ error: "请核对来源记录、最新成本价及2至500字修改原因" }, { status: 400 });
    }
    const { error } = await supabase.rpc("update_supplier_receipt_latest_cost", {
      p_stock_order_id: id,
      p_allocation_id: allocationId,
      p_expected_cost_cny: expected,
      p_new_cost_cny: revised,
      p_reason: reason,
    });
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = sqlErrorMessage(error, "回货来源最新成本价保存失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}
