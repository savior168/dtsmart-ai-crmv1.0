import { NextRequest, NextResponse } from "next/server";
import { authErrorStatus, hasPermission, requirePermission } from "@/lib/auth/current-user";
import { sqlErrorMessage } from "@/lib/sales-flow";
import { createAdminClient } from "@/lib/supabase/admin";
import { drainCancelledPiStorageQueue } from "@/lib/cancelled-pi-storage-cleanup";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, account } = await requirePermission("orders.delete_cancelled");
    const { id } = await params;
    const { data: order, error } = await supabase.from("sales_orders")
      .select("id,status,confirmation_method,prepared_by,sales_user_id,deleted_at,pi_revision")
      .eq("id", id).single();
    if (error || !order || order.status !== "CANCELLED" || order.confirmation_method !== "DIRECT_PI"
      || (!hasPermission(account, "orders.data_all") && (order.prepared_by || order.sales_user_id) !== account.id)) {
      return NextResponse.json({ error: "无权操作此PI" }, { status: 403 });
    }
    const { data: eligible, error: checkError } = await createAdminClient().rpc("cancelled_pi_purge_eligible", { p_order_id: id });
    if (checkError) throw checkError;
    return NextResponse.json({ mode: eligible ? "PURGED" : "ARCHIVED", revision: order.pi_revision, deleted: Boolean(order.deleted_at) });
  } catch (error) {
    const message = sqlErrorMessage(error, "删除资格检查失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase } = await requirePermission("orders.delete_cancelled");
    const { id } = await params;
    const body = await request.json();
    const revision = Number(body.revision);
    if (!Number.isInteger(revision) || revision < 1 || body.revision === null) {
      throw new Error("PI版本号无效，请刷新后重试");
    }
    if (body.mode !== "PURGED" && body.mode !== "ARCHIVED") throw new Error("请先确认删除方式");
    const { data: mode, error } = await supabase.rpc("delete_cancelled_pi_v2", {
      p_order_id: id, p_expected_revision: revision, p_expected_mode: body.mode,
    });
    if (error) throw error;
    let cleanup: { pending: number } | null = null;
    if (mode === "PURGED") {
      try { cleanup = await drainCancelledPiStorageQueue(10); }
      catch (cause) { console.error("[cancelled-pi:storage-cleanup]", cause); }
    }
    return NextResponse.json({ deleted: true, mode, storage_cleanup_pending: mode === "PURGED" ? cleanup?.pending ?? null : 0 });
  } catch (error) {
    const message = sqlErrorMessage(error, "删除已取消PI失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}
