import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildReleaseAnnouncement, explainEmptyReleaseMatch, explainFilteredReleaseMatch, extractVerifiedChangeItems, inferAffectedRoles, inferReleaseCategory, inferReleaseModules, selectReleaseChanges } from "../lib/notifications/release-announcement.ts";

const customerRoles = inferAffectedRoles(["app/api/customers/public-pool/claim/route.ts", "components/customer-public-pool-view.tsx"]);
assert.ok(customerRoles.includes("SALES") && customerRoles.includes("SUPERVISOR"));
const stockRoles = inferAffectedRoles(["app/stock-orders/[id]/page.tsx"]);
assert.ok(stockRoles.includes("WAREHOUSE") && stockRoles.includes("ORDER_CLERK"));
assert.deepEqual(inferAffectedRoles(["scripts/one-off-maintenance.mjs"]), [], "unknown files must not be guessed as relevant to every selected role");
assert.deepEqual(inferAffectedRoles(["lib/auth/current-user.ts"]), ["ALL"], "shared authorization changes affect all roles");
assert.ok(inferAffectedRoles(["components/crm-dashboard.tsx"]).includes("WAREHOUSE"), "workbench changes must be included for each dashboard role");
assert.equal(inferReleaseCategory("fix: prevent invalid customer claim"), "BUG_FIX");
assert.equal(inferReleaseCategory("feat: add supplier reconciliation"), "FEATURE");
assert.equal(inferReleaseCategory("优化工作台客户模块"), "OPTIMIZATION");
assert.equal(inferReleaseCategory("security: enforce permission guard"), "SECURITY");
assert.deepEqual(inferReleaseModules(["app/api/orders/[id]/change/route.ts", "components/stock-order-detail.tsx"]), ["PI订单与订单变更", "备货单与仓库"]);
assert.deepEqual(inferReleaseModules(["components/crm-dashboard.tsx"]), ["工作台与数据总览"]);
assert.deepEqual(inferReleaseModules(["app/api/admin/notifications/release-summary/route.ts", "components/notification-admin-panel.tsx"]), ["通知与公告"], "admin notification APIs must not be mislabeled as system settings");

