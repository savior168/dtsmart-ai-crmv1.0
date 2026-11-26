import { NextRequest, NextResponse } from "next/server";
import { authErrorStatus, requirePermission } from "@/lib/auth/current-user";
import { sqlErrorMessage } from "@/lib/sales-flow";
import { assertSupplierRoleAllowed } from "@/lib/auth/supplier-role-boundary";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, account } = await requirePermission("supplier.documents.manage");
    assertSupplierRoleAllowed(account.role);
    if (!account.permissions.includes("supplier.documents.view") && account.role !== "ADMIN") {
      throw new Error("无送货单凭证查看权限");
    }
    const { id } = await context.params;
    const body = await request.json() as Record<string, unknown>;
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    const version = typeof body.expected_updated_at === "string" ? body.expected_updated_at : "";
    if (!/^[0-9a-f-]{36}$/i.test(id) || reason.length < 5 || reason.length > 500
      || !Number.isFinite(Date.parse(version))) {
      throw new Error("请填写5至500字的作废原因并刷新单据版本");
    }
    const { data, error } = await supabase.rpc("void_supplier_delivery_note", {
      p_delivery_note_id: id,
      p_expected_updated_at: version,
      p_reason: reason,
    });
    if (error) throw error;
    return NextResponse.json({ data });
  } catch (error) {
    const message = sqlErrorMessage(error, "作废送货单失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}
