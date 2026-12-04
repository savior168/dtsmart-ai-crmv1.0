import { NextRequest, NextResponse } from "next/server";
import { authErrorStatus, hasPermission, requirePermission } from "@/lib/auth/current-user";
import { sqlErrorMessage } from "@/lib/sales-flow";
import { createAdminClient } from "@/lib/supabase/admin";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reasonCodes = new Set(["FX_DIFFERENCE", "BANK_FEE", "ROUNDING", "OUTSTANDING_BALANCE", "OTHER"]);

async function checkOrderScope(orderId: string, account: Awaited<ReturnType<typeof requirePermission>>["account"]) {
  if (!uuid.test(orderId)) throw new Error("PI编号无效");
  const { data: order, error } = await createAdminClient().from("sales_orders")
    .select("id,sales_user_id").eq("id", orderId).maybeSingle();
  if (error) throw error;
  if (!order || (!hasPermission(account, "finance.ledger.data_all") && order.sales_user_id !== account.id))
    throw new Error("FORBIDDEN");
}

export async function POST(request: NextRequest) {
  try {
    const { account, supabase } = await requirePermission("finance.shipment_release.manage");
    const body = await request.json() as Record<string, unknown>;
    const orderId = typeof body.order_id === "string" ? body.order_id : "";
    await checkOrderScope(orderId, account);
    const code = typeof body.reason_code === "string" ? body.reason_code : "";
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    const reference = typeof body.receipt_reference === "string" ? body.receipt_reference.trim() : "";
    if (!reasonCodes.has(code) || reason.length < 5 || reason.length > 500 || reference.length > 120)
      throw new Error("请填写放行原因（5～500字），并核对凭证编号");
    const { data, error } = await supabase.rpc("confirm_pi_shipment_release", {
      p_order_id: orderId, p_reason_code: code, p_reason: reason, p_receipt_reference: reference || null,
    });
    if (error) throw error;
    return NextResponse.json({ release: data });
  } catch (error) {
    const message = sqlErrorMessage(error, "财务例外放行失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const { supabase } = await requirePermission("finance.shipment_release.manage");
    const body = await request.json() as Record<string, unknown>;
    const releaseId = typeof body.release_id === "string" ? body.release_id : "";
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (!uuid.test(releaseId) || note.length < 5 || note.length > 500) throw new Error("请填写撤销原因（5～500字）");
    const { data, error } = await supabase.rpc("revoke_pi_shipment_release", { p_release_id: releaseId, p_note: note });
    if (error) throw error;
    return NextResponse.json({ release: data });
  } catch (error) {
    const message = sqlErrorMessage(error, "撤销财务放行失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}
