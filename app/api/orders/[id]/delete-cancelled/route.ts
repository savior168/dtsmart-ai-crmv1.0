import { NextRequest, NextResponse } from "next/server";
import { authErrorStatus, requirePermission } from "@/lib/auth/current-user";
import { sqlErrorMessage } from "@/lib/sales-flow";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase } = await requirePermission("orders.delete_cancelled");
    const { id } = await params;
    const body = await request.json();
    const revision = Number(body.revision);
    if (!Number.isInteger(revision) || revision < 1 || body.revision === null) {
      throw new Error("PI版本号无效，请刷新后重试");
    }
    const { error } = await supabase.rpc("delete_cancelled_pi", {
      p_order_id: id, p_expected_revision: revision,
    });
    if (error) throw error;
    return NextResponse.json({ deleted: true });
  } catch (error) {
    const message = sqlErrorMessage(error, "删除已取消PI失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}
