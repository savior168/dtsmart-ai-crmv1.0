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
assert.match(returnView, /原送货单：/);
assert.match(returnView, /关联 PI：\{record\.related_order_numbers\.length \? record\.related_order_numbers\.join\("、"\) : "未关联"\}/,
  "退货卡片必须在折叠详情外直接显示关联 PI/D 单号");
assert.match(returnView, /关联 PI：\{line\.order_reference_number \|\| "未关联"\}/,
  "退货记录的每个产品行都应显示对应 PI/D 单号");

console.log("Supplier handoff context and deep-link regression checks passed.");
