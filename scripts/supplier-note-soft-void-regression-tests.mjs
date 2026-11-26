import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261126070000_supplier_delivery_note_soft_void.sql", "utf8");
const api = readFileSync("app/api/supplier-reconciliation/notes/[id]/void/route.ts", "utf8");
const reportApi = readFileSync("app/api/supplier-reconciliation/route.ts", "utf8");
const view = readFileSync("components/supplier-reconciliation-view.tsx", "utf8");
const page = readFileSync("app/supplier-reconciliation/page.tsx", "utf8");
const permissions = readFileSync("lib/auth/permissions.ts", "utf8");
const permissionMigration = readFileSync("supabase/migrations/20261126080000_supplier_delivery_note_void_permission.sql", "utf8");

assert.match(migration, /add column if not exists voided_at timestamptz/i);
assert.match(migration, /void_supplier_delivery_note/i);
assert.match(migration, /supplier\.documents\.manage/);
assert.match(migration, /supplier\.reconciliation\.manage/);
assert.match(migration, /sum\(a\.quantity\)/i);
assert.match(migration, /sum\(a\.amount_cny\)/i);
assert.match(migration, /net_quantity <> 0 or abs\(net_amount\) > 0\.005/i);
for (const blockedTable of [
  "supplier_payments", "supplier_account_payment_allocations", "supplier_returns",
  "stock_order_expense_entries", "stock_order_expense_entry_corrections",
  "stock_order_shipment_expense_corrections", "supplier_delivery_note_corrections",
  "supplier_receipt_source_change_requests", "supplier_receipt_allocations",
  "supplier_note_paper_verifications", "attachments",
]) assert.ok(migration.includes(blockedTable), `missing void-state guard for ${blockedTable}`);
assert.match(migration, /for key share/i);
assert.match(migration, /只读历史记录/);
assert.match(migration, /SUPPLIER_DELIVERY_NOTE_VOIDED/);
assert.doesNotMatch(migration, /delete\s+from\s+public\.supplier_delivery_notes/i);
assert.match(api, /requirePermission\("supplier\.documents\.void"\)/);
assert.match(api, /void_supplier_delivery_note/);
assert.match(reportApi, /can_void_documents/);
assert.match(permissions, /supplier\.documents\.void/);
assert.match(permissions, /supplier\.reconciliation\.view/);
assert.ok(permissionMigration.includes("ADMIN"));
assert.ok(permissionMigration.includes("FINANCE"));
assert.match(permissionMigration, /supplier\.documents\.void/);
assert.match(page, /supplier\.documents\.void/);
assert.match(view, /canVoidDocumentsFromApi/);
assert.match(reportApi, /voided_at/);
assert.match(view, /回货已全额冲正 · 不适用纸单核对/);
assert.match(view, /作废送货单/);
assert.match(view, /保留历史/);
assert.match(view, /note\.voided_at/);
const escapedNewline = String.fromCharCode(92) + "n";
assert.ok(!migration.includes(escapedNewline), "migration must not contain escaped line breaks");
assert.ok(!page.includes(escapedNewline), "page source must not contain escaped line breaks");
assert.ok(!view.includes(escapedNewline), "view source must not contain escaped line breaks");
console.log("Supplier delivery note soft-void regression tests passed");
