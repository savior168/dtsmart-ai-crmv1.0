import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../supabase/migrations/20261130071435_direct_pi_fee_balance_adjustment.sql", import.meta.url), "utf8");
const route = readFileSync(new URL("../app/api/orders/[id]/fee-adjustment/route.ts", import.meta.url), "utf8");
const detail = readFileSync(new URL("../components/order-detail-view.tsx", import.meta.url), "utf8");
const orderRoute = readFileSync(new URL("../app/api/orders/[id]/route.ts", import.meta.url), "utf8");

assert.match(migration, /where id=p_order_id for update/);
assert.match(migration, /target\.pi_revision is distinct from p_expected_revision/);
assert.match(migration, /current_user_has_business_permission\('orders\.edit'\)/);
assert.match(migration, /actor\.role<>'ADMIN' and coalesce\(target\.prepared_by,target\.sales_user_id\) is distinct from actor\.id/);
assert.match(migration, /target\.payment_method is distinct from 'PayPal' and p_paypal_rate<>0/);
assert.match(migration, /p_balance_amount=coalesce\(target\.last_balance_amount,0\)/);
assert.match(migration, /last_balance_amount=p_balance_amount,last_balance_cny=v_balance_cny/g);
assert.match(migration, /'balance',target\.last_balance_amount/);
assert.match(migration, /'balance',p_balance_amount/);
assert.match(migration, /v_total\+0\.00001<v_paid/);
assert.match(migration, /p_shipping_amount=target\.shipping_cost\s+then target\.shipping_cny/);
assert.match(migration, /update public\.quotes set[\s\S]*version=version\+1/);
assert.match(migration, /PI_CUSTOMER_FEES_ADJUSTED/);
assert.doesNotMatch(migration, /update public\.stock_order_items/);
assert.doesNotMatch(migration, /update public\.pi_finance_entries/);
assert.match(route, /requirePermission\("orders\.edit"\)/);
assert.match(route, /p_balance_amount: body\.balance_amount/);
assert.match(route, /validMoney\(body\.balance_amount\)/);
assert.match(detail, /调整 PI 费用/);
assert.match(detail, /fee_adjustments\?\.length/);
assert.match(detail, /\["balance", "未付尾款（加收）"\]/);
assert.match(detail, /data\.order\.payment_method === "PayPal" \? Number\(feeAdjustment\.paypalRate\) : 0/);
assert.match(detail, /o\.payment_method === "PayPal" \? <label className="block">PayPal 手续费率/);
assert.match(orderRoute, /can_adjust_fees: \(writable \|\| account\.role === "ADMIN"\) && hasPermission\(account, "orders\.edit"\)/);

console.log("PI fee adjustment authorization, revision, ledger and UI contracts passed");
