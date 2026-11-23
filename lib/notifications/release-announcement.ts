import type { UserRole } from "@/lib/auth/permissions";

export type ReleaseCommit = {
  sha: string;
  message: string;
  details?: string;
  url: string;
  deployedAt: string;
  files: string[];
  deploymentUrl: string;
  affectedRoles: UserRole[] | ["ALL"];
  category: ReleaseCommitCategory;
  changeItems?: string[];
};

/** Do not put raw commit messages into user-facing announcements. */
export function extractVerifiedChangeItems(message: string, details = ""): string[] {
  const source = `${message}\n${details}`;
  const known: Array<[RegExp, string]> = [
    [/improve dts role-based performance reporting/i, "新增按角色查看销售业绩分析与排名"],
    [/improve dts dashboard and complete sales performance analysis/i, "完善工作台业绩概览及客户、产品销售分析"],
    [/improve dts dashboard and complete sales performance analysis/i, "完善业绩分析的销售额、产品毛利与汇率快照统计"],
    [/prioritize sales performance on dashboard/i, "工作台优先展示已确认 PI 的核心业绩"],
    [/fix performance owner-switch render error/i, "修复业绩分析切换归属人时的页面报错"],
    [/clarify pi cost-based sales performance summary/i, "明确 PI 业绩按产品销售价与录入成本计算预估毛利"],
    [/fix pi validity default and paypal fee display/i, "修复 PI 有效期默认值与 PayPal 手续费展示"],
    [/use baidu finscope rates for pi currency selection/i, "PI 币种选择使用百度参考汇率"],
    [/configure baidu business fx defaults/i, "调整 PI 业务汇率默认值配置"],
    [/fix urgent pi import, quote display and customer contact workflows/i, "修复 PI 产品导入与报价展示"],
    [/fix urgent pi import, quote display and customer contact workflows/i, "完善客户多联系方式录入与客户公海认领"],
    [/show invalid customer import rows before submission/i, "客户批量导入前显示不合格行及原因"],
    [/fix pi shipping and fee decimal validation/i, "修复 PI 运费及其他费用的小数校验"],
    [/merge dts supplier reconciliation and pi workflow release/i, "新增供应商档案与商务条件维护"],
    [/merge dts supplier reconciliation and pi workflow release/i, "新增按供应商、送货单、PI 产品关联的采购对账"],
    [/merge dts supplier reconciliation and pi workflow release/i, "新增 PI 订单变更及备货同步，仓库开始处理后最多变更三次"],
    [/merge dts supplier reconciliation and pi workflow release/i, "新增交货代后的销售成本复核入口"],
    [/merge dts supplier reconciliation and pi workflow release/i, "区分销售预估毛利与按实际采购价计算的实际利润"],
    [/merge dts supplier reconciliation and pi workflow release/i, "完善系统角色、数据与功能权限配置"],
    [/complete pi import and notification release fixes/i, "完善 PI 产品明细导入、通知发布与登录后有权限页面跳转"],
    [/complete pi import and supplier workflow updates/i, "完善 PI 产品明细导入及供应商采购流程"],
    [/show pi requirement images in details and exports/i, "PI 与备货单详情及导出展示理货要求图片"],
    [/include standalone pricebook import in authorized landing|route users to an authorized landing page/i, "修复用户登录后停留在无权限页面的问题"],
    [/improve github\/vercel release announcement summaries/i, "公告草稿按 GitHub 提交与 Vercel 正式部署记录生成"],
    [/fix: make customer import templates editable/i, "修复客户导入模板的编辑体验"],
    [/restrict direct execution of customer identity trigger/i, "收紧客户身份校验函数的直接执行权限"],
    [/PI image (?:picker|upload).*sidebar|PI image picker.*app shell/i, "修复创建 PI 时上传理货图片导致左侧菜单移位的问题"],
    [/sidebar width|sidebar compact/i, "修复左侧菜单宽度异常"],
    [/form overflow.*sidebar/i, "修复 PI 表单横向溢出导致的布局异常"],
    [/resilient workbench loading|harden dashboard/i, "提升工作台数据加载失败时的自动恢复能力"],
    [/configurable performance permissions/i, "业绩分析按已配置的角色与用户权限控制访问"],
    [/release announcements? from verified production deployments|release evidence source|github\/vercel release announcement|release announcement accuracy|release summaries/i, "公告草稿仅汇总已匹配 GitHub 提交的 Vercel 正式部署记录"],
    [/verified release notices and operational templates/i, "公告草稿改用中文功能摘要，并新增维护预告、维护中、暂停服务、恢复服务及故障通知模板"],
    [/merge dts release integration/i, "备货单支持批量登记多产品回货及按供应商、送货单记录来源"],
    [/merge dts release integration/i, "供应商送货单支持上传纸质凭证并用于对账核对"],
    [/merge dts release integration/i, "PI 产品明细导入与粘贴增强币种、数量及金额识别"],
    [/merge dts release integration/i, "备货单导出保留原有格式并展示理货图片"],
    [/merge dts release integration/i, "工作台备货动态展示具体操作与进度"],
    [/preserve stock workbook layout and embed tally thumbnails/i, "备货单导出保留原有格式并展示理货图片"],
    [/preserve stock workbook layout and embed tally thumbnails/i, "PI 产品明细导入与粘贴增强币种、数量及金额识别"],
    [/公告.*(?:及|与)侧栏|公告变更归类与侧栏菜单换行/i, "修复公告变更归类和角色筛选"],
    [/公告.*(?:及|与)侧栏|公告变更归类与侧栏菜单换行/i, "修复左侧菜单换行"],
    [/split mixed announcement and sidebar release notes/i, "修复公告草稿对混合提交的角色筛选"],
    [/streamline supplier return lookup and reconciliation selection/i, "优化供应商退货送货单查找"],
    [/streamline supplier return lookup and reconciliation selection/i, "优化供应商对账明细批量选择"],
    [/simplify stock receipt row actions/i, "精简备货单回货记录的操作入口"],
    [/close supplier return and paid receipt correction workflows/i, "新增供应商退货登记及已付款回货来源更正流程"],
    [/return unauthorized status for PI amendment images/i, "修复 PI 变更图片的越权访问状态"],
    [/require direct evidence for AI lead acceptance and scoring/i, "修复 AI 获客评分缺少直接证据时的判定"],
    [/streamline supplier handoffs and release notices/i, "完善仓库与财务交接通知及公告摘要"],
    [/generate release notices beyond forty deployments/i, "公告生成不再受固定提交数量限制"],
    [/restore explicit supplier detail action/i, "供应商采购汇总恢复查看明细入口"],
    [/simplify supplier return lookup and date filtering/i, "优化供应商退货单据查找和日期快捷筛选"],
    [/verify supplier paper notes and align reconciliation drilldowns/i, "新增供应商纸单核对及对账明细查看"],
    [/filter supplier notes by check and payment status/i, "新增供应商送货单按核对状态和付款状态筛选"],
    [/show supplier note quantity and payable totals/i, "新增送货单回货数量与应付金额汇总"],
    [/reconcile supplier balances and split receipt sources/i, "新增供应商余额核对及分拆回货来源"],
    [/combine supplier paper amount and verification/i, "合并纸单金额录入与核对操作"],
    [/reconcile paper totals including supplier packaging/i, "修正纸单金额核对时包装费的计算口径"],
    [/clarify supplier paper mismatch filter/i, "明确纸单金额差异筛选口径"],
    [/correct shipped receipt sources with audit trail/i, "新增已交货代回货来源留痕更正"],
    [/restrict receipt source correction to warehouse roles/i, "限制回货来源更正仅由仓库角色操作"],
    [/allow receipt source correction before paper verification/i, "允许纸单核对前更正回货来源"],
    [/supplier payment reconciliation and remediation workflow/i, "修复供应商付款核对与异常处理流程"],
    [/batch supplier payments and admin-wide default scopes/i, "新增同供应商送货单批量付款登记"],
    [/quantity-based partial stock handoffs/i, "新增备货单按数量分批交货代"],
    [/unify receipt source entry and highlight PI change notes/i, "统一回货来源登记入口并突出 PI 变更说明"],
    [/split supplier receipts and consistent file upload controls/i, "支持按供应商和送货单拆分回货来源"],
    [/close supplier document and stock expense correction flows/i, "完善送货单凭证与备货费用的更正入口"],
    [/archive exact duplicate supplier paper photos/i, "合并相同送货单的重复纸单照片"],
    [/receipt price corrections across stock stages/i, "允许各备货阶段留痕更正采购价"],
    [/warehouse cost editing across active stock stages/i, "完善仓库最新成本价的跨阶段修改校验"],
    [/refresh performance after PI price correction/i, "修复 PI 销售价更正后的业绩刷新"],
    [/hide actual profit column without permission/i, "未授权用户不显示实际利润列"],
    [/stock expense entry form/i, "优化备货费用登记表单"],
    [/warehouse remediation queue/i, "优化备货单待补录清单"],
    [/supplier reconciliation drilldown and search/i, "优化供应商对账明细查看与搜索"],
    [/reconciliation filters and monthly date shortcuts/i, "优化供应商对账筛选与月份快捷选择"],
    [/supplier reconciliation and batch source attribution/i, "完善供应商对账与批量回货来源登记"],
    [/role-specific workspaces and urgent PI notices/i, "新增按角色展示工作台与紧急 PI 通知"],
    [/audit direct price corrections and highlight applied changes/i, "新增 PI 销售价直接更正留痕与变更标记"],
    [/global geography scopes and offline city index/i, "新增 AI 获客国家地区范围与离线城市索引"],
    [/bilingual multiselect geography tree/i, "新增 AI 获客双语地区多选"],
    [/resume failed verification from checkpoint/i, "修复 AI 获客校验中断后的断点续跑"],
    [/include discovery spend in task budget/i, "将 AI 获客发现阶段费用纳入任务预算"],
  ];
  const items = known.filter(([pattern]) => pattern.test(source)).map(([, summary]) => summary);
  const chinese = source.split(/[\n；;]+/)
    .map(line => line.split(/，并合并此发布批次/)[0].trim())
    .filter(line => /[\u3400-\u9fff]{4}/.test(line) && !/^(依据|统计周期|影响范围|co-authored)/i.test(line) && !/公告.*(?:及|与)侧栏/.test(line));
  return [...new Set([...chinese, ...items])];
}

