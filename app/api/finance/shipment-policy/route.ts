import { NextRequest, NextResponse } from "next/server";
import { authErrorStatus, requireUser } from "@/lib/auth/current-user";
import { sqlErrorMessage } from "@/lib/sales-flow";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET() {
  try {
    const { account } = await requireUser();
    if (account.role !== "ADMIN") throw new Error("FORBIDDEN");
    const { data, error } = await createAdminClient().from("pi_shipment_policy")
      .select("allow_partial_paid_handoff,updated_at").eq("id", true).single();
    if (error) throw error;
    return NextResponse.json({ policy: data });
  } catch (error) {
    const message = sqlErrorMessage(error, "出货规则加载失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const { account, supabase } = await requireUser();
    if (account.role !== "ADMIN") throw new Error("FORBIDDEN");
    const body = await request.json() as Record<string, unknown>;
    if (typeof body.allow_partial_paid_handoff !== "boolean"
      || typeof body.expected_updated_at !== "string"
      || !Number.isFinite(Date.parse(body.expected_updated_at))) throw new Error("出货规则无效，请刷新后重试");
    const { data, error } = await supabase.rpc("set_pi_shipment_policy", {
      p_allow_partial: body.allow_partial_paid_handoff,
      p_expected_updated_at: body.expected_updated_at,
    });
    if (error) throw error;
    return NextResponse.json({ policy: data });
  } catch (error) {
    const message = sqlErrorMessage(error, "出货规则保存失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}
