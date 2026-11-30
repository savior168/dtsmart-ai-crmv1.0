import { NextRequest, NextResponse } from "next/server";
import { authErrorStatus, requirePermission } from "@/lib/auth/current-user";
import { sqlErrorMessage } from "@/lib/sales-flow";

const validMoney = (value: unknown) => typeof value === "number" && Number.isFinite(value)
  && value >= 0 && value <= 999999999999.99
  && Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase } = await requirePermission("orders.edit");
    const { id } = await params;
    const body = await request.json();
    const revision = body.expected_revision;
    const reason = String(body.reason || "").trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
      || !Number.isSafeInteger(revision) || revision < 1
      || !validMoney(body.shipping_amount) || !validMoney(body.balance_amount) || !validMoney(body.other_amount)
      || !validMoney(body.discount_amount)
      || typeof body.paypal_rate !== "number" || !Number.isFinite(body.paypal_rate)
      || body.paypal_rate < 0 || body.paypal_rate > 100
      || Math.abs(body.paypal_rate * 10000 - Math.round(body.paypal_rate * 10000)) > 0.000001
      || reason.length < 2 || reason.length > 500) {
      return NextResponse.json({ error: "请核对费用、费率和2至500字的调整原因" }, { status: 400 });
    }
    const { data, error } = await supabase.rpc("adjust_direct_pi_fees", {
      p_order_id: id, p_expected_revision: revision,
      p_shipping_amount: body.shipping_amount, p_balance_amount: body.balance_amount, p_other_amount: body.other_amount,
      p_discount_amount: body.discount_amount, p_paypal_rate: body.paypal_rate,
      p_reason: reason,
    });
    if (error) throw error;
    return NextResponse.json({ result: data });
  } catch (error) {
    const message = sqlErrorMessage(error, "PI费用调整失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}