export type ReleaseCategory = "ALL" | "FEATURE" | "BUG_FIX" | "OPTIMIZATION" | "MAINTENANCE" | "SECURITY" | "GENERAL";
export type ReleaseCommitCategory = Exclude<ReleaseCategory, "ALL">;

export const RELEASE_CATEGORIES: Record<ReleaseCategory, { label: string; title: string; icon: string }> = {
  ALL: { label: "全部类型", title: "正式发布变更摘要", icon: "📋" },
  FEATURE: { label: "功能新增", title: "功能新增与发布", icon: "✨" },
  BUG_FIX: { label: "问题修复", title: "问题修复与改进", icon: "🛠️" },
  OPTIMIZATION: { label: "功能优化", title: "功能优化升级", icon: "⚙️" },
  MAINTENANCE: { label: "系统维护", title: "系统维护通知", icon: "🔧" },
  SECURITY: { label: "安全通知", title: "系统安全更新", icon: "🛡️" },
  GENERAL: { label: "其他通知", title: "系统更新摘要", icon: "📢" },
};

const ROLE_PATHS: Array<{ roles: UserRole[]; pattern: RegExp }> = [
  { roles: ["ADMIN", "SUPERVISOR", "SALES", "ORDER_CLERK", "WAREHOUSE", "FINANCE"], pattern: /(^|\/)(dashboard|crm-dashboard|workbench)(\/|\.|$)/i },
  { roles: ["SALES", "SUPERVISOR", "ADMIN"], pattern: /(^|\/)(customers?|customer-[^/]*|followups?|ai-acquisition|ai-screening|sales\/performance)(\/|\.|$)/i },
  { roles: ["SALES", "SUPERVISOR", "ORDER_CLERK", "ADMIN"], pattern: /(^|\/)(orders?|order-[^/]*|pi|pi-[^/]*|components\/pi-)(\/|\.|$)/i },
  { roles: ["WAREHOUSE", "ORDER_CLERK", "ADMIN"], pattern: /(^|\/)(stock-orders?|stock-order-[^/]*|warehouse)(\/|\.|$)/i },
  { roles: ["WAREHOUSE", "FINANCE", "ADMIN"], pattern: /(^|\/)(suppliers?|supplier-[^/]*|supplier-reconciliation|reconciliation)(\/|\.|$)/i },
  { roles: ["SALES", "SUPERVISOR", "FINANCE", "ADMIN"], pattern: /(^|\/)(reports?|sales-performance|sales-reports|costs?|pi-exchange-rates|pi-payment-accounts)(\/|\.|$)/i },
  { roles: ["ADMIN"], pattern: /(^|\/)(settings|api\/admin|middleware|lib\/auth)(\/|\.|$)/i },
];

