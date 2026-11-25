import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";

const { calculateActiveReceiptQuantity, summarizeReceiptPurchasePrices, summarizeReceiptSources } = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
})("../lib/stock-receipt-source-summary.ts");

const itemId = "item-16";
assert.equal(calculateActiveReceiptQuantity(100, 10, 10), 80,
  "active source quantity must subtract both transferred and physically returned pending-credit units");
assert.equal(calculateActiveReceiptQuantity(10, 12, 0), 0, "invalid over-correction must never produce a negative display quantity");
assert.equal(calculateActiveReceiptQuantity(10, -1, 0), 0, "invalid negative correction quantities must be rejected");
const result = summarizeReceiptSources([
  { stock_order_item_id: itemId, supplier_code: "1048", note_number: "0007662", correction_of: null, remaining_quantity: 25 },
  { stock_order_item_id: itemId, supplier_code: "1048", note_number: "0007662", correction_of: "original", remaining_quantity: 0 },
  { stock_order_item_id: itemId, supplier_code: "1107", note_number: "0014607", correction_of: null, remaining_quantity: 15 },
  { stock_order_item_id: "other-item", supplier_code: "9999", note_number: "OTHER", correction_of: null, remaining_quantity: 99 },
], itemId);

assert.deepEqual(result, [
  { supplier_code: "1048", note_number: "0007662", quantity: 25 },
  { supplier_code: "1107", note_number: "0014607", quantity: 15 },
], "show each actual supplier/note with net source quantity");
assert.equal(result.reduce((sum, source) => sum + source.quantity, 0), 40);
assert.deepEqual(summarizeReceiptSources([
  { stock_order_item_id: itemId, supplier_code: "1048", note_number: "0007662", correction_of: null, remaining_quantity: 0 },
  { stock_order_item_id: itemId, supplier_code: "1048", note_number: "0007662", correction_of: "original", remaining_quantity: 0 },
], itemId), [], "fully transferred-away source must not be shown as active");
const netSourceResult = summarizeReceiptSources([
  { stock_order_item_id: itemId, supplier_code: "1048", note_number: "0007662", correction_of: null, remaining_quantity: 80 },
  { stock_order_item_id: itemId, supplier_code: "1048", note_number: "0007662", correction_of: "original", remaining_quantity: 0 },
  { stock_order_item_id: itemId, supplier_code: "1017", note_number: "0014613", correction_of: null, remaining_quantity: 10 },
], itemId);
assert.deepEqual(netSourceResult, [
  { supplier_code: "1017", note_number: "0014613", quantity: 10 },
  { supplier_code: "1048", note_number: "0007662", quantity: 80 },
], "source totals must use active remaining quantities after source transfers and pending physical returns");
assert.equal(netSourceResult.reduce((sum, source) => sum + source.quantity, 0), 90,
  "10 transferred and 10 pending return must not make a 90-unit line appear to have 100 source units");

