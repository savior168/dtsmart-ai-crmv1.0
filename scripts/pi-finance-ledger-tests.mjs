import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { piFinanceMonth, summarizePiFinance } from "../lib/finance/pi-finance.ts";
import { convertPiReceipt, convertPiReceiptToCny } from "../lib/finance/pi-receipt-fx.ts";
import { piCostReviewHash } from "../lib/finance/pi-cost-review-hash.ts";
import { evaluatePermission } from "../lib/auth/permissions.ts";
import { piRegistrationStatus } from "../lib/finance/pi-registration-status.ts";

assert.equal(piRegistrationStatus([], false), "UNREGISTERED");
assert.equal(piRegistrationStatus([{ direction: 1 }, { direction: -1 }], false), "UNREGISTERED");
assert.equal(piRegistrationStatus([{ direction: 1 }], false), "PENDING_REVIEW");
assert.equal(piRegistrationStatus([{ direction: 1 }], true), "REVIEWED");

const finance = (overrides = {}) => summarizePiFinance({
  orderAmount: 1000, orderTotalCny: 1000,
  lines: [{ id: "line", quantity: 50 }],
  piLines: [{ quantity: 50, estimated_unit_cost_cny: 12.6 }],
  sources: [
    { stock_order_item_id: "line", quantity: 40, purchase_unit_price_cny: 11.5 },
    { stock_order_item_id: "line", quantity: 10, purchase_unit_price_cny: 12 },
  ],
  warehouseExpenses: { packaging_cny: 40, shipping_cny: 50, other_cny: 10 },
  entries: [
    { entry_kind: "RECEIPT", direction: 1, amount_cny: 390, applied_order_amount: 400 },
    { entry_kind: "RECEIPT", direction: 1, amount_cny: 580, applied_order_amount: 600 },
    { entry_kind: "INTERNATIONAL_LOGISTICS", direction: 1, amount_cny: 160, applied_order_amount: null },
    { entry_kind: "OTHER_COST", direction: 1, amount_cny: 20, applied_order_amount: null },
  ],
  allShipped: true, costsReviewed: true, ...overrides,
});

const complete = finance();
assert.equal(piFinanceMonth("2026-11-30T15:59:59Z"), "2026-11");
assert.equal(piFinanceMonth("2026-11-30T16:00:00Z"), "2026-12");
assert.equal(complete.received_order_currency, 1000);
assert.equal(complete.received_cny, 970);
const foreignWithoutSettlement = finance({ entries: [
  { entry_kind: "RECEIPT", direction: 1, amount_cny: null, applied_order_amount: 1000 },
] });
assert.equal(foreignWithoutSettlement.received_order_currency, 1000);
assert.equal(foreignWithoutSettlement.received_cny, null);
assert.equal(foreignWithoutSettlement.outstanding_order_currency, 0);
assert.equal(foreignWithoutSettlement.receipt_difference_cny, null);
assert.equal(foreignWithoutSettlement.settlement_profit_cny, null);
assert.equal(finance({ entries: [
  { entry_kind: "RECEIPT", direction: 1, amount_cny: null, applied_order_amount: 1000 },
  { entry_kind: "RECEIPT", direction: -1, amount_cny: null, applied_order_amount: 1000 },
] }).received_cny, 0);
assert.equal(complete.outstanding_order_currency, 0);
assert.equal(complete.latest_cost_cny, 630);
assert.equal(complete.actual_purchase_cost_cny, 580);
assert.equal(complete.warehouse_expenses_cny, 100);
assert.equal(complete.gross_profit_cny, 60);
assert.equal(complete.commission_reference_cny, 60);
assert.equal(complete.profit_rate_pct, 60 / 970 * 100);
assert.equal(complete.settlement_profit_cny, 60);
assert.equal(complete.receipt_difference_cny, -30);
assert.equal(complete.net_profit_cny, 110);
assert.ok(Math.abs(complete.net_profit_rate_pct - 110 / 970 * 100) < 1e-9);
assert.equal(convertPiReceiptToCny(1000, "0.0048470000"), 4.85);
assert.equal(convertPiReceiptToCny(100, "6.48"), 648);
assert.equal(convertPiReceiptToCny(1, "0.001"), null);
assert.equal(convertPiReceiptToCny(1000, "1e-3"), null);
assert.equal(convertPiReceipt(100, "0.85"), 85);
assert.equal(convertPiReceipt(100, "7.25"), 725);
assert.equal(convertPiReceipt(100, "0"), null);

