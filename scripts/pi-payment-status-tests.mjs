import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assessPiPayment } from "../lib/finance/pi-payment-status.ts";

const order = { id: "pi", currency: "USD", total_amount: 100, created_at: "2026-12-01T00:00:00+08:00", payment_shipment_control_required: true };
const receipt = (value, direction = 1) => ({ sales_order_id: "pi", currency: "USD",
  direction, applied_order_amount: value });
assert.deepEqual(assessPiPayment(order, []), { state: "UNRECORDED", currency: "USD", received: 0, due: 100, rate: 0 });
assert.deepEqual(assessPiPayment(order, [receipt(35)]), { state: "PARTIAL", currency: "USD", received: 35, due: 65, rate: 35 });
assert.equal(assessPiPayment(order, [receipt(35), receipt(65)]).state, "PAID");
assert.equal(assessPiPayment(order, [receipt(120)]).rate, 120);
assert.equal(assessPiPayment(order, [receipt(100), receipt(100, -1)]).state, "ZERO");
assert.equal(assessPiPayment(order, [receipt(100), receipt(30, -1)]).state, "PARTIAL");
assert.equal(assessPiPayment({ ...order, total_amount: 125 }, [receipt(100)]).state, "PARTIAL");
assert.equal(assessPiPayment(order, [{ ...receipt(100), currency: "CNY" }]).state, "INVALID");
assert.equal(assessPiPayment(order, [{ ...receipt(80), currency: "CNY", receipt_fx_order_per_unit: 0.8 }]).state, "PARTIAL");
assert.equal(assessPiPayment(order, [receipt(40), { ...receipt(60), currency: "EUR", receipt_fx_order_per_unit: 1.2 }]).state, "PAID");
assert.equal(assessPiPayment({ ...order, payment_shipment_control_required: false }, []).state, "LEGACY");
assert.equal(assessPiPayment({ ...order, payment_shipment_control_required: false }, [receipt(35)]).state, "LEGACY");
assert.equal(assessPiPayment({ ...order, created_at: "2026-11-30T23:59:59+08:00" }, []).state, "LEGACY");
assert.equal(assessPiPayment({ ...order, created_at: "2026-12-01T00:00:00+08:00" }, []).state, "UNRECORDED");
assert.equal(assessPiPayment(order, [receipt(35)], false).state, "PARTIAL_BLOCKED");
assert.equal(assessPiPayment(order, [receipt(100)], false).state, "PAID");
const migration = readFileSync(new URL("../supabase/migrations/20261127025134_pi_finance_ledger.sql", import.meta.url), "utf8");
assert.match(migration, /payment_shipment_control_required boolean not null default false/);
assert.match(migration, /alter column payment_shipment_control_required set default true/);
assert.match(migration, /pi_payment_shipment_control_immutable before insert or update/);
assert.match(migration, /新建PI必须启用回款出货规则/);
assert.match(migration, /if pi\.payment_shipment_control_required then/);
const cutoffMigration = readFileSync(new URL("../supabase/migrations/20261127080146_pi_payment_handoff_december_cutoff_20261127.sql", import.meta.url), "utf8");
assert.match(cutoffMigration, /pi\.created_at >= timestamptz ''2026-12-01 00:00:00\+08''/);
assert.match(migration, /partial_allowed is distinct from true/);
assert.match(migration, /actor\.role<>'ADMIN'/);
assert.match(migration, /pi_shipment_policy enable row level security/);
assert.match(migration, /grant execute on function public\.set_pi_shipment_policy\(boolean,timestamptz\) to authenticated/);
const policyRoute = readFileSync(new URL("../app/api/finance/shipment-policy/route.ts", import.meta.url), "utf8");
assert.match(policyRoute, /account\.role !== "ADMIN"/);
assert.match(policyRoute, /supabase\.rpc\("set_pi_shipment_policy"/);
const policySettings = readFileSync(new URL("../components/pi-shipment-policy-settings.tsx", import.meta.url), "utf8");
assert.match(policySettings, /allow_partial_paid_handoff/);
assert.match(migration, /pi_receipt_stock_lock before insert/);
assert.match(migration, /net_received<=0/);
assert.match(migration, /revoke execute on function public\.record_stock_shipment\(/);
assert.match(migration, /remaining_units=0 and net_received<pi\.total_amount/);
assert.match(migration, /cumulative_product_value/);
for (const view of ["orders-view", "stock-orders-view", "order-detail-view", "stock-order-detail-view"]) {
  assert.match(readFileSync(new URL(`../components/${view}.tsx`, import.meta.url), "utf8"), /PiPaymentStatusBadge/);
}
for (const view of ["stock-orders-view", "stock-order-detail-view"]) {
  assert.doesNotMatch(readFileSync(new URL(`../components/${view}.tsx`, import.meta.url), "utf8"), /PiPaymentStatusBadge[^>]*showRate/);
}
const paymentBadge = readFileSync(new URL("../components/pi-payment-status.tsx", import.meta.url), "utf8");
assert.match(paymentBadge, /LEGACY: "历史单"/);
assert.match(paymentBadge, /UNRECORDED: "回款未登记", ZERO: "未到账"/);
for (const label of ["回款未登记", "未到账", "暂不可发", "限额可发", "可发", "待核对", "历史单", "未生效／未核算"]) {
  assert.ok(paymentBadge.includes(`["${label}",`), `${label} must be explained in the status header`);
}
assert.match(paymentBadge, /role="dialog" aria-label="发货状态说明"/);
assert.doesNotMatch(paymentBadge, /title=\{shipmentStatusHelp\}/);
for (const view of ["orders-view", "stock-orders-view"]) {
  assert.match(readFileSync(new URL(`../components/${view}.tsx`, import.meta.url), "utf8"), /<PiPaymentStatusHeader\/>/);
}
assert.match(paymentBadge, /payment\.state === "PARTIAL" \|\| payment\.state === "PARTIAL_BLOCKED"/);
assert.doesNotMatch(paymentBadge, />到账 \{payment\.rate\.toFixed/);
for (const route of ["stock-orders/route.ts", "stock-orders/[id]/route.ts"]) {
  const source = readFileSync(new URL(`../app/api/${route}`, import.meta.url), "utf8");
  assert.match(source, /loadPiPaymentStatusesForIds/);
  assert.doesNotMatch(source, /payment_status:\s*\{[^}]*\b(?:rate|received|due)\b/);
}
assert.match(readFileSync(new URL("../lib/finance/pi-payment-status-query.ts", import.meta.url), "utf8"), /\[id, \{ state: status\.state \}\]/);
console.log("PI payment status and automatic shipment coverage contracts passed");
