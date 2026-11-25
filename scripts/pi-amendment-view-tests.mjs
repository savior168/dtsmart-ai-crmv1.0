import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { warehousePiAmendment } from "../lib/orders/pi-amendment-view.ts";
import { latestAppliedPiAmendmentHighlights } from "../lib/orders/pi-amendment-highlights.ts";

const amendmentUi = readFileSync(new URL("../components/pi-amendment-panels.tsx", import.meta.url), "utf8");
const orderFormUi = readFileSync(new URL("../components/pi-order-form.tsx", import.meta.url), "utf8");
const orderDetailUi = readFileSync(new URL("../components/order-detail-view.tsx", import.meta.url), "utf8");
const notificationMigration = readFileSync(new URL("../supabase/migrations/20261125095500_pi_amendment_notification_context.sql", import.meta.url), "utf8");
assert.match(orderDetailUi, /quality_en: item\.quality_en[\s\S]*description_en: item\.description_en[\s\S]*preparation_requirement: item\.preparation_requirement[\s\S]*internal_note: item\.internal_note/,
  "PI变更载荷必须原样保留可选字段的 NULL，避免数据库误判已交货代行被修改");
assert.match(notificationMigration, /warehouse_reference_number[\s\S]*stock\.stock_number[\s\S]*jsonb_to_recordset\(p_items\)/,
  "仓库待确认通知应包含用户使用的 PI 编号、备货单编号和新增项数");
assert.match(notificationMigration, /decide_direct_pi_amendment[\s\S]*已生效并同步备货单/,
  "变更结果通知应标明备货单同步状态");
assert.match(notificationMigration, /request product field declarations drifted[\s\S]*proposed\.quality_en[\s\S]*proposed\.description_en/,
  "PI变更申请须比较英文质量与描述，不能误报无变化");
assert.match(notificationMigration, /decision product field declarations drifted[\s\S]*quality_en=nullif[\s\S]*description_en=nullif[\s\S]*new PI English columns drifted[\s\S]*new PI English values drifted/,
  "PI变更确认须保留原有及新增产品的英文质量与描述");
for (const [name, source] of [["PI变更", amendmentUi], ["PI创建", orderFormUi]]) {
  assert.ok(source.includes('...(currency !== "CNY" ? [`销售单价（'), `${name}应仅在外币单据显示外币单价列`);
  assert.ok(source.includes('...(currency !== "CNY" ? [`销售金额（'), `${name}应仅在外币单据显示外币金额列`);
}
assert.match(amendmentUi, /\{currency !== "CNY" \? <td className="whitespace-nowrap px-2 py-1\.5">\{currency\}/, "CNY单据不得重复显示付款币种单价");
assert.match(amendmentUi, /\{currency !== "CNY" \? <td className="whitespace-nowrap px-2 py-1\.5 font-medium text-blue-700">/, "CNY单据不得重复显示付款币种金额");
for (const field of ["成本单价", "销售单价"]) {
  assert.ok(amendmentUi.includes(`disabled={isLocked} aria-label={\`第\${index + 1}行${field}`), `${field}应锁定已交货代行`);
}
assert.match(amendmentUi, /changes\.every\(\(change\) => change\.kind === "PRICE"\)/, "仅改价格不得创建仓库待确认变更");
const priceOnlyGuard = readFileSync(new URL("../supabase/migrations/20261119080310_prevent_price_only_warehouse_amendments.sql", import.meta.url), "utf8");
assert.match(priceOnlyGuard, /request_direct_pi_amendment\(uuid,integer,jsonb,text\)/, "数据库应阻断直接调用变更RPC提交纯价格修改");
assert.match(priceOnlyGuard, /仅修改售价或销售成本请使用产品行更正价格/, "数据库应指引使用即时价格更正流程");
assert.match(amendmentUi, /parsePiProductRows\(parsePiClipboardTsv\(text\), fxRate, currency\)/, "PI变更粘贴须复用创建PI的表格解析与币种规则");
assert.match(amendmentUi, /setDraft\(\(current\) => current \? \[\.\.\.current, \.\.\.additions\] : current\)/, "粘贴只追加新产品，不得覆盖已有或已交货代产品");
assert.match(amendmentUi, /if \(draft\.length \+ parsed\.length > 500\)/, "粘贴须遵守PI产品行数上限");
assert.ok(amendmentUi.includes('title="粘贴产品明细"'), "剪贴板权限不可用时须提供手动粘贴入口");
assert.match(orderFormUi, /\{currency !== "CNY" \? <td className="px-1\.5 py-1\.5"><input aria-label=\{`第\$\{index \+ 1\}行\$\{currency\}单价`\}/, "CNY单据不得重复显示付款币种单价输入");
assert.match(orderFormUi, /\{currency !== "CNY" \? <td className="whitespace-nowrap px-2 py-1\.5 font-medium text-blue-700">/, "CNY单据不得重复显示付款币种金额");

const change = warehousePiAmendment({ id: "request", status: "PENDING", base_revision: 2,
  applied_revision: null, reason: "customer added goods", decision_note: null,
  created_at: "2026-11-03T00:00:00Z", decided_at: null,
  requirement_image_count: 1, requirement_images_ready: true,
  requirement_images: [{ id: "image-1", pi_amendment_item_id: "line-2", filename: "requirement.png" }],
  before_items: [{ id: "line-1", line_number: 1, item_name: "LCD", brand: "MAC",
    model: "A1", quality: "Original", quantity: 10, unit_price_cny: 100,
    estimated_unit_cost_cny: 60 }],
  proposed_items: [{ id: "line-1", item_name: "LCD", brand: "MAC", model: "A1",
    quality: "Original", quantity: 12, unit_price_cny: 120,
    estimated_unit_cost_cny: 70 },
  { id: "line-2", item_name: "Cable", brand: "MAC", model: "C1",
    quality: "Original", quantity: 2, unit_price_cny: 30,
    estimated_unit_cost_cny: 12 }],
});
assert.deepEqual(change.changes.map((item) => item.kind), ["修改", "新增"]);
assert.equal(change.changes[0].before?.quantity, 10);
assert.equal(change.changes[0].after?.quantity, 12);
assert.equal(change.changes[0].sales_price_changed, true);
assert.equal(change.changes[0].seller_cost_changed, true);
assert.equal(change.changes[1].after?.id, "line-2");
assert.equal(change.requirement_images?.[0].pi_amendment_item_id, "line-2");
assert.equal(JSON.stringify(change).includes("unit_price_cny"), false);
assert.equal(JSON.stringify(change).includes("estimated_unit_cost_cny"), false);
const applied = { id: "applied", status: "APPLIED", base_revision: 1, applied_revision: 2,
  reason: "调整产品", decision_note: null, created_at: "2026-11-03T00:00:00Z", decided_at: "2026-11-03T01:00:00Z",
  before_items: [{ id: "changed", quantity: 2, unit_price_cny: 100 }, { id: "removed", quantity: 1 }],
  proposed_items: [{ id: "changed", quantity: 3, unit_price_cny: 100 }, { id: "added", quantity: 1 }] };
assert.deepEqual([...latestAppliedPiAmendmentHighlights([applied, { ...applied, id: "pending", status: "PENDING", applied_revision: null,
  proposed_items: [{ id: "unapproved", quantity: 1 }] }])],
  [["changed", "CHANGED"], ["removed", "REMOVED"], ["added", "ADDED"]],
  "仅最近一次已生效变更可影响PI及仓库产品行颜色");
console.log("Warehouse PI amendment display redaction passed.");