const reversed = finance({ entries: [
  { entry_kind: "RECEIPT", direction: 1, amount_cny: 390, applied_order_amount: 400 },
  { entry_kind: "RECEIPT", direction: -1, amount_cny: 390, applied_order_amount: 400 },
  { entry_kind: "OTHER_COST", direction: 1, amount_cny: 20, applied_order_amount: null },
  { entry_kind: "OTHER_COST", direction: -1, amount_cny: 20, applied_order_amount: null },
] });
assert.equal(reversed.received_order_currency, 0);
assert.equal(reversed.received_cny, 0);
assert.equal(reversed.finance_other_cny, 0);
assert.equal(reversed.outstanding_order_currency, 1000);

assert.equal(finance({ allShipped: false }).commission_reference_cny, null);
assert.equal(finance({ costsReviewed: false }).gross_profit_cny, 60);
assert.equal(finance({ costsReviewed: false }).commission_reference_cny, null);
assert.equal(finance({ costsReviewed: false }).settlement_profit_cny, null);
const partialPayment = finance({ entries: [{ entry_kind: "RECEIPT", direction: 1, amount_cny: 900, applied_order_amount: 900 }] });
assert.equal(partialPayment.gross_profit_cny, null);
assert.equal(partialPayment.commission_reference_cny, null);
assert.equal(partialPayment.receipt_difference_cny, null);
assert.equal(finance({ entries: [] }).gross_profit_cny, null);
assert.equal(finance({ entries: [] }).commission_reference_cny, null);
const historicalOrder = summarizePiFinance({
  orderAmount: 8970, orderTotalCny: 8970,
  lines: [{ id: "historical-line", quantity: 1 }],
  piLines: [{ quantity: 1, estimated_unit_cost_cny: 8092 }],
  sources: [{ stock_order_item_id: "historical-line", quantity: 1, purchase_unit_price_cny: 7832 }],
  warehouseExpenses: { packaging_cny: 0, shipping_cny: 22, other_cny: 0 },
  entries: [], allShipped: true, costsReviewed: false,
});
assert.equal(historicalOrder.gross_profit_cny, null);
assert.equal(historicalOrder.profit_rate_pct, null);
assert.equal(historicalOrder.net_profit_cny, null);
assert.equal(historicalOrder.commission_reference_cny, null);
assert.equal(historicalOrder.settlement_profit_cny, null);
assert.equal(finance({ sources: [{ stock_order_item_id: "line", quantity: 40,
  purchase_unit_price_cny: 11.5 }] }).net_profit_cny, null);
assert.equal(finance({ sources: [{ stock_order_item_id: "line", quantity: 50,
  purchase_unit_price_cny: 11.5 }] }).latest_cost_cny, 630);
assert.equal(finance({ sources: [] }).latest_cost_cny, 630);
assert.equal(finance({ sources: [] }).gross_profit_cny, 60);
assert.equal(finance({ sources: [] }).commission_reference_cny, null);
assert.equal(finance({ piLines: [{ quantity: 50, estimated_unit_cost_cny: null }] }).latest_cost_cny, null);
assert.equal(finance({ piLines: [{ quantity: 50, estimated_unit_cost_cny: 0 }] }).latest_cost_cny, 0);
assert.equal(finance({ piLines: [{ quantity: 40, estimated_unit_cost_cny: 12.5 },
  { quantity: 10, estimated_unit_cost_cny: 13 }] }).latest_cost_cny, 630);
assert.equal(finance({ sources: [{ stock_order_item_id: "line", quantity: 50,
  purchase_unit_price_cny: -1 }] }).net_profit_cny, null);
assert.equal(finance({ sources: [{ stock_order_item_id: "line", quantity: 50,
  purchase_unit_price_cny: 11.501 }] }).net_profit_cny, null);
assert.equal(finance({ warehouseExpenses: { packaging_cny: -1, shipping_cny: 0, other_cny: 0 } }).net_profit_cny, null);
assert.equal(finance({ orderTotalCny: null }).gross_profit_cny, 60);
assert.equal(finance({ orderTotalCny: null }).commission_reference_cny, 60);
assert.equal(finance({ orderTotalCny: null }).net_profit_cny, 110);
assert.equal(finance({ allShipped: false }).gross_profit_cny, null);
assert.equal(finance({ warehouseExpenses: null }).gross_profit_cny, null);
assert.equal(finance({ piLines: [{ quantity: 50, estimated_unit_cost_cny: null }] }).gross_profit_cny, null);

