import { createAdminClient } from "@/lib/supabase/admin";

// The database transaction records paths first; object deletion happens only through Storage.
export async function drainCancelledPiStorageQueue(limit = 20) {
  const admin = createAdminClient();
  const { data: queued, error } = await admin.from("pi_cancelled_purge_storage_queue")
    .select("id,storage_path").order("id").limit(limit);
  if (error) throw error;
  let cleaned = 0;
  for (const item of queued || []) {
    const referenced = await admin.from("attachments").select("id", { count: "exact", head: true })
      .eq("storage_path", item.storage_path);
    if (referenced.error || (referenced.count || 0) > 0) continue;
    const removed = await admin.storage.from("crm-attachments").remove([item.storage_path]);
    if (removed.error) continue;
    const deleted = await admin.from("pi_cancelled_purge_storage_queue").delete().eq("id", item.id);
    if (!deleted.error) cleaned += 1;
  }
  const remaining = await admin.from("pi_cancelled_purge_storage_queue")
    .select("id", { count: "exact", head: true });
  if (remaining.error) throw remaining.error;
  return { cleaned, pending: remaining.count || 0 };
}
