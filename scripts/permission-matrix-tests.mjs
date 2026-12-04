import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evaluatePermission, isRetiredPermission, PERMISSION_CATALOG, permissionPageCode } from "../lib/auth/permissions.ts";

const account = (role, permissions, extras = {}) => ({ role, permissions, ...extras });
const cases = [
  ["管理员持有核心权限", account("ADMIN", []), "system.users.manage", true],
  ["销售员无核心权限", account("SALES", ["system.users.view", "system.users.manage"]), "system.users.manage", false],
  ["销售员有页面和创建权限", account("SALES", ["orders.view", "orders.create"]), "orders.create", true],
  ["关闭页面后不能创建", account("SALES", ["orders.create"]), "orders.create", false],
  ["预览不隐含导出", account("SALES", ["orders.view", "orders.preview"]), "orders.export", false],
  ["导出不隐含预览", account("SALES", ["orders.view", "orders.export"]), "orders.preview", false],
  ["关闭备货页后不能预览", account("SALES", ["stock.preview"]), "stock.preview", false],
  ["备货预览不隐含导出", account("SALES", ["stock.view", "stock.preview"]), "stock.export", false],
  ["跟单员获备货导出授权后可导出", account("ORDER_CLERK", ["stock.view", "stock.export"]), "stock.export", true],
  ["跟单员关闭备货页面后不可导出", account("ORDER_CLERK", ["stock.export"]), "stock.export", false],
  ["跟单员可读全部PI", account("ORDER_CLERK", ["orders.view", "orders.data_all"]), "orders.data_all", true],
  ["跟单员未授权时不能修改备货", account("ORDER_CLERK", ["stock.view"]), "stock.update", false],
  ["跟单员明确授权后可修改备货", account("ORDER_CLERK", ["stock.view", "stock.update"]), "stock.update", true],
  ["跟单员明确授权后可编辑客户", account("ORDER_CLERK", ["customers.view", "customers.mine.view", "customers.edit"]), "customers.edit", true],
  ["公海与我的客户页面独立", account("SALES", ["customers.view", "customers.pool.view"]), "customers.mine.view", false],
  ["公海与我的客户页面独立开放", account("SALES", ["customers.view", "customers.pool.view"]), "customers.pool.view", true],
  ["公海菜单不能绕过客户资料父级", account("SALES", ["customers.pool.view"]), "customers.pool.view", false],
  ["我的客户不能绕过客户资料父级", account("SALES", ["customers.mine.view", "customers.create"]), "customers.create", false],
  ["无公海页面不可认领", account("SALES", ["customers.view", "customers.claim"]), "customers.claim", false],
  ["跟单员未授权时不能取消PI", account("ORDER_CLERK", ["orders.view"]), "orders.cancel", false],
  ["管理员明确授权后跟单员只能取消本人创建的PI", account("ORDER_CLERK", ["orders.view", "orders.cancel"]), "orders.cancel", true],
  ["跟单员未授权时不能预览备货", account("ORDER_CLERK", ["stock.view"]), "stock.preview", false],
  ["管理员明确授权后跟单员可预览有权查看的备货", account("ORDER_CLERK", ["stock.view", "stock.preview"]), "stock.preview", true],
  ["主管默认不能读下属", account("SUPERVISOR", ["customers.view", "customers.mine.view", "customers.data_all"]), "customers.data_all", false],
  ["主管统一开关开启不授权下属客户", account("SUPERVISOR", ["customers.view", "customers.mine.view", "customers.data_all"], { supervisor_can_view_subordinates: true }), "customers.data_all", false],
  ["主管独立授权后可读下属客户", account("SUPERVISOR", ["customers.view", "customers.mine.view", "customers.data_all"], { supervisor_can_view_customers: true }), "customers.data_all", true],
  ["主管独立授权但页面仍关闭", account("SUPERVISOR", ["customers.data_all"], { supervisor_can_view_customers: true }), "customers.data_all", false],
  ["仓库员无PI页面不能预览", account("WAREHOUSE", ["orders.preview"]), "orders.preview", false],
  ["财务员可查看对账", account("FINANCE", ["supplier.reconciliation.view"]), "supplier.reconciliation.view", true],
  ["销售员误授权仍不可查看供应商档案", account("SALES", ["suppliers.view"]), "suppliers.view", false],
  ["销售员未授权时不能查看供应商退货", account("SALES", []), "suppliers.returns.view", false],
  ["系统管理员可将退货记录查看权单独授予销售员", account("SALES", ["suppliers.returns.view"]), "suppliers.returns.view", true],
  ["供应商退货登记仅在登记、仓库更新和采购核价均授权后可用", account("ORDER_CLERK", ["suppliers.returns.view", "suppliers.returns.manage", "stock.update", "stock.procurement.edit"]), "suppliers.returns.manage", true],
  ["供应商退货财务核对可按权限显式授权", account("SALES", ["suppliers.returns.view", "suppliers.returns.credit"]), "suppliers.returns.credit", true],
  ["制单员误授权仍不可查看供应商对账", account("ORDER_CLERK", ["supplier.reconciliation.view"]), "supplier.reconciliation.view", false],
  ["财务员默认不能维护供应商", account("FINANCE", ["suppliers.view"]), "suppliers.manage", false],
  ["管理员可单独授权财务员维护供应商", account("FINANCE", ["suppliers.view", "suppliers.manage"]), "suppliers.manage", true],
  ["财务员未授权时不可读取客户", account("FINANCE", []), "customers.view", false],
  ["财务员明确授权后可读取客户", account("FINANCE", ["customers.view"]), "customers.view", true],
  ["财务员明确授权后可读取销售PI", account("FINANCE", ["orders.view"]), "orders.view", true],
  ["财务员仅有页面权限不能跨用户读取PI", account("FINANCE", ["orders.view"]), "orders.data_all", false],
  ["财务员页面和数据权限齐备可读取全部PI", account("FINANCE", ["orders.view", "orders.data_all"]), "orders.data_all", true],
  ["财务员仅有数据权限但页面关闭时不可读取PI", account("FINANCE", ["orders.data_all"]), "orders.data_all", false],
  ["财务员不可取得管理员核心权限", account("FINANCE", ["system.users.view"]), "system.users.view", false],
  ["费用中心单独授权后可查看", account("SALES", ["costs.view"]), "costs.view", true],
  ["费用中心导出须另行授权", account("SALES", ["costs.view"]), "costs.export", false],
  ["费用中心导出需页面与按钮双授权", account("SALES", ["costs.view", "costs.export"]), "costs.export", true],
  ["商品主档维护可由管理员单独授权", account("WAREHOUSE", ["products.view", "products.manage"]), "products.manage", true],
  ["商品分类维护可由管理员单独授权", account("WAREHOUSE", ["products.categories.view", "products.categories.manage"]), "products.categories.manage", true],
  ["商品维护未授权时不能访问", account("WAREHOUSE", ["products.view"]), "products.manage", false],
  ["汇率设置可只读授权", account("SUPERVISOR", ["pi.rates.view"]), "pi.rates.view", true],
  ["汇率维护必须额外授权", account("SUPERVISOR", ["pi.rates.view"]), "pi.rates.manage", false],
  ["汇率维护明确授权后生效", account("SUPERVISOR", ["pi.rates.view", "pi.rates.manage"]), "pi.rates.manage", true],
  ["收款账户可只读授权", account("SUPERVISOR", ["pi.accounts.view"]), "pi.accounts.view", true],
  ["收款账户维护必须额外授权", account("SUPERVISOR", ["pi.accounts.view"]), "pi.accounts.manage", false],
  ["收款账户维护明确授权后生效", account("SUPERVISOR", ["pi.accounts.view", "pi.accounts.manage"]), "pi.accounts.manage", true],
  ["财务员获授权后可查看汇率", account("FINANCE", ["pi.rates.view"]), "pi.rates.view", true],
  ["财务员获授权后可维护汇率", account("FINANCE", ["pi.rates.view", "pi.rates.manage"]), "pi.rates.manage", true],
  ["财务员获授权后可查看收款账户", account("FINANCE", ["pi.accounts.view"]), "pi.accounts.view", true],
  ["财务员获授权后可维护收款账户", account("FINANCE", ["pi.accounts.view", "pi.accounts.manage"]), "pi.accounts.manage", true],
  ["仅预览导入权限不能绕过导入", account("SALES", ["imports.view"]), "imports.create", false],
  ["内部报价规则仍受管理员数据边界保护", account("SALES", ["pricebooks.rules.view"]), "pricebooks.rules.view", false],
  ["AI获客原始数据仍受管理员 RLS 保护", account("SALES", ["ai.acquisition.view"]), "ai.acquisition.view", false],
  ["AI筛选原始数据仍受管理员 RLS 保护", account("SALES", ["ai.tasks.view"]), "ai.tasks.view", false],
  ["AI获客付费规则仍仅管理员可维护", account("SALES", ["ai.acquisition.view", "ai.acquisition.settings.manage"]), "ai.acquisition.settings.manage", false],
  ["商品分类浏览独立授权", account("SALES", ["products.categories.view"]), "products.categories.view", true],
  ["主管实际利润需要报表页及独立授权", account("SUPERVISOR", ["reports.view", "reports.actual_profit.view"]), "reports.actual_profit.view", true],
  ["主管撤销实际利润权限后不可见", account("SUPERVISOR", ["reports.view"]), "reports.actual_profit.view", false],
  ["销售员只有报表页不可见实际利润", account("SALES", ["reports.view"]), "reports.actual_profit.view", false],
  ["仓库员不能仅凭实际利润权限绕过报表页", account("WAREHOUSE", ["reports.actual_profit.view"]), "reports.actual_profit.view", false],
  ["报表中心不隐含业绩分析", account("WAREHOUSE", ["reports.view"]), "sales.performance.view", false],
  ["业绩分析不隐含报表中心", account("WAREHOUSE", ["sales.performance.view"]), "reports.view", false],
  ["业绩团队数据需要独立授权", account("SUPERVISOR", ["sales.performance.view", "sales.performance.data_all"], { supervisor_can_view_subordinates: true }), "sales.performance.data_all", true],
  ["实际利润需要独立授权", account("SUPERVISOR", ["sales.performance.view", "sales.performance.actual_profit.view"]), "sales.performance.actual_profit.view", true],
  ["管理员默认可查看业绩实际纯利", account("ADMIN", []), "sales.performance.actual_profit.view", true],
  ["管理员默认可查看报表实际纯利", account("ADMIN", []), "reports.actual_profit.view", true],
  ["销售员未获纯利授权不能查看", account("SALES", ["sales.performance.view"]), "sales.performance.actual_profit.view", false],
  ["销售员即使单独授权也不可查看纯利", account("SALES", ["sales.performance.view", "sales.performance.actual_profit.view"]), "sales.performance.actual_profit.view", false],
  ["跟单员即使单独授权也不可查看纯利", account("ORDER_CLERK", ["sales.performance.view", "sales.performance.actual_profit.view"]), "sales.performance.actual_profit.view", false],
  ["销售员即使单独授权也不可查看报表纯利", account("SALES", ["reports.view", "reports.actual_profit.view"]), "reports.actual_profit.view", false],
  ["跟单员即使单独授权也不可查看报表纯利", account("ORDER_CLERK", ["reports.view", "reports.actual_profit.view"]), "reports.actual_profit.view", false],
  ["销售员不能修改仓库实际成本价", account("SALES", ["stock.view", "stock.actual_cost.edit"]), "stock.actual_cost.edit", false],
  ["跟单员不能修改仓库实际成本价", account("ORDER_CLERK", ["stock.view", "stock.actual_cost.edit"]), "stock.actual_cost.edit", false],
  ["主管不能修改仓库实际成本价", account("SUPERVISOR", ["stock.view", "stock.actual_cost.edit"]), "stock.actual_cost.edit", false],
  ["仓库获授权可修改实际成本价", account("WAREHOUSE", ["stock.view", "stock.actual_cost.edit"]), "stock.actual_cost.edit", true],
  ["仅授纯利权限不能绕过业绩页面", account("SALES", ["sales.performance.actual_profit.view"]), "sales.performance.actual_profit.view", false],
];
for (const [label, user, permission, expected] of cases) {
  assert.equal(evaluatePermission(user, permission), expected, label);
}
for (const item of PERMISSION_CATALOG) {
  if (item.kind === "PAGE") continue;
  const page = permissionPageCode(item.code);
  assert.ok(PERMISSION_CATALOG.some((candidate) => candidate.code === page && candidate.kind === "PAGE"), `${item.code} 缺少归属页面`);
}
for (const item of PERMISSION_CATALOG) {
  const page = permissionPageCode(item.code);
  for (const role of ["SALES", "SUPERVISOR", "ORDER_CLERK", "WAREHOUSE"]) {
    const granted = account(role, [item.code, page], { supervisor_can_view_subordinates: true });
    if (item.core || PERMISSION_CATALOG.some((candidate) => candidate.code === page && candidate.core)) {
      assert.equal(evaluatePermission(granted, item.code), false, `${role} 不得获得管理员专属权限 ${item.code}`);
    }
    if (item.code !== page) {
      assert.equal(evaluatePermission(account(role, [item.code], { supervisor_can_view_subordinates: true }), item.code), false,
        `${role} 关闭所属页面后不得使用 ${item.code}`);
    }
  }
}
const migration = readFileSync(new URL("../supabase/migrations/20261102060002_finance_role_supplier_permissions.sql", import.meta.url), "utf8");
const sidebar = readFileSync(new URL("../components/app-shell.tsx", import.meta.url), "utf8");
const performancePage = readFileSync(new URL("../app/sales/performance/page.tsx", import.meta.url), "utf8");
const performanceApi = readFileSync(new URL("../app/api/reports/sales/performance/route.ts", import.meta.url), "utf8");
assert.match(sidebar, /label: "业绩分析", href: "\/sales\/performance", permission: "sales\.performance\.view"/,
  "业绩分析菜单必须有独立页面权限");