const reviewA = piCostReviewHash({ order: { id: "PI", total: 100 }, entries: [{ id: "a", amount: 10 }, { id: "b", amount: 20 }] });
assert.equal(reviewA, piCostReviewHash({ entries: [{ amount: 20, id: "b" }, { amount: 10, id: "a" }], order: { total: 100, id: "PI" } }));
assert.notEqual(reviewA, piCostReviewHash({ order: { id: "PI", total: 100 }, entries: [{ id: "a", amount: 10 }, { id: "b", amount: 21 }] }));
assert.notEqual(reviewA, piCostReviewHash({ order: { id: "PI", total: 100 }, entries: [{ id: "a", amount: 10 }] }));
const costSnapshot = { order: { id: "PI", total: 100 }, sources: [{ id: "source", quantity: 10, purchase: 12, latest: 13 }], warehouse: { shipping: 2 } };
const costHash = piCostReviewHash(costSnapshot);
assert.notEqual(costHash, piCostReviewHash({ ...costSnapshot, sources: [{ ...costSnapshot.sources[0], purchase: 13 }] }));
assert.notEqual(costHash, piCostReviewHash({ ...costSnapshot, warehouse: { shipping: 3 } }));
assert.notEqual(costHash, piCostReviewHash({ ...costSnapshot, order: { id: "PI", total: 101 } }));

const account = (role, permissions) => ({ role, permissions });
assert.equal(evaluatePermission(account("ADMIN", []), "finance.net_profit.view"), true);
assert.equal(evaluatePermission(account("FINANCE", ["finance.ledger.view"]), "finance.net_profit.view"), false);
assert.equal(evaluatePermission(account("FINANCE", ["finance.net_profit.view"]), "finance.net_profit.view"), false);
assert.equal(evaluatePermission(account("FINANCE", ["finance.ledger.view", "finance.net_profit.view"]), "finance.net_profit.view"), true);
assert.equal(evaluatePermission(account("FINANCE", ["finance.ledger.view", "finance.receipts.manage"]), "finance.net_profit.view"), false);
assert.equal(evaluatePermission(account("FINANCE", ["finance.ledger.view", "finance.ledger.data_all"]), "finance.ledger.data_all"), true);
assert.equal(evaluatePermission(account("SALES", ["finance.ledger.view"]), "finance.ledger.data_all"), false);

