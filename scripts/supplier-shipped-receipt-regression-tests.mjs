import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  "supabase/migrations/20261126061200_allow_receipts_on_partially_shipped_items.sql",
  "utf8",
);
const singleReceipt = readFileSync(
  "supabase/migrations/20261102060000_supplier_receipt_ledger.sql",
  "utf8",
);
const batchReceipt = readFileSync(
  "supabase/migrations/20261106083932_atomic_batch_supplier_receipts_20261106.sql",
  "utf8",
);
const pendingReceipt = readFileSync(
  "supabase/migrations/20261118043938_supplier_delivery_note_pending_number.sql",
  "utf8",
);
const guard = migration.slice(
  migration.indexOf("create or replace function public.prevent_shipped_stock_line_amendment"),
  migration.indexOf("-- Keep historical shipment protection"),
);

assert.match(guard, /app\.supplier_receipt_apply/);
assert.match(guard, /new\.received_quantity >= old\.received_quantity/);
assert.match(guard, /new\.received_quantity <= new\.quantity/);
assert.match(guard, /new\.received_quantity >= new\.prepared_quantity/);
assert.match(guard, /new\.quantity = old\.quantity[\s\S]*new\.prepared_quantity = old\.prepared_quantity[\s\S]*new\.shipped_quantity = old\.shipped_quantity/);
assert.match(guard, /to_jsonb\(new\) - array\['received_quantity', 'preparation_status', 'warehouse_supplier_code'\][\s\S]*to_jsonb\(old\) - array\['received_quantity', 'preparation_status', 'warehouse_supplier_code'\]/);
assert.ok(
  guard.indexOf("app.supplier_receipt_apply") < guard.indexOf("if old.shipped_quantity > 0 and to_jsonb(new) is distinct"),
  "the narrow receipt exemption must be evaluated before the general shipped-row freeze",
);

assert.match(migration, /item\.shipped_quantity >= item\.quantity/);
assert.match(migration, /item\.received_quantity \+ p_quantity > item\.quantity/);
assert.match(migration, /item\.received_quantity \+ line\.quantity > item\.quantity/);
assert.match(migration, /if item\.shipped_quantity = 0 then[\s\S]*procurement_cost = p_purchase_unit_price_cny/);
assert.match(migration, /if item\.shipped_quantity = 0 then[\s\S]*procurement_cost = line\.purchase_unit_price_cny/);
assert.ok(migration.includes("coalesce(p_note,'')), ''));$snippet$"), "batch RPC replacement must match production formatting");
assert.match(migration, /set_config\(''app\.supplier_receipt_apply'', ''1'', true\)/);
assert.equal((migration.match(/set_config\(''app\.supplier_receipt_apply'', ''0'', true\)/g) || []).length, 2);

assert.match(singleReceipt, /public\.record_supplier_receipt\([\s\S]*item\.shipped_quantity > 0/);
assert.match(batchReceipt, /public\.record_supplier_receipts_batch\([\s\S]*item\.shipped_quantity > 0/);
assert.match(pendingReceipt, /record_supplier_receipt_pending[\s\S]*public\.record_supplier_receipt\(/);
assert.match(pendingReceipt, /record_supplier_receipts_batch_with_pending[\s\S]*public\.record_supplier_receipts_batch\(/);

console.log("supplier shipped receipt regression tests passed");