const releases = [
  { sha: "abc1234", message: "修复公海客户认领渠道判断", details: "允许四种联系方式中任一项满足认领校验。", url: "https://github.com/example/repo/commit/abc1234", deployedAt: "2026-11-07T02:00:00Z", files: ["app/api/customers/public-pool/claim/route.ts"], deploymentUrl: "https://prod.example", affectedRoles: customerRoles, category: "BUG_FIX" },
  { sha: "def5678", message: "修复仓库入库进度展示", url: "https://github.com/example/repo/commit/def5678", deployedAt: "2026-11-07T03:00:00Z", files: ["app/stock-orders/[id]/page.tsx"], deploymentUrl: "https://prod.example", affectedRoles: stockRoles, category: "BUG_FIX" },
];
const salesSummary = buildReleaseAnnouncement(releases, "2026-11-07", "2026-11-07", ["SALES"], "BUG_FIX");
assert.match(salesSummary.title, /🛠️/);
assert.match(salesSummary.title, /客户与客户公海/);
assert.match(salesSummary.content, /公海客户认领/);
assert.match(salesSummary.content, /四种联系方式/);
assert.doesNotMatch(salesSummary.content, /发布期间：|接收范围：/);
assert.match(salesSummary.content, /👥 客户与客户公海/);
assert.doesNotMatch(salesSummary.content, /仓库入库进度/);
assert.doesNotMatch(salesSummary.content, /Production READY/);
const featureSummary = buildReleaseAnnouncement(releases, "2026-11-07", "2026-11-07", ["SALES"], "FEATURE");
assert.match(featureSummary.content, /未发现符合筛选条件/);
const allSummary = buildReleaseAnnouncement(releases, "2026-11-07", "2026-11-07", ["SALES"], "ALL");
assert.match(allSummary.title, /正式发布/);
assert.match(allSummary.content, /客户与客户公海/);
assert.match(allSummary.content, /• 修复公海客户认领渠道判断/);
assert.doesNotMatch(allSummary.content, /仓库入库进度/);
const allAudienceSummary = buildReleaseAnnouncement(releases, "2026-11-07", "2026-11-07", null, "ALL");
assert.match(allAudienceSummary.content, /仓库入库进度展示/);
const englishItems = extractVerifiedChangeItems("Harden dashboard, permissions, and release summaries", "Add resilient workbench loading, honor configurable performance permissions, and generate release announcements from verified production deployments.");
assert.match(extractVerifiedChangeItems("Improve verified release notices and operational templates")[0], /维护中/);
assert.deepEqual(englishItems, ["提升工作台数据加载失败时的自动恢复能力", "业绩分析按已配置的角色与用户权限控制访问", "公告草稿仅汇总已匹配 GitHub 提交的 Vercel 正式部署记录"]);
assert.equal(inferReleaseCategory("ui: streamline supplier return lookup and reconciliation selection"), "OPTIMIZATION");
const recentChanges = [
  { ...releases[0], sha: "recent1", message: "ui: streamline supplier return lookup and reconciliation selection", files: ["components/supplier-returns-view.tsx", "components/supplier-reconciliation-view.tsx"], category: "OPTIMIZATION" },
  { ...releases[0], sha: "recent2", message: "完善供应商退货单据查找", files: ["components/supplier-returns-view.tsx"], category: "OPTIMIZATION" },
  { ...releases[0], sha: "recent3", message: "ui: simplify stock receipt row actions", files: ["components/stock-order-detail-view.tsx"], category: "OPTIMIZATION" },
];
const recentSummary = buildReleaseAnnouncement(recentChanges, "2026-11-23", "2026-11-23", ["WAREHOUSE"], "OPTIMIZATION");
assert.equal((recentSummary.content.match(/优化供应商退货送货单查找/g) || []).length, 1, "equivalent release changes should be merged");
assert.match(recentSummary.content, /优化供应商对账明细批量选择/, "separate changes in one module must remain separate");
assert.match(recentSummary.content, /精简备货单回货记录的操作入口/);
assert.doesNotMatch(recentSummary.title, /条提交|2026-11-23/, "title should remain concise; commit evidence is shown separately");
const englishSummary = buildReleaseAnnouncement([{ ...releases[0], message: "Fix PI image upload shifting the sidebar", details: "Co-authored-by: example", files: ["components/pi-order-form.tsx"], changeItems: extractVerifiedChangeItems("Fix PI image upload shifting the sidebar") }], "2026-11-09", "2026-11-09", null, "ALL");
assert.match(englishSummary.content, /修复创建 PI 时上传理货图片/);
assert.doesNotMatch(englishSummary.content, /Fix PI image|Co-authored/);
const mixedModuleSummary = buildReleaseAnnouncement([{ ...releases[0], message: "Harden dashboard, permissions, and release summaries", details: "Add resilient workbench loading, honor configurable performance permissions, and generate release announcements from verified production deployments.", files: ["components/crm-dashboard.tsx", "app/sales/performance/page.tsx", "components/notification-admin-panel.tsx"], affectedRoles: ["ALL"] }], "2026-11-09", "2026-11-09", null, "ALL");
assert.match(mixedModuleSummary.content, /📊 工作台与数据总览\n• 提升工作台/);
assert.match(mixedModuleSummary.content, /📈 业绩与报表\n• 业绩分析/);
assert.match(mixedModuleSummary.content, /🔔 通知与公告\n• 公告草稿/);
assert.doesNotMatch(mixedModuleSummary.content, /🔔 通知与公告\n• 提升工作台/);
const salesOnly = buildReleaseAnnouncement([{ ...releases[0], message: "完善正式发布摘要与运营公告模板", files: ["components/notification-admin-panel.tsx"], affectedRoles: ["ALL"] }, { ...releases[0], message: "Merge DTS release integration", details: "Merge release branch with PI, supplier, stock and export fixes", files: ["components/pi-order-form.tsx", "components/stock-order-detail-view.tsx", "components/supplier-delivery-note-files.tsx", "components/crm-dashboard.tsx"], affectedRoles: ["ALL"] }], "2026-11-07", "2026-11-07", ["SALES", "ORDER_CLERK"], "ALL");
assert.doesNotMatch(salesOnly.content, /公告草稿|供应商送货单/);
assert.match(salesOnly.content, /PI 产品明细导入/);
assert.match(salesOnly.content, /工作台备货动态/);
const mergeFeature = buildReleaseAnnouncement([{ ...releases[0], message: "Merge DTS release integration", details: "Merge release branch with PI, supplier, stock and export fixes", files: ["components/pi-order-form.tsx", "components/stock-order-detail-view.tsx", "components/supplier-delivery-note-files.tsx"], category: "GENERAL", affectedRoles: ["ALL"] }], "2026-11-07", "2026-11-07", ["WAREHOUSE"], "FEATURE");
assert.match(mergeFeature.content, /备货单支持批量登记/);
assert.match(mergeFeature.content, /供应商送货单支持上传/);
assert.doesNotMatch(mergeFeature.content, /PI 产品明细导入|工作台备货动态/);
const testOnly = buildReleaseAnnouncement([{ ...releases[0], message: "Fix seller cost review migration test reference", files: ["scripts/seller-cost-review-tests.mjs"] }], "2026-11-07", "2026-11-07", null, "ALL");
assert.match(testOnly.content, /未发现符合筛选条件/);
const mixedAnnouncementAndSidebar = buildReleaseAnnouncement([{ ...releases[0], message: "修复公告按角色和类型筛选及侧栏换行 (#60)", details: "修复公告变更归类与侧栏菜单换行", files: ["components/app-shell.tsx", "lib/notifications/release-announcement.ts"], affectedRoles: ["ALL"] }], "2026-11-09", "2026-11-09", ["SALES", "ORDER_CLERK"], "ALL");
assert.match(mixedAnnouncementAndSidebar.content, /修复左侧菜单换行/);
assert.doesNotMatch(mixedAnnouncementAndSidebar.content, /公告变更归类|公告按角色/);
assert.match(mixedAnnouncementAndSidebar.content, /🖥️ 全局界面与基础配置\n• 修复左侧菜单换行/);
const finalAnnouncementFix = buildReleaseAnnouncement([{ ...releases[0], message: "Split mixed announcement and sidebar release notes (#62)", files: ["lib/notifications/release-announcement.ts"], category: "GENERAL" }], "2026-11-09", "2026-11-09", ["ADMIN"], "ALL");
assert.match(finalAnnouncementFix.content, /修复公告草稿对混合提交的角色筛选/);
const mixedCostReview = buildReleaseAnnouncement([{ ...releases[0], message: "修复销售成本复核提示，并合并此发布批次中已测试的客户流程、供应商及通知摘要改动。", files: ["components/pi-order-detail.tsx", "components/notification-admin-panel.tsx"], category: "BUG_FIX" }], "2026-11-09", "2026-11-09", ["SALES", "ORDER_CLERK"], "ALL");
assert.match(mixedCostReview.content, /📋 PI订单与订单变更\n• 修复销售成本复核提示/);
assert.doesNotMatch(mixedCostReview.content, /通知摘要|此发布批次|🔔 通知与公告/);
const historical = [
  ["86b2d87", "feat: improve DTS role-based performance reporting", ["app/sales/performance/page.tsx"]],
  ["4b0b09d", "Improve DTS dashboard and complete sales performance analysis", ["components/crm-dashboard.tsx", "app/sales/performance/page.tsx"]],
  ["ad44fc7", "Merge DTS supplier reconciliation and PI workflow release", ["app/suppliers/page.tsx", "app/supplier-reconciliation/page.tsx", "components/pi-order-detail.tsx", "components/stock-order-detail-view.tsx", "components/user-permissions.tsx"]],
  ["31c5999", "Merge DTS release integration", ["components/stock-order-detail-view.tsx", "components/pi-order-form.tsx", "components/supplier-delivery-note-files.tsx", "components/crm-dashboard.tsx"]],
].map(([sha, message, files]) => ({ ...releases[0], sha, message, details: "", files, category: inferReleaseCategory(message), changeItems: extractVerifiedChangeItems(message) }));
const historicalSummary = buildReleaseAnnouncement(historical, "2026-10-29", "2026-11-07", null, "ALL");
for (const phrase of ["业绩分析", "工作台", "供应商档案", "采购对账", "最多变更三次", "批量登记多产品回货"]) {
  assert.match(historicalSummary.content, new RegExp(phrase), `historical summary omitted ${phrase}`);
}
assert.doesNotMatch(historicalSummary.content, /发布期间：|接收范围：|Merge DTS|Improve DTS/);
assert.ok(extractVerifiedChangeItems("Merge DTS release integration").some(item => item.includes("备货单")));
const longSummary = buildReleaseAnnouncement(Array.from({ length: 80 }, (_, index) => ({
  sha: `long${index}`, message: "修复客户和订单功能异常".repeat(8), url: `https://github.com/example/repo/commit/${index}${"a".repeat(80)}`,
  deployedAt: "2026-11-07T02:00:00Z", files: ["components/customer-form.tsx"], deploymentUrl: `https://${"deployment".repeat(8)}.vercel.app`,
  affectedRoles: customerRoles, category: "BUG_FIX",
})), "2026-11-07", "2026-11-07", null, "BUG_FIX");
assert.ok(longSummary.content.length <= 4000, `generated content too long: ${longSummary.content.length}`);
assert.equal((longSummary.content.match(/• 修复客户和订单功能异常/g) || []).length, 1, "repeated release messages should be deduplicated");