const ledgerRoute = readFileSync(new URL("../app/api/finance/pi-ledger/route.ts", import.meta.url), "utf8");
const ledgerView = readFileSync(new URL("../components/pi-finance-ledger.tsx", import.meta.url), "utf8");
assert.match(ledgerRoute, /currency !== order\.currency/);
assert.match(ledgerRoute, /\.from\("sales_order_items"\)\.select\("sales_order_id,quantity,estimated_unit_cost_cny"\)/);
assert.match(ledgerRoute, /\.from\("sales_order_items"\)\.select\("quantity,estimated_unit_cost_cny"\)/);
assert.match(ledgerRoute, /order\.currency === "CNY" \? receiptFx/);
assert.match(ledgerRoute, /convertPiReceipt\(Number\(amount\), orderFx\)/);
assert.match(ledgerView, /receipt_fx_order_per_unit:/);
assert.match(ledgerView, /人民币折算汇率/);
assert.match(ledgerRoute, /kind !== "RECEIPT" && \(currency !== "CNY" \|\| !money\(amountCny\) \|\| amountCny !== amount\)/);
assert.doesNotMatch(ledgerView, /折算人民币金额（CNY）<input/);
assert.match(ledgerRoute, /"ADJUST_COMMISSION"/);
assert.match(ledgerRoute, /review\?\.snapshot_hash !== currentHash/);
assert.match(ledgerView, /调整应计提成金额/);
const currencyMigration = readFileSync(new URL("../supabase/migrations/20261201032036_pi_foreign_receipts_original_currency.sql", import.meta.url), "utf8");
assert.match(currencyMigration, /alter column amount_cny drop not null/);
assert.match(currencyMigration, /pi_finance_entry_cny_presence/);
assert.match(currencyMigration, /pi_finance_commission_adjustments/);
const fxGuardMigration = readFileSync(new URL("../supabase/migrations/20261201033747_pi_receipt_fx_integrity_guard.sql", import.meta.url), "utf8");
assert.match(fxGuardMigration, /receipt_fx_cny_per_unit is not null and amount_cny is not null/);
assert.match(fxGuardMigration, /amount_cny = round\(amount \* receipt_fx_cny_per_unit, 2\)/);
const crossCurrencyMigration = readFileSync(new URL("../supabase/migrations/20261202010000_pi_cross_currency_receipts.sql", import.meta.url), "utf8");
assert.match(crossCurrencyMigration, /add column receipt_fx_order_per_unit/);
assert.match(crossCurrencyMigration, /account_currency <> new\.currency/);
assert.match(crossCurrencyMigration, /new\.applied_order_amount is distinct from/);
assert.match(crossCurrencyMigration, /pi_currency = 'CNY' and new\.applied_order_amount is distinct from new\.amount_cny/);
assert.match(crossCurrencyMigration, /perform 1 from public\.stock_orders where sales_order_id = new\.sales_order_id for update/);
assert.match(ledgerRoute, /receipt_fx_order_per_unit: original\.receipt_fx_order_per_unit/);
assert.match(ledgerRoute, /canRecordReceipt \? admin\.from\("pi_payment_accounts"\)/);
assert.match(ledgerRoute, /order\.currency === "CNY" \? amountCny : convertPiReceipt/);
assert.match(ledgerRoute, /sourceChunks, entries, accounts, policyResult, reviewHash, reviewResult, settlementResult, commissionResult, releaseResult, releaseValidResult\] = await Promise\.all/);
assert.match(ledgerView, /currency: kind === "RECEIPT" \? receiptCurrency : "CNY"/);
assert.match(ledgerView, /<th className="px-3 py-2">PI金额<\/th><th className="px-3 py-2">实收<\/th><th className="px-3 py-2">待收<\/th>/);
assert.doesNotMatch(ledgerView, /<th[^>]*>PI销售额 CNY<\/th>|<th[^>]*>实收 CNY<\/th>/);
assert.doesNotMatch(ledgerView, /<td className="px-3 py-2">\{amountText\(order\.total_cny\)\}<\/td>/);
assert.doesNotMatch(ledgerView, /<td className="px-3 py-2">CNY \{Number\(order\.summary\.received_cny\)\.toFixed\(2\)\}<\/td>/);
assert.match(ledgerView, /<table className="min-w-\[1700px\] w-full whitespace-nowrap/);
assert.match(ledgerView, /order\.currency\} \{Number\(order\.summary\.received_order_currency\)\.toFixed\(2\)\}/);
assert.match(ledgerView, /<th title="PI有效产品行的最新成本价 × 订单数量汇总" className="px-3 py-2">销售成本 CNY<\/th>/);
assert.match(ledgerView, /canViewNetProfit \? <th title="仓库登记的各回货来源采购价 × 对应数量汇总" className="px-3 py-2">采购成本 CNY<\/th>/);
assert.match(ledgerView, /<th className="px-3 py-2">应计提成金额 CNY<\/th>/);
assert.match(ledgerView, /order\.summary\.outstanding_order_currency > 0\) return "待回款"/);
assert.match(ledgerView, /order\.summary\.commission_reference_cny === null \? commissionPendingText\(order\)/);
assert.doesNotMatch(ledgerView, /回款结算收益 \{amountText\(detail\.summary\.settlement_profit_cny\)\}/);
assert.match(ledgerView, /订单毛利润 \{amountText\(detail\.summary\.gross_profit_cny\)\}/);
assert.match(ledgerView, /实收与 PI 差额 \{amountText\(detail\.summary\.receipt_difference_cny\)\}/);
assert.match(ledgerView, /const cnyColumnText = \(value: number \| null\) => value === null \? "待核算" : Number\(value\)\.toFixed\(2\)/);
assert.match(ledgerView, /value\.slice\(0, 7\)\.replace\("-", "\/"\)/);
assert.match(ledgerView, /<th className="px-3 py-2">毛利润（率）<\/th>/);
assert.match(ledgerView, /<th className="px-3 py-2">纯利润（率）<\/th>/);
assert.match(ledgerView, /实际入账币种/);
assert.match(ledgerRoute, /payment_shipment_control_required,payment_account_id,status/);
assert.match(ledgerView, /实际到账账户/);
assert.match(ledgerView, /<select required value=\{paymentAccountId\}/);
assert.match(ledgerView, /<th className="p-2">抵扣PI<\/th>/);
assert.match(ledgerRoute, /\.eq\("currency", currency\)\.eq\("active", true\)/);
assert.match(ledgerView, /纯利暂估/);
assert.match(ledgerView, /确认费用已核齐/);
assert.match(ledgerRoute, /currentHash !== expectedHash/);
assert.match(ledgerRoute, /finance\.expenses\.manage/);
const migration = readFileSync(new URL("../supabase/migrations/20261127025134_pi_finance_ledger.sql", import.meta.url), "utf8");
assert.match(migration, /create table public\.pi_finance_cost_reviews/);
assert.match(migration, /alter table public\.pi_finance_cost_reviews enable row level security/);
assert.match(ledgerRoute, /piRegistrationStatus\(financeInput\.entries, costReviewed\)/);
assert.match(ledgerRoute, /currentHash === latestReview\.get\(order\.id\)/);
assert.ok(ledgerRoute.indexOf('await requirePermission("finance.ledger.view");', ledgerRoute.indexOf('export async function POST'))
  < ledgerRoute.indexOf('const admin = createAdminClient();', ledgerRoute.indexOf('export async function POST')));

console.log("PI finance ledger calculations and pure-profit permission boundaries passed");