const ROLE_LABELS: Record<UserRole, string> = { ADMIN: "系统管理员", SUPERVISOR: "主管", SALES: "销售员", ORDER_CLERK: "跟单员", WAREHOUSE: "仓库员", FINANCE: "财务员" };
const GLOBAL_PATHS = [
  /^(app\/layout\.[^/]+|app\/globals?\.css)$/i,
  /^components\/ui\//i,
  /^lib\/notifications\//i,
  /^lib\/auth\//i,
];

const MODULE_PATHS: Array<{ label: string; roles: UserRole[]; pattern: RegExp }> = [
  { label: "客户与客户公海", roles: ["SALES", "SUPERVISOR", "ADMIN"], pattern: /(^|\/)(customers?|customer-[^/]*|followups?)(\/|\.|$)/i },
  { label: "工作台与数据总览", roles: ["ADMIN", "SUPERVISOR", "SALES", "ORDER_CLERK", "WAREHOUSE", "FINANCE"], pattern: /(^|\/)(dashboard|crm-dashboard|workbench)(\/|\.|$)/i },
  { label: "AI获客与筛选", roles: ["SALES", "SUPERVISOR", "ADMIN"], pattern: /(^|\/)(ai-acquisition|ai-screening)(\/|\.|$)/i },
  { label: "PI订单与订单变更", roles: ["SALES", "SUPERVISOR", "ORDER_CLERK", "ADMIN"], pattern: /(^|\/)(orders?|order-[^/]*|pi|pi-[^/]*)(\/|\.|$)|^components\/pi-[^/]+$/i },
  { label: "备货单与仓库", roles: ["WAREHOUSE", "ORDER_CLERK", "ADMIN"], pattern: /(^|\/)(stock-orders?|stock-order-[^/]*|warehouse)(\/|\.|$)/i },
  { label: "供应商与供应商对账", roles: ["WAREHOUSE", "FINANCE", "ADMIN"], pattern: /(^|\/)(suppliers?|supplier-[^/]*|reconciliation)(\/|\.|$)/i },
  { label: "业绩与报表", roles: ["SALES", "SUPERVISOR", "FINANCE", "ADMIN"], pattern: /(^|\/)(reports?|sales\/performance|sales-performance|sales-reports|costs?)(\/|\.|$)/i },
  { label: "通知与公告", roles: ["ADMIN", "SUPERVISOR", "SALES", "ORDER_CLERK", "WAREHOUSE", "FINANCE"], pattern: /(^|\/)(notifications?|notification-[^/]*|announcements?)(\/|\.|$)/i },
  { label: "系统设置与权限", roles: ["ADMIN"], pattern: /(^|\/)(settings|middleware|lib\/auth)(\/|\.|$)|^app\/api\/admin\/(users|roles|permissions)(\/|\.|$)/i },
  { label: "全局界面与基础配置", roles: ["ADMIN", "SUPERVISOR", "SALES", "ORDER_CLERK", "WAREHOUSE", "FINANCE"], pattern: /(^|\/)(app\/globals?\.css|components\/app-shell\.tsx|components\/ui|package\.json|next\.config\.[^/]+|tailwind\.config\.[^/]+|tsconfig\.json)$/i },
];

