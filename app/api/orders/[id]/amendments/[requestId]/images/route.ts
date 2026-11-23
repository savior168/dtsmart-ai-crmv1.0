import { NextRequest, NextResponse } from "next/server";
import { hasPermission, requireUser } from "@/lib/auth/current-user";
import { createAdminClient } from "@/lib/supabase/admin";
import { storageObjectName } from "@/lib/storage-object-key";
import { isPiRequirementImage, PI_REQUIREMENT_IMAGE_COUNT_LIMIT_PER_LINE, PI_REQUIREMENT_IMAGE_LIMIT } from "@/lib/pi-requirement-image";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const imageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const errorStatus = (message: string) => message === "UNAUTHORIZED" ? 401 : message === "FORBIDDEN" ? 403 : 400;

async function contextFor(orderId: string, requestId: string) {
  const { account } = await requireUser();
  if (!hasPermission(account, "orders.edit") || !uuid.test(orderId) || !uuid.test(requestId)) throw new Error("FORBIDDEN");
  const admin = createAdminClient();
  const { data: amendment, error } = await admin.from("pi_amendment_requests")
    .select("id,sales_order_id,requested_by,status,proposed_items,requirement_image_count,requirement_images_ready")
    .eq("id", requestId).eq("sales_order_id", orderId).maybeSingle();
  if (error) throw error;
  if (!amendment || amendment.requested_by !== account.id || amendment.status !== "PENDING") throw new Error("FORBIDDEN");
  return { account, admin, amendment };
}

export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string; requestId: string }> }) {
  try {
    const { id, requestId } = await params;
    const { admin, amendment } = await contextFor(id, requestId);
    const files = await admin.from("attachments")
      .select("id,pi_amendment_item_id,filename,mime_type,size_bytes,created_at")
      .eq("pi_amendment_request_id", requestId).eq("kind", "PI_AMENDMENT_REQUIREMENT").order("created_at");
    if (files.error) throw files.error;
    return NextResponse.json({ images: files.data || [], ready: amendment.requirement_images_ready });
  } catch (error) {
    const message = error instanceof Error ? error.message : "读取变更图片失败";
    return NextResponse.json({ error: message }, { status: errorStatus(message) });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string; requestId: string }> }) {
  try {
    const { id, requestId } = await params;
    const { account, admin, amendment } = await contextFor(id, requestId);
    if (amendment.requirement_images_ready) throw new Error("变更图片已提交，不能重复上传");
    const form = await request.formData();
    const itemId = String(form.get("item_id") || "");
    const file = form.get("file");
    const item = Array.isArray(amendment.proposed_items)
      ? amendment.proposed_items.find((row: { id?: string }) => row.id === itemId) : null;
    const expectedCount = Number(item?.requirement_image_count || 0);
    if (!uuid.test(itemId) || expectedCount < 1 || expectedCount > PI_REQUIREMENT_IMAGE_COUNT_LIMIT_PER_LINE)
      throw new Error("该新增产品项没有待上传的理货图片");
    if (!(file instanceof File) || !imageTypes.has(file.type) || file.size <= 0 || file.size > PI_REQUIREMENT_IMAGE_LIMIT)
      throw new Error("请选择不超过 5MB 的 JPG、PNG 或 WebP 图片");
    const content = Buffer.from(await file.arrayBuffer());
    if (!isPiRequirementImage(content, file.type)) throw new Error("图片内容与文件类型不符，请重新选择原始图片");
    const count = await admin.from("attachments").select("id", { count: "exact", head: true })
      .eq("pi_amendment_request_id", requestId).eq("pi_amendment_item_id", itemId)
      .eq("kind", "PI_AMENDMENT_REQUIREMENT");
    if (count.error) throw count.error;
    if ((count.count || 0) >= expectedCount) throw new Error("该产品项的理货图片已上传完毕");
    const order = await admin.from("sales_orders").select("customer_id").eq("id", id).single();
    if (order.error) throw order.error;
    const attachmentId = crypto.randomUUID();
    const storagePath = `${account.id}/pi-amendments/${requestId}/${storageObjectName(attachmentId, file.type)}`;
    const uploaded = await admin.storage.from("crm-attachments").upload(storagePath, content,
      { contentType: file.type, upsert: false });
    if (uploaded.error) throw uploaded.error;
    const inserted = await admin.from("attachments").insert({
      id: attachmentId, customer_id: order.data.customer_id, sales_order_id: id,
      pi_amendment_request_id: requestId, pi_amendment_item_id: itemId,
      uploaded_by: account.id, filename: file.name, original_filename: file.name,
      storage_path: storagePath, mime_type: file.type, size_bytes: file.size,
      kind: "PI_AMENDMENT_REQUIREMENT",
    }).select("id,pi_amendment_item_id,filename,mime_type,size_bytes,created_at").single();
    if (inserted.error) {
      await admin.storage.from("crm-attachments").remove([storagePath]);
      throw inserted.error;
    }
    return NextResponse.json(inserted.data, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "理货图片上传失败";
    return NextResponse.json({ error: message }, { status: errorStatus(message) });
  }
}

export async function PATCH(_: NextRequest, { params }: { params: Promise<{ id: string; requestId: string }> }) {
  try {
    const { id, requestId } = await params;
    const { admin, amendment } = await contextFor(id, requestId);
    if (!amendment.requirement_images_ready) {
      const updated = await admin.from("pi_amendment_requests")
        .update({ requirement_images_ready: true }).eq("id", requestId).eq("status", "PENDING")
        .select("id,requirement_images_ready").single();
      if (updated.error) throw updated.error;
    }
    return NextResponse.json({ ready: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "理货图片确认失败";
    return NextResponse.json({ error: message }, { status: errorStatus(message) });
  }
}
