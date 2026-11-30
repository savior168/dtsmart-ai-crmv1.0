import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../supabase/migrations/20261130022729_direct_pi_fee_adjustments.sql", import.meta.url), "utf8");
const route = readFileSync(new URL("../app/api/orders/[id]/fee-adjustment/route.ts", import.meta.url), "utf8");
const detail = readFileSync(new URL("../components/order-detail-view.tsx", import.meta.url), "utf8");

assert.match(migration, /where id=p_order_id for update/);
assert.match(migration, /target\.pi_revision is distinct from p_expected_revision/);
assert.match(migration, /current_user_has_business_permission\('orders\.edit'\)/);
assert.match(migration, /v_total\+0\.00001<v_paid/);
assert.match(migration, /p_shipping_amount=target\.shipping_cost\s+then target\.shipping_cny/);
assert.match(migration, /update public\.quotes set[\s\S]*version=version\+1/);
assert.match(migration, /PI_CUSTOMER_FEES_ADJUSTED/);
assert.doesNotMatch(migration, /update public\.stock_order_items/);
assert.doesNotMatch(migration, /update public\.pi_finance_entries/);
assert.match(route, /requirePermission\("orders\.edit"\)/);
assert.match(detail, /调整 PI 费用/);
assert.match(detail, /fee_adjustments\?\.length/);

console.log("PI fee adjustment authorization, revision, ledger and UI contracts passed");