export function inferAffectedRoles(paths: string[]): UserRole[] | ["ALL"] {
  if (paths.some(path => GLOBAL_PATHS.some(pattern => pattern.test(path)))) return ["ALL"];
  const roles = new Set<UserRole>();
  for (const path of paths) {
    for (const rule of ROLE_PATHS) if (rule.pattern.test(path)) rule.roles.forEach(role => roles.add(role));
    for (const rule of MODULE_PATHS) if (rule.pattern.test(path)) rule.roles.forEach(role => roles.add(role));
  }
  return [...roles];
}

export function inferReleaseModules(paths: string[], selectedRoles?: UserRole[] | null): string[] {
  const modules = new Set<string>();
  for (const path of paths) for (const rule of MODULE_PATHS) {
    const visibleToSelectedRoles = !selectedRoles?.length || rule.roles.some(role => selectedRoles.includes(role));
    if (visibleToSelectedRoles && rule.pattern.test(path)) modules.add(rule.label);
  }
  return [...modules];
}

function moduleForChangeItem(item: string, availableModules: string[]): string {
  const rules: Array<[RegExp, string]> = [
    [/公告|通知|发布摘要|发布记录/, "通知与公告"],
    [/系统角色|功能权限|数据权限|身份校验/, "系统设置与权限"],
    [/登录|无权限页面|侧栏|菜单宽度|横向溢出|布局/, "全局界面与基础配置"],
    [/客户|公海/, "客户与客户公海"],
    [/工作台|数据加载/, "工作台与数据总览"],
    [/业绩|报表|预估毛利|实际利润/, "业绩与报表"],
    [/^PI|^新增 PI|^完善 PI|^修复 PI|^销售成本复核|^新增交货代/, "PI订单与订单变更"],
    [/^备货单/, "备货单与仓库"],
    [/供应商|送货单|对账/, "供应商与供应商对账"],
    [/备货|回货|仓库/, "备货单与仓库"],
    [/PI|订单|理货图片|销售成本复核|交货代/, "PI订单与订单变更"],
  ];
  const matched = rules.find(([pattern, label]) => pattern.test(item) && availableModules.includes(label));
  return matched?.[1] || availableModules[0] || "功能范围待核对";
}

