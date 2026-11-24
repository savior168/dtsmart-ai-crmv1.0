import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const stockApi = read("app/api/stock-orders/[id]/route.ts");
const stockView = read("components/stock-order-detail-view.tsx");
const returnApi = read("app/api/supplier-returns/route.ts");
const returnView = read("components/supplier-returns-view.tsx");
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
assert.match(returnView, /记录筛选独立于上方登记条件/);
assert.match(returnView, /全部供应商/);
assert.match(returnView, /按状态筛选退货记录/);
assert.match(returnView, /搜索退货记录送货单或订单编号/);
assert.match(returnView, /setSupplierId\(record\.supplier_id\)/,
  "从独立历史列表更正时，应自动加载该记录原供应商的登记来源");
assert.doesNotMatch(returnView, /sources: \[\], returns: \[\], selected_note:/,
  "修改登记供应商时不得清空独立退货历史列表");
assert.doesNotMatch(returnView, /请先选择供应商查看退货记录/);
assert.match(returnView, /record\.id === deepLinkedReturnId/);
assert.match(returnApi, /suppliers\(system_code,short_name,english_short_name\)/,
  "退货历史须返回供应商代码及中英文名称");
assert.match(returnView, /供应商：<\/span><strong>\{record\.suppliers\?\.system_code/,
  "退货卡片头部须显示供应商代码");
assert.match(returnView, /record\.suppliers\?\.short_name \|\| record\.suppliers\?\.english_short_name/,
  "退货卡片头部须显示供应商名称");
assert.match(returnView, /原送货单：<\/span><strong>\{record\.supplier_delivery_notes\?\.note_number/,
  "退货卡片头部须显示原送货单号");
assert.match(returnView, /关联 PI：<\/span><strong className="text-blue-800">\{record\.related_order_numbers\.length/,
  "退货卡片头部须显示关联 PI/D 单号");
assert.doesNotMatch(returnView, /关联 PI：\{line\.order_reference_number/,
  "产品明细行不得重复显示已在卡片头部汇总的关联 PI/D 单号");

console.log("Supplier handoff context and deep-link regression checks passed.");