assert.doesNotMatch(sidebar, /label: "业绩分析"[^\n]*roles:/,
  "业绩分析菜单不得再叠加固定角色白名单");
assert.match(performancePage, /protectPage\("sales\.performance\.view"\)/,
  "业绩分析页面必须由独立页面权限守卫保护");
assert.doesNotMatch(performancePage, /account\.role|redirect\(/,
  "业绩分析页面不得用角色白名单覆盖管理员配置的页面授权");
assert.match(performanceApi, /requirePermission\("sales\.performance\.view"\)/,
  "业绩分析接口必须校验独立页面权限");
assert.doesNotMatch(performanceApi, /\["ADMIN",\s*"SUPERVISOR",\s*"SALES"\]\.includes\(account\.role\)/,
  "业绩分析接口不得再叠加固定角色白名单");
const dbPages = [...migration.matchAll(/when p_permission like '([^']+)%' then '([^']+)'/g)]
  .map((match) => ({ prefix: match[1], page: match[2] }));
const notificationParentMigration = readFileSync(new URL("../supabase/migrations/20261105094016_notification_permission_parent.sql", import.meta.url), "utf8");
assert.match(notificationParentMigration, /old_rule constant text := 'when p_permission like ''system\.notifications\.%'' then ''system\.notifications\.view'''/);
assert.match(notificationParentMigration, /new_rule constant text := 'when p_permission like ''system\.notifications\.%'' then ''notifications\.view'''/);
assert.match(notificationParentMigration, /old_core_pages constant text := '''system\.roles\.view'',''system\.notifications\.view'''/);
const splitMigration = readFileSync(new URL("../supabase/migrations/20261109101514_split_performance_customer_page_permissions.sql", import.meta.url), "utf8");
const supplierReturnPermissionMigration = readFileSync(new URL(
  "../supabase/migrations/20261124101500_configurable_supplier_return_permissions.sql", import.meta.url), "utf8");
const supplierReturnDefaultsMigration = readFileSync(new URL(
  "../supabase/migrations/20261123033321_supplier_returns_ledger.sql", import.meta.url), "utf8");
assert.match(splitMigration, /when 'customers\.view' then array\['customers\.pool\.view', 'customers\.mine\.view'\]/);
assert.match(splitMigration, /when 'reports\.view' then array\['sales\.performance\.view'\]/);
assert.match(supplierReturnPermissionMigration, /warehouse_signatures text\[\] := array\[/);
assert.match(supplierReturnPermissionMigration, /finance_signatures text\[\] := array\[/);
assert.match(supplierReturnPermissionMigration, /current_user_has_business_permission\(/);
assert.match(supplierReturnDefaultsMigration, /\('WAREHOUSE','suppliers\.returns\.manage',true\)/);
assert.match(supplierReturnDefaultsMigration, /\('FINANCE','suppliers\.returns\.manage',false\)/);
assert.match(supplierReturnDefaultsMigration, /\('FINANCE','suppliers\.returns\.credit',true\)/);
assert.match(supplierReturnPermissionMigration, /role_guard := 'actor\.id is null or actor\.role not in \(''WAREHOUSE'',''ADMIN''\)'/);
assert.match(supplierReturnPermissionMigration, /role_guard := 'actor\.id is null or actor\.role not in \(''FINANCE'',''ADMIN''\)'/);
assert.match(supplierReturnPermissionMigration, /if strpos\(definition, role_guard\) = 0[\s\S]*raise exception/,
  "permission migration must fail closed when a production RPC changes unexpectedly");
for (const signature of [
  "public.supplier_return_sources(uuid,uuid)",
  "public.record_supplier_return(uuid,uuid,uuid,date,text,jsonb)",
  "public.cancel_pending_supplier_return(uuid,text)",
  "public.replace_pending_supplier_return(uuid,uuid,uuid,date,text,jsonb)",
  "public.request_supplier_return_reversal(uuid,text)",
  "public.finalize_supplier_return_reversal(uuid)",
  "public.review_supplier_return(uuid,boolean,text)",
  "public.approve_supplier_return_reversal(uuid,boolean,text)",
]) assert.ok(supplierReturnPermissionMigration.includes(`'${signature}'`), `${signature} must enforce configurable permissions`);
const effectiveDbPages = [
  { prefix: "suppliers.returns.", page: "suppliers.returns.view" },
  { prefix: "supplier.documents.void", page: "supplier.reconciliation.view" },
  { prefix: "supplier.documents.", page: "supplier.documents.view" },
  { prefix: "finance.", page: "finance.ledger.view" },
  { prefix: "customers.pool.", page: "customers.pool.view" },
  { prefix: "customers.mine.", page: "customers.mine.view" },
  { prefix: "sales.performance.", page: "sales.performance.view" },
  ...dbPages.map((item) => item.prefix === "system.notifications." ? { ...item, page: "notifications.view" } : item),
];
for (const item of PERMISSION_CATALOG.filter((entry) => !isRetiredPermission(entry.code))) {
  const specialPage = ["customers.claim", "customers.assign"].includes(item.code) ? "customers.pool.view"
    : ["customers.create", "customers.edit", "customers.delete", "customers.export", "customers.batch_edit", "customers.release", "customers.renew", "customers.renew.review", "customers.data_all"].includes(item.code) ? "customers.mine.view" : null;
  const dbPage = specialPage || effectiveDbPages.find((entry) => item.code.startsWith(entry.prefix))?.page || item.code;
  assert.equal(dbPage, permissionPageCode(item.code), `${item.code} 的数据库页面权限映射与应用不一致`);
}
const coreSection = migration.match(/if p_permission=any\(array\[([\s\S]*?)\]\) or page_code=any\(array\[/)?.[1];
assert.ok(coreSection, "database permission guard must list admin-only actions");
const dbCore = [...coreSection.matchAll(/'([^']+)'/g)].map((match) => match[1]).sort();
const appCore = PERMISSION_CATALOG.filter((item) => item.core).map((item) => item.code).sort();
assert.doesNotMatch(splitMigration, /new_core_actions|new_core_pages|old_pricebook_view/, "拆分客户与业绩权限不得放宽现有 AI 和报价管理员边界");
assert.deepEqual(dbCore, appCore, "数据库管理员专属权限清单必须与应用一致");
const corePageSection = migration.match(/or page_code=any\(array\[([\s\S]*?)\]\) then return false/)?.[1];
assert.ok(corePageSection, "database permission guard must block children of admin-only pages");
const dbCorePages = [...corePageSection.matchAll(/'([^']+)'/g)].map((match) => match[1]).sort();
const effectiveDbCorePages = dbCorePages.filter((code) => code !== "system.notifications.view");
const appCorePages = PERMISSION_CATALOG.filter((item) => item.core && item.kind === "PAGE").map((item) => item.code).sort();
assert.deepEqual(effectiveDbCorePages, appCorePages, "数据库管理员专属页面清单必须与应用一致");
console.log(`Permission matrix passed: ${cases.length} focused cases plus ${PERMISSION_CATALOG.length} catalog entries across four non-admin roles.`);