const boundarySummary = buildReleaseAnnouncement(Array.from({ length: 10 }, (_, index) => ({
  sha: `boundary${index}`, message: `修复客户和订单功能异常 ${index} `.repeat(12).slice(0, 100),
  url: `https://github.com/${"very-long-owner-name/very-long-repository-name/commit/"}${index}${"a".repeat(40)}`,
  deployedAt: "2026-11-07T02:00:00Z", files: ["components/customer-form.tsx"], deploymentUrl: `https://${"long-deployment-name-".repeat(5)}${index}.vercel.app`,
  affectedRoles: customerRoles, category: "BUG_FIX",
})), "2026-11-01", "2026-11-07", null, "BUG_FIX");
assert.ok(boundarySummary.content.length <= 4000, `boundary summary too long: ${boundarySummary.content.length}`);
assert.match(explainEmptyReleaseMatch(0, 0), /Vercel 项目记录中.*没有匹配到.*Production READY 部署/);
assert.match(explainEmptyReleaseMatch(2, 0), /没有找到可关联的 GitHub 提交/);
assert.match(explainEmptyReleaseMatch(2, 1), /没有提交符合当前角色与通知类型筛选/);
const recentReleaseTitles = [
  "feat: streamline supplier handoffs and release notices",
  "fix: generate release notices beyond forty deployments",
  "fix: restore explicit supplier detail action",
  "ui: simplify supplier return lookup and date filtering",
];
for (const title of recentReleaseTitles) assert.ok(extractVerifiedChangeItems(title).length, `recent deployed change must be explainable: ${title}`);
assert.match(explainFilteredReleaseMatch([{ ...releases[0], message: "Unknown English title", details: "", changeItems: [] }], null, "ALL"), /没有足够明确/);
assert.match(explainFilteredReleaseMatch(releases, null, "SECURITY"), /安全通知.*当前可选/);
assert.match(explainFilteredReleaseMatch(releases, ["FINANCE"], "BUG_FIX"), /不适用于所选接收角色/);
const noticePanel = readFileSync(new URL("../components/notification-admin-panel.tsx", import.meta.url), "utf8");
assert.match(noticePanel, /response\.status === 422 && body\.matched_count === 0[\s\S]*setReleaseNotice/, "no matching release is an actionable empty state, not a system error");
assert.match(noticePanel, /<CompactDateRange label="变更日期"/, "release date inputs should use the shared compact control");
const releaseRoute = readFileSync(new URL("../app/api/admin/notifications/release-summary/route.ts", import.meta.url), "utf8");
assert.match(releaseRoute, /sha: latestDeployment\.sha, since, until/, "include commits reachable from the deployed tip, not just deployment SHAs");
assert.match(releaseRoute, /deploymentBySha\.set\(item\.sha, latestDeployment\)/);
assert.match(extractVerifiedChangeItems("feat: close supplier return and paid receipt correction workflows").join("、"), /新增供应商退货登记/);
const historicalSupplierRelease = { ...releases[0], sha: "historical", message: "feat: verify supplier paper notes and align reconciliation drilldowns", details: "", files: ["components/supplier-reconciliation-view.tsx"], category: "FEATURE", changeItems: extractVerifiedChangeItems("feat: verify supplier paper notes and align reconciliation drilldowns") };
assert.match(buildReleaseAnnouncement([historicalSupplierRelease], "2026-11-16", "2026-11-21", null, "FEATURE").content, /新增供应商纸单核对及对账明细查看/);
assert.equal(selectReleaseChanges([historicalSupplierRelease], ["FINANCE"], "FEATURE").length, 1);
assert.equal(selectReleaseChanges([historicalSupplierRelease], ["SALES"], "FEATURE").length, 0);
assert.deepEqual(extractVerifiedChangeItems("chore: align migration version"), [], "migration bookkeeping must not be advertised as a business feature");

console.log("GitHub/Vercel 发布公告分类、角色筛选与来源内容回归测试通过");