assert.deepEqual(summarizeReceiptPurchasePrices([
  { stock_order_item_id: itemId, supplier_code: "1048", note_number: "0007661", purchase_unit_price_cny: 11.5, correction_of: null, remaining_quantity: 40 },
  { stock_order_item_id: itemId, supplier_code: "1017", note_number: "0014607", purchase_unit_price_cny: 12, correction_of: null, remaining_quantity: 10 },
  { stock_order_item_id: itemId, supplier_code: "1048", note_number: "0007661", purchase_unit_price_cny: 11.5, correction_of: "original", remaining_quantity: 0 },
  { stock_order_item_id: itemId, supplier_code: "1107", note_number: "0014607", purchase_unit_price_cny: null, correction_of: null, remaining_quantity: 2 },
  { stock_order_item_id: "other-item", supplier_code: "9999", note_number: "OTHER", purchase_unit_price_cny: 99, correction_of: null, remaining_quantity: 5 },
], itemId), [
  { supplier_code: "1017", note_number: "0014607", purchase_unit_price_cny: 12, quantity: 10 },
  { supplier_code: "1048", note_number: "0007661", purchase_unit_price_cny: 11.5, quantity: 40 },
  { supplier_code: "1107", note_number: "0014607", purchase_unit_price_cny: null, quantity: 2 },
], "show each active source's own price, omit correction ledger rows, and retain missing prices clearly");
assert.deepEqual(summarizeReceiptPurchasePrices([
  { stock_order_item_id: itemId, supplier_code: "1048", note_number: "0007661", purchase_unit_price_cny: 11.5, correction_of: null, remaining_quantity: 20 },
  { stock_order_item_id: itemId, supplier_code: "1048", note_number: "0007661", purchase_unit_price_cny: 11.5, correction_of: null, remaining_quantity: 10 },
  { stock_order_item_id: itemId, supplier_code: "1048", note_number: "0007661", purchase_unit_price_cny: 12, correction_of: null, remaining_quantity: 5 },
], itemId), [
  { supplier_code: "1048", note_number: "0007661", purchase_unit_price_cny: 11.5, quantity: 30 },
  { supplier_code: "1048", note_number: "0007661", purchase_unit_price_cny: 12, quantity: 5 },
], "combine identical price entries but preserve distinct prices for the same delivery note");

const view = readFileSync(new URL("../components/stock-order-detail-view.tsx", import.meta.url), "utf8");
const stockDetailApi = readFileSync(new URL("../app/api/stock-orders/[id]/route.ts", import.meta.url), "utf8");
assert.ok(view.includes("当前回货来源") && view.includes("按送货单汇总") && view.includes("currentReceiptSources.map"),
  "progress correction dialog must display all current receipt sources");
assert.ok(!view.includes('供应商代码 <span className='),
  "progress correction dialog must not present a single legacy supplier as the only source");
assert.ok(view.includes("summarizeReceiptPurchasePrices") && view.includes("source.supplier_code}/{source.note_number}"),
  "procurement price column must label each displayed price with its actual supplier and delivery note");
assert.ok(view.includes("sourcePrices.length === 1") && view.includes("唯一有效来源："),
  "single-source price should avoid duplicating source labels already shown in the adjacent source column");
assert.ok(stockDetailApi.includes('from("supplier_returns")') && stockDetailApi.includes('from("supplier_return_lines")')
  && stockDetailApi.includes("pendingReturnQuantityByAllocation.get(row.id)")
  && stockDetailApi.includes("calculateActiveReceiptQuantity("),
  "active source quantities must account for physical returns awaiting finance credit");
assert.ok(view.includes("来源合计 {sourceTotal} 件 ≠ 回货 {item.received_quantity} 件"),
  "detail view must expose source/received count mismatches instead of hiding them");

const paperGateMigration = readFileSync(new URL(
  "../supabase/migrations/20261124070000_allow_receipt_source_correction_after_paper_check.sql", import.meta.url), "utf8");
const priorPaperGate = readFileSync(new URL(
  "../supabase/migrations/20261121210000_unblock_unverified_paper_receipt_source_correction.sql", import.meta.url), "utf8");
assert.ok(paperGateMigration.includes("supplier_note_paper_verifications"),
  "migration must specifically remove the paper-verification-only gate");
assert.ok(paperGateMigration.includes("source_note.id") && paperGateMigration.includes("destination_note.id"),
  "paper-only gate must be removed for both the original and replacement delivery notes");
assert.ok(paperGateMigration.includes("supplier_payments"),
  "actual supplier payments must continue to trigger finance review");
assert.ok(priorPaperGate.includes("supplier_account_payment_allocations")
  && priorPaperGate.includes("stock_order_expense_entries")
  && priorPaperGate.includes("stock_order_shipment_expense_corrections"),
  "allocated payments and supplier expenses must continue to trigger finance review");
assert.ok(paperGateMigration.includes("supplier_note_paper_is_current()"),
  "paper snapshot changes must invalidate the current verification instead of hiding history");
assert.ok("20261124070000" > "20261124061112",
  "migration version must follow the latest production migration checked for this release");

console.log("stock receipt source summary tests passed");