function changeAffectsRoles(item: string, module: string, selectedRoles: UserRole[] | null): boolean {
  if (!selectedRoles?.length) return true;
  if (/实际利润/.test(item)) return selectedRoles.some(role => ["ADMIN", "SUPERVISOR", "FINANCE"].includes(role));
  // Editing and publishing announcements is an administrator action; receiving
  // a notice does not make changes to the admin composer relevant to recipients.
  if (module === "通知与公告" && /公告|发布摘要|发布记录|发布提交|变更类型筛选/.test(item)) {
    return selectedRoles.includes("ADMIN");
  }
  const rule = MODULE_PATHS.find(entry => entry.label === module);
  return !rule || rule.roles.some(role => selectedRoles.includes(role));
}

function categoryForChangeItem(item: string, fallback: ReleaseCommitCategory): ReleaseCommitCategory {
  if (/^(修复|纠正|更正)/.test(item)) return "BUG_FIX";
  if (/^(新增|增加|上线)/.test(item) || /支持(?:批量|上传|导入|多币种)/.test(item)) return "FEATURE";
  if (/^(优化|完善|提升|改进)/.test(item) || /增强|保留原有格式/.test(item)) return "OPTIMIZATION";
  return fallback;
}

function conciseReleaseItem(item: string): string {
  // Merge only the same task stated in different releases. Do not collapse
  // separate features merely because they share a module or supplier.
  if (/^(?:优化|完善|改进)供应商退货(?:送货单|单据)(?:查找|查询|筛选)$/.test(item)) return "优化供应商退货送货单查找";
  if (/^(?:优化|完善|改进)供应商对账明细(?:批量选择|多选)$/.test(item)) return "优化供应商对账明细批量选择";
  if (/^(?:精简|优化|完善)备货单回货记录(?:的)?操作入口$/.test(item)) return "精简备货单回货记录的操作入口";
  return item;
}

