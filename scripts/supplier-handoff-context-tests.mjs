import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const stockApi = read("app/api/stock-orders/[id]/route.ts");
const stockView = read("components/stock-order-detail-view.tsx");
const returnApi = read("app/api/supplier-returns/route.ts");
const returnView = read("components/supplier-returns-view.tsx");
const returnPage = read("app/supplier-returns/page.tsx");
const dateRange = read("components/ui/compact-date-range.tsx");
const handoffMigration = read("supabase/migrations/20261124035249_supplier_notification_context_and_receipt_source_visibility.sql");

assert.match(stockApi, /original_allocation_id,destination_supplier_id,destination_note_number/);
assert.match(stockApi, /destination_supplier_code:[\s\S]*stock_order_item_id:/);
assert.match(stockView, /待财务核对：\{change\.quantity\} 件转至 \{change\.destination_supplier_code\} · \{change\.destination_note_number\}/);
assert.match(stockView, /原来源暂有效/);
assert.match(stockView, /回货来源更正申请/);
assert.match(stockView, /source_change_id/);
assert.match(stockView, /打开财务审核入口/);
assert.match(stockView, /supplier-reconciliation#supplier-source-change-review/);
assert.match(read("components/supplier-source-change-review.tsx"), /id="supplier-source-change-review"/);
assert.match(stockView, /source-change-request-\$\{changeId\}/);
assert.match(handoffMigration, /供应商退货待核款/);
assert.match(handoffMigration, /送货单 ' ?\|\|note_number\|\| ?' · PI\/备货单 '/);
assert.match(handoffMigration, /return_id='\|\|new\.id::text/);
assert.match(handoffMigration, /回货来源更正待财务审核/);
assert.match(handoffMigration, /source_supplier\.system_code[\s\S]*destination_supplier\.system_code/);
assert.match(handoffMigration, /source-change-request-'\|\|new\.id::text/);
assert.match(returnApi, /const returnId = request\.nextUrl\.searchParams\.get\("return_id"\)/);
assert.match(returnApi, /return_supplier_id[\s\S]*return_status[\s\S]*return_from[\s\S]*return_to[\s\S]*return_search/,
  "退货记录必须使用独立于登记表单的供应商、状态、日期和关键词筛选");
assert.match(returnApi, /loadReturnRecords\(admin, \{ supplierId: resolvedReturnSupplierId[\s\S]*if \(!resolvedSupplierId\) return NextResponse\.json\([\s\S]*returns: returnResult\.rows/,
  "未选择登记供应商时也必须加载有权限查看的退货历史记录");
assert.match(returnApi, /query\.eq\("status", options\.status\)[\s\S]*query\.gte\("returned_on", options\.from\)[\s\S]*query\.lte\("returned_on", options\.to\)/,
  "退货列表的日期和状态筛选必须落到服务端查询，而不是只筛当前页");
assert.match(returnApi, /itemIds[\s\S]*stock_order_item_id[\s\S]*businessOrderNumbers\(admin, \[\.\.\.new Set\(itemOrders\.values\(\)\)\]\)/,
  "每条退货明细必须按其原始备货产品项准确解析关联 PI/D 单号");
assert.match(returnApi, /returns: returnResult\.rows/,
  "退货记录接口必须返回逐产品行关联的 PI/D 单号");
assert.match(returnApi, /related_order_numbers: \[\.\.\.new Set\(record\.supplier_return_lines/,
  "退货记录须提供可直接展示的关联 PI/D 单号汇总");
assert.match(returnView, /query\.set\("return_id", targetReturnId\)/);
assert.match(returnView, /query\.set\("return_supplier_id", recordSupplier\)/);
assert.match(returnView, /const \[activeTab, setActiveTab\] = useState<"register" \| "records">\(canManage \? "register" : "records"\)/,
  "仓库默认进入登记页，只有可登记人员才出现登记页签");
assert.match(returnView, /canManage \? <button type="button" role="tab"[\s\S]*登记退货/,
  "未获登记权限的财务人员不能看到退货登记页签");
assert.match(returnView, /canManage && activeTab === "register"[\s\S]*supplier-return-register-panel/,
  "登记筛选控件及登记表单必须只出现在已授权的登记页签");
assert.match(returnView, /activeTab === "records" \? <section id="supplier-return-records-panel"/,
  "退货记录与登记必须分离到独立页签");
assert.match(returnView, /setActiveTab\("records"\)/,
  "财务页面默认进入记录核对页签");
assert.match(returnView, /全部供应商/);
assert.match(returnView, /按状态筛选退货记录/);
assert.match(returnView, /搜索退货记录送货单或订单编号/);
assert.match(returnView, /labelPlacement="above" className="w-full sm:col-span-2 xl:col-span-1"/,
  "退货日期标签须与供应商、状态和关键词筛选统一置于控件上方");
assert.match(returnView, /grid items-end gap-2 sm:grid-cols-2/,
  "退货记录筛选控件须按底边对齐，不使用固定上边距模拟对齐");
assert.match(returnView, /aria-label="刷新退货记录" className="inline-flex h-9[^"]*border[^"]*"/,
  "刷新操作须使用清晰可访问的边框按钮样式");
assert.doesNotMatch(returnView, /className="mt-4 h-10 rounded-lg border px-3 text-blue-700">清除筛选/,
  "清除筛选不得通过固定上边距错位对齐");
assert.match(dateRange, /labelPlacement\?: "inline" \| "above"/,
  "统一日期范围组件须提供兼容现有横排和上方标签的布局方式");
assert.match(returnView, /<CompactDateRange label="退货日期" fromLabel="退货开始日期" toLabel="退货结束日期"[\s\S]*presets=\{BUSINESS_DATE_PRESETS\}[\s\S]*onMonthRangeApply=/,
  "退货记录日期筛选须复用登记页的统一日期范围、快捷范围和按月选择组件");
assert.match(returnView, /const \[noteFrom, setNoteFrom\][\s\S]*const \[returnFrom, setReturnFrom\][\s\S]*selectedReturnDatePreset/,
  "登记送货日期和退货记录日期必须保持独立筛选状态");
assert.match(returnView, /setSupplierId\(record\.supplier_id\)/,
  "从独立历史列表更正时，应自动加载该记录原供应商的登记来源");
assert.doesNotMatch(returnView, /sources: \[\], returns: \[\], selected_note:/,
  "修改登记供应商时不得清空独立退货历史列表");
assert.doesNotMatch(returnView, /请先选择供应商查看退货记录/);
assert.match(returnView, /record\.id === deepLinkedReturnId/);
assert.match(returnApi, /suppliers\(system_code,short_name,english_short_name\)/,
  "退货历史须返回供应商代码及中英文名称");
assert.match(returnApi, /const suppliers = await admin\.from\("suppliers"\)[\s\S]*?\.select\("id,system_code,short_name,english_short_name,is_active"\)/,
  "退货筛选供应商选项须返回名称，避免下拉列表统一显示未命名");
assert.match(returnView, /supplier\.system_code\} · \{supplier\.short_name \|\| supplier\.english_short_name/,
  "退货登记与记录筛选器须显示供应商代码和可用名称");
assert.match(returnView, /供应商：<\/span><strong>\{record\.suppliers\?\.system_code/,
  "退货卡片头部须显示供应商代码");
assert.match(returnView, /record\.suppliers\?\.short_name \|\| record\.suppliers\?\.english_short_name/,
  "退货卡片头部须显示供应商名称");
assert.match(returnApi, /recordedBy\?: string[\s\S]*query\.eq\("recorded_by", options\.recordedBy\)/,
  "非财务核对权限人员只能查询自己提交的退货记录");
assert.match(returnApi, /canReviewReturns \? undefined : account\.id/,
  "具备财务核对权限的人员查看完整待核记录，其他人员限定本人提交记录");
assert.doesNotMatch(returnPage, /account\.role\s*===|account\.role\s*!==|account\.role\s*\|\|/,
  "退货页面操作能力由权限系统授权，不叠加固定角色白名单");
assert.doesNotMatch(returnApi, /assertSupplierRoleAllowed|account\.role\s*===\s*"WAREHOUSE"|account\.role\s*===\s*"FINANCE"/,
  "退货API查看、登记和核款能力由专属权限项决定");
assert.match(returnPage, /hasPermission\(account, "suppliers\.returns\.manage"\)[\s\S]*hasPermission\(account, "stock\.update"\)[\s\S]*hasPermission\(account, "stock\.procurement\.edit"\)/,
  "管理员授权退货登记时仍需同时授权仓库更新与采购核价能力");
assert.match(returnView, /原送货单：<\/span><strong>\{record\.supplier_delivery_notes\?\.note_number/,
  "退货卡片头部须显示原送货单号");
assert.match(returnView, /关联 PI：<\/span><strong className="text-blue-800">\{record\.related_order_numbers\.length/,
  "退货卡片头部须显示关联 PI/D 单号");
assert.doesNotMatch(returnView, /关联 PI：\{line\.order_reference_number/,
  "产品明细行不得重复显示已在卡片头部汇总的关联 PI/D 单号");

console.log("Supplier handoff context and deep-link regression checks passed.");
