import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evaluatePermission, PERMISSION_CATALOG } from "../lib/auth/permissions.ts";

const shell = readFileSync(new URL("../components/app-shell.tsx", import.meta.url), "utf8");
const page = readFileSync(new URL("../app/finance/supplier-returns/page.tsx", import.meta.url), "utf8");
const warehousePage = readFileSync(new URL("../app/supplier-returns/page.tsx", import.meta.url), "utf8");
const returnsView = readFileSync(new URL("../components/supplier-returns-view.tsx", import.meta.url), "utf8");
const ledgerApi = readFileSync(new URL("../app/api/finance/pi-ledger/route.ts", import.meta.url), "utf8");
const ledgerView = readFileSync(new URL("../components/pi-finance-ledger.tsx", import.meta.url), "utf8");
assert.match(shell, /label: "退货登记", href: "\/supplier-returns", permission: "suppliers\.returns\.view"/);
assert.match(shell, /label: "退货核对", href: "\/finance\/supplier-returns", permission: "suppliers\.returns\.credit"/);
assert.match(returnsView, /canManage \? "退货登记" : canCredit \? "退货核对" : "退货记录"/);
assert.match(shell, /const canSeePermission = \(permission: string\) => Boolean\(profile && evaluatePermission/);
assert.match(shell, /child\.href === "\/supplier-returns"[\s\S]*?canSeePermission\("suppliers\.returns\.manage"\) \|\| !canSeePermission\("suppliers\.returns\.credit"\)/);
assert.match(page, /protectPage\("suppliers\.returns\.credit"\)/);
assert.match(page, /canManage=\{false\} canCredit/);
assert.match(warehousePage, /protectPage\("suppliers\.returns\.view"\)/);
const warehouse = { role: "WAREHOUSE", permissions: ["suppliers.returns.view", "suppliers.returns.manage"] };
const finance = { role: "FINANCE", permissions: ["suppliers.returns.view", "suppliers.returns.credit"] };
const viewOnly = { role: "WAREHOUSE", permissions: ["suppliers.returns.view"] };
assert.equal(evaluatePermission(warehouse, "suppliers.returns.credit"), false);
assert.equal(evaluatePermission(finance, "suppliers.returns.credit"), true);
assert.equal(evaluatePermission(viewOnly, "suppliers.returns.view"), true);
assert.equal(evaluatePermission({ role: "WAREHOUSE", permissions: ["suppliers.returns.credit"] }, "suppliers.returns.credit"), false);
const admin = { role: "ADMIN", permissions: [] };
for (const code of ["finance.ledger.view", "finance.ledger.data_all", "finance.receipts.manage",
  "finance.expenses.manage", "finance.net_profit.view"]) {
  assert.ok(PERMISSION_CATALOG.some((item) => item.code === code), `授权目录缺少 ${code}`);
  assert.equal(evaluatePermission(admin, code), true);
}
assert.equal(evaluatePermission(admin, "finance.ledger.view"), true);
assert.equal(evaluatePermission(admin, "finance.receipts.manage"), true);
assert.equal(evaluatePermission(admin, "finance.expenses.manage"), true);
assert.match(ledgerApi, /const canRecordReceipt = hasPermission\(account, "finance\.receipts\.manage"\)/);
assert.match(ledgerApi, /can_record_receipt: canRecordReceipt,\s*can_record_expense: canRecordExpense/);
assert.match(ledgerApi, /if \(salesUserId && salesUserId !== account\.id\) throw new Error\("FORBIDDEN"\)/);
assert.match(ledgerApi, /else if \(salesUserId\) query = query\.eq\("sales_user_id", salesUserId\)/);
assert.match(ledgerApi, /const salesPeople = hasPermission\(account, "finance\.ledger\.data_all"\)/);
assert.match(ledgerView, /\{canRecord \? "登记\/查看" : "查看"\}/);
assert.match(ledgerView, /role="dialog" aria-modal="true" aria-labelledby="pi-finance-drawer-title"/);
assert.match(ledgerView, /if \(id && id === selectedId\) return/);
assert.doesNotMatch(ledgerView, /scrollIntoView/);
assert.match(ledgerView, /await loadDetail\(detail\.order\.id\);\s*await refreshOrders\(\)/);
assert.match(ledgerApi, /admin\.from\("pi_payment_accounts"\)\s*\.select\("id,label,currency,active"\)/);
assert.match(ledgerApi, /\.select\("id,label,currency,active"\)\.order\("label"\)/);
assert.match(ledgerApi, /if \(kind === "RECEIPT" && \(!paymentAccountId \|\| !uuid\.test\(paymentAccountId\)\)\)/);
assert.match(ledgerApi, /\.eq\("id", paymentAccountId\)\.eq\("currency", currency\)\.eq\("active", true\)\.maybeSingle\(\)/);
assert.match(ledgerApi, /warehouse_reference_number\.ilike\.%(?:\$\{search\})%/);
assert.match(ledgerApi, /\.select\("id,order_number,warehouse_reference_number,customer_name_snapshot,customer_short_name,currency,total_amount,total_cny,confirmed_at,created_at,sales_user_id,status"/);
assert.match(ledgerApi, /customer_name_snapshot\.ilike\.%(?:\$\{search\})%/);
assert.match(ledgerView, /order\.customer_name_snapshot\?\.trim\(\) \|\| order\.customer_short_name/);
assert.match(ledgerView, /max-w-44 px-3 py-2 text-left/);
assert.match(ledgerView, /block max-w-40 truncate/);
assert.match(ledgerView, /const piNumber = \(order: OrderBase\) => order\.warehouse_reference_number\?\.trim\(\) \|\| order\.order_number/);
assert.match(ledgerView, /id="pi-finance-drawer-title"[\s\S]*?\{detail \? piNumber\(detail\.order\)/);
assert.match(ledgerApi, /actual_purchase_cost_cny: canViewNetProfit \? summary\.actual_purchase_cost_cny : null/);
assert.match(ledgerApi, /net_profit_cny: canViewNetProfit \? summary\.net_profit_cny : null/);
assert.match(ledgerApi, /net_profit_rate_pct: canViewNetProfit \? summary\.net_profit_rate_pct : null/);
assert.match(ledgerView, /detail\.can_view_net_profit \? <>[\s\S]*?采购成本[\s\S]*?纯利暂估/);
const ledgerHead = ledgerView.match(/<table className="min-w-\[1700px\][\s\S]*?<thead[^>]*>([\s\S]*?)<\/thead>/)?.[1];
assert.ok(ledgerHead, "ledger table header");
assert.deepEqual([...ledgerHead.matchAll(/<th[^>]*>([^<]+)<\/th>/g)].map((match) => match[1]), [
  "订单号", "下单月份", "订单日期", "销售人员", "客户名称", "PI金额", "实收", "待收", "销售成本 CNY", "包装费 CNY",
  "仓库其他费 CNY", "国际物流费 CNY", "报销费用 CNY", "采购成本 CNY", "毛利润（率）",
  "纯利润（率）", "应计提成金额 CNY", "结算月份", "操作",
]);
assert.match(ledgerView, /title=\{order\.warehouse_costs \? \[/);
assert.match(ledgerView, /aria-label="登记核对状态"/);
assert.match(ledgerView, /SearchableMultiSelectFilter label="订单状态"/);
assert.match(ledgerView, /onMonthRangeApply=\{\(\{ from, to \}\) => \{[\s\S]*?setFilters\(\{ search: search\.trim\(\), from, to,/);
assert.match(ledgerView, /orderMonth\(order\.created_at\)/);
assert.match(ledgerView, /orderDate\(order\.created_at\)/);
assert.match(ledgerApi, /query\.gte\("created_at"/);
assert.match(ledgerApi, /query\.lt\("created_at"/);
assert.match(ledgerApi, /query\.in\("status", orderStatuses\)/);
assert.doesNotMatch(ledgerView, /历史PI待登记统计/);
assert.match(ledgerView, /whitespace-nowrap bg-slate-50 text-slate-600/);
assert.match(ledgerApi, /SET_SETTLEMENT_MONTH[\s\S]*finance\.expenses\.manage/);
console.log("Finance return-menu permission boundary passed");