export function selectReleaseChanges(commits: ReleaseCommit[], selectedRoles: UserRole[] | null, selectedCategory: ReleaseCategory): ReleaseCommit[] {
  return commits.flatMap(commit => {
    if (!commit.files.some(file => /^(app|components|lib|supabase)\//.test(file))) return [];
    const modules = inferReleaseModules(commit.files);
    const items = commit.changeItems?.length ? commit.changeItems : extractVerifiedChangeItems(commit.message, commit.details);
    const changeItems = items.filter(item =>
      (selectedCategory === "ALL" || categoryForChangeItem(item, commit.category) === selectedCategory)
      && changeAffectsRoles(item, moduleForChangeItem(item, modules), selectedRoles));
    return changeItems.length ? [{ ...commit, changeItems }] : [];
  });
}

export function inferReleaseCategory(message: string): ReleaseCommitCategory {
  const value = message.toLowerCase();
  if (/(security|vulnerab|权限|安全|认证|鉴权)/i.test(value)) return "SECURITY";
  if (/^(fix|hotfix|bugfix)(\(|:|\s)|\bfix(es|ed)?\b|修复|纠正|更正/i.test(value)) return "BUG_FIX";
  if (/^(feat|feature)(\(|:|\s)|\badd(ed|s)?\b|新增|新建|增加/i.test(value)) return "FEATURE";
  if (/^(perf|refactor|style|improve|ui)(\(|:|\s)|优化|改进|重构|调整/i.test(value)) return "OPTIMIZATION";
  if (/deploy|release|maintenance|维护|升级|migration|迁移|build|ci\b/i.test(value)) return "MAINTENANCE";
  return "GENERAL";
}

export function explainEmptyReleaseMatch(deploymentsChecked: number, commitsChecked: number) {
  if (deploymentsChecked === 0) return "Vercel 项目记录中，所选时间范围内没有匹配到该 GitHub 仓库的 Production READY 部署，因此未生成公告草稿。请核对日期范围、Vercel 项目配置及部署目标。";
  if (commitsChecked === 0) return `已从 Vercel 核验 ${deploymentsChecked} 条 Production READY 部署，但没有找到可关联的 GitHub 提交，未生成公告草稿。请检查 GitHub 仓库配置及提交读取权限。`;
  return `已核验 ${deploymentsChecked} 条正式部署状态、关联 ${commitsChecked} 条 GitHub 提交，但没有提交符合当前角色与通知类型筛选；未生成公告草稿。请调整筛选条件。`;
}

export function explainFilteredReleaseMatch(commits: ReleaseCommit[], selectedRoles: UserRole[] | null, selectedCategory: ReleaseCategory): string {
  const eligible = selectReleaseChanges(commits, null, "ALL");
  if (!eligible.length) return `已核验 ${commits.length} 条正式发布提交，但提交说明没有足够明确、可提炼的业务变更；请核对发布依据后手动填写公告，系统不会编造内容。`;
  const categoryMatches = selectReleaseChanges(commits, null, selectedCategory);
  if (!categoryMatches.length) {
    const available = (Object.keys(RELEASE_CATEGORIES) as ReleaseCategory[])
      .filter(category => category !== "ALL" && selectReleaseChanges(commits, null, category).length)
      .map(category => RELEASE_CATEGORIES[category].label);
    return `已核验 ${commits.length} 条提交，其中 ${eligible.length} 条有可提炼变更，但所选“${RELEASE_CATEGORIES[selectedCategory].label}”没有匹配项。当前可选：${available.join("、") || "无"}；可改选“全部类型”查看。`;
  }
  if (selectedRoles?.length) return `已核验 ${commits.length} 条提交，其中 ${categoryMatches.length} 条符合通知类型，但不适用于所选接收角色；可改选“所有启用用户”核对变更，或调整角色。`;
  return explainEmptyReleaseMatch(commits.length, commits.length);
}

export function buildReleaseAnnouncement(commits: ReleaseCommit[], from: string, to: string, selectedRoles: UserRole[] | null, selectedCategory: ReleaseCategory) {
  const category = RELEASE_CATEGORIES[selectedCategory];
  const targeted = selectReleaseChanges(commits, selectedRoles, selectedCategory);
  if (!targeted.length) {
    return { title: `${category.icon} ${category.title}｜${from} 至 ${to}`, content: `${category.icon} ${category.label}\n📅 统计周期：${from} 至 ${to}\n👥 接收范围：${selectedRoles?.length ? selectedRoles.map(role => ROLE_LABELS[role]).join("、") : "所有启用用户"}\n\n该周期内未发现符合筛选条件、且已在 Vercel 正式环境成功部署的 GitHub 提交。` };
  }
  const grouped = new Map<string, string[]>();
  for (const commit of targeted) {
    const modules = inferReleaseModules(commit.files);
    const labels = modules.length ? modules : [commit.affectedRoles.includes("ALL") ? "全系统通用变更" : "功能范围待核对"];
    const items = commit.changeItems?.length ? commit.changeItems : extractVerifiedChangeItems(commit.message, commit.details);
    if (!items.length) throw new Error(`提交 ${commit.sha} 缺少可核实的中文变更说明，无法准确生成公告；请在发布记录中补充说明后重试。`);
    for (const item of items) {
      const label = moduleForChangeItem(item, labels);
      grouped.set(label, [...new Set([...(grouped.get(label) || []), conciseReleaseItem(item)])]);
    }
  }
  const moduleNames = [...grouped.keys()];
  const subject = moduleNames.slice(0, 3).join("、") + (moduleNames.length > 3 ? `等${moduleNames.length}个功能模块` : "");
  const title = `${category.icon} ${category.title}｜${subject}`.slice(0, 120);
  // The date and audience are already explicit in the composer and title. Keep
  // the published body focused on changes users can act on.
  const moduleIcons: Record<string, string> = {
    "客户与客户公海": "👥", "工作台与数据总览": "📊", "AI获客与筛选": "✨",
    "PI订单与订单变更": "📋", "备货单与仓库": "📦", "供应商与供应商对账": "🧾",
    "业绩与报表": "📈", "通知与公告": "🔔", "系统设置与权限": "🔐",
    "全局界面与基础配置": "🖥️",
  };
  const entries = [...grouped.entries()].flatMap(([module, items]) => [
    `${moduleIcons[module] || "•"} ${module}`,
    ...items.map(item => `• ${item}`),
  ]);
  const join = (selected: string[], truncated: boolean) => [
    ...selected,
    ...(truncated ? ["", "⚠️ 摘要已按长度限制收敛；如需查看全部改动，请缩小统计日期范围后重新生成。"] : []),
  ].join("\n");
  const selectedEntries: string[] = [];
  let truncated = false;
  for (const entry of entries) {
    selectedEntries.push(entry);
    if (join(selectedEntries, false).length > 4000) {
      selectedEntries.pop();
      truncated = true;
      break;
    }
  }
  if (truncated) {
    const notice = "⚠️ 摘要已按长度限制收敛；如需查看全部改动，请缩小统计日期范围后重新生成。";
    while (selectedEntries.length && join([...selectedEntries, notice], false).length > 4000) selectedEntries.pop();
    return { title, content: join(selectedEntries, true) };
  }
  return { title, content: join(selectedEntries, false) };
}
