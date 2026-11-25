import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL(
  "../supabase/migrations/20261124113000_receipt_source_pricing.sql", import.meta.url), "utf8");
const atomicPricingMigration = readFileSync(new URL(
  "../supabase/migrations/20261124100706_atomic_supplier_receipt_price_correction.sql", import.meta.url), "utf8");
const route = readFileSync(new URL(
  "../app/api/stock-orders/[id]/receipts/source-correction/route.ts", import.meta.url), "utf8");
const pricingRoute = readFileSync(new URL(
  "../app/api/stock-orders/[id]/receipts/pricing/route.ts", import.meta.url), "utf8");
const latestCostRoute = readFileSync(new URL(
  "../app/api/stock-orders/[id]/receipts/latest-cost/route.ts", import.meta.url), "utf8");
const detail = readFileSync(new URL("../components/stock-order-detail-view.tsx", import.meta.url), "utf8");
const financeRoute = readFileSync(new URL(
  "../app/api/supplier-reconciliation/source-changes/route.ts", import.meta.url), "utf8");

assert.match(migration, /alter table public\.supplier_receipt_allocations[\s\S]*?warehouse_actual_unit_cost_cny/,
  "latest cost must be stored with the supplier delivery allocation");
assert.match(migration, /destination_purchase_unit_price_cny numeric[\s\S]*?destination_latest_cost_cny numeric/,
  "finance-review requests must persist both explicitly entered target prices");
assert.match(migration, /original\.purchase_unit_price_cny,original\.warehouse_actual_unit_cost_cny/,
  "the negative correction keeps old-source prices on the old supplier ledger");
assert.match(migration, /coalesce\(result\.destination_purchase_unit_price_cny,original\.purchase_unit_price_cny\)[\s\S]*?result\.destination_latest_cost_cny/,
  "finance approval must write the reviewed destination prices to the replacement source");
assert.match(migration, /Legacy rows intentionally stay[\s\S]*?-- NULL/,
  "migration must not fabricate new supplier costs by copying legacy values");
assert.ok(route.includes("correct_shipped_receipt_source_with_prices")
  && route.includes("request_supplier_receipt_source_change_with_prices"),
  "both direct and finance-review paths must use price-aware source correction RPCs");
assert.ok(route.includes("destination_purchase_unit_price_cny") && route.includes("destination_latest_cost_cny"),
  "API must validate and forward both target prices");
assert.ok(migration.includes("update_supplier_receipt_latest_cost")
  && latestCostRoute.includes("update_supplier_receipt_latest_cost"),
  "source-level latest cost must have a dedicated audited edit path");
assert.match(atomicPricingMigration, /security invoker[\s\S]*?correct_supplier_receipt_purchase_price[\s\S]*?update_supplier_receipt_latest_cost[\s\S]*?grant execute[\s\S]*?authenticated/,
  "combined price correction must call both existing audited RPCs atomically and grant only authenticated execution");
assert.ok(pricingRoute.includes('hasPermission(account, "stock.procurement.edit")')
  && pricingRoute.includes('hasPermission(account, "stock.actual_cost.edit")')
  && pricingRoute.includes('supabase.rpc("correct_supplier_receipt_prices"'),
  "unified API must enforce the independent field permissions and call the atomic RPC");
assert.ok(detail.includes("目标来源采购价（CNY/件）")
  && detail.includes("目标来源最新成本价（CNY/件）")
  && detail.includes("更正来源价格")
  && detail.includes("更正回货来源价格")
  && detail.includes("最新成本价（CNY/件）")
  && !detail.includes("PI行参考成本（CNY/件）")
  && !detail.includes("receiptLatestCostDraft")
  && !detail.includes("receiptPriceDraft")
  && detail.includes("destinationPurchasePrice: \"\"")
  && detail.includes("destinationLatestCost: \"\""),
  "warehouse dialog must require blank-by-default target prices instead of inheriting the old source");
assert.ok(financeRoute.includes("destination_purchase_unit_price_cny,destination_latest_cost_cny"),
  "finance queue must load the prices requested for approval");

console.log("stock receipt source pricing tests passed");
