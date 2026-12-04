import { canViewSubordinateData, isSubordinateDataPermission } from "./supervisor-data-scope.ts";

export const USER_ROLES = ["ADMIN", "SUPERVISOR", "SALES", "ORDER_CLERK", "WAREHOUSE", "FINANCE"] as const;
export const ACCOUNT_STATUSES = ["PENDING", "ACTIVE", "REJECTED", "DISABLED", "DEPARTED", "LOCKED"] as const;

export type BuiltinUserRole = (typeof USER_ROLES)[number];
export type UserRole = BuiltinUserRole | (string & {});
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export type PermissionGroup = "工作台" | "客户中心" | "AI获客与筛选" | "商品中心" | "销售管理" | "采购管理" | "财务管理" | "报表中心" | "通知中心" | "系统管理";

export type PermissionDefinition = {
  code: string;
  label: string;
  group: PermissionGroup;
  description: string;
  kind: "PAGE" | "ACTION" | "DATA";
  core?: boolean;
};

/**
 * 权限目录是前端按钮、服务端 API 和管理后台唯一共用的权限来源。
 * core 权限只能由系统管理员持有，避免把账号审核、授权和安全配置下放后形成提权闭环。
 */
export const PERMISSION_CATALOG: PermissionDefinition[] = [
  { code: "dashboard.view", label: "查看工作台", group: "工作台", description: "进入工作台并查看业务概览", kind: "PAGE" },
  { code: "dashboard.data_all", label: "查看全部工作台数据", group: "工作台", description: "可切换归属人并查看全部销售数据", kind: "DATA" },

  { code: "customers.view", label: "客户资料", group: "客户中心", description: "查看有权访问的客户详情；公海与我的客户列表分别授权", kind: "PAGE" },
  { code: "customers.pool.view", label: "客户公海", group: "客户中心", description: "进入客户公海并查看可认领客户", kind: "PAGE" },
  { code: "customers.mine.view", label: "我的客户", group: "客户中心", description: "进入我的客户并查看授权范围内的客户", kind: "PAGE" },
  { code: "customers.data_all", label: "查看全部客户数据", group: "客户中心", description: "可按归属人查看全部客户", kind: "DATA" },
  { code: "customers.create", label: "新增客户", group: "客户中心", description: "手动创建客户资料", kind: "ACTION" },
  { code: "customers.edit", label: "编辑客户", group: "客户中心", description: "编辑有权访问的客户基本资料", kind: "ACTION" },
  { code: "customers.delete", label: "删除客户", group: "客户中心", description: "单条或批量物理删除客户", kind: "ACTION" },
  { code: "customers.export", label: "导出客户", group: "客户中心", description: "导出当前查询范围的客户数据", kind: "ACTION" },
  { code: "customers.pool.export", label: "导出客户公海", group: "客户中心", description: "导出客户公海当前筛选结果；他人已认领客户的私有资料仍按查看权限脱敏", kind: "ACTION" },
  { code: "customers.batch_edit", label: "批量维护客户", group: "客户中心", description: "执行系统明确支持的非阶段批量维护操作；客户阶段只能单条修改", kind: "ACTION" },
    { code: "customers.release", label: "释放客户", group: "客户中心", description: "释放客户到公海；系统管理员可操作任意归属客户", kind: "ACTION" },
  { code: "customers.claim", label: "认领公海客户", group: "客户中心", description: "凭真实联系记录认领尚未归属的公海客户", kind: "ACTION" },
  { code: "customers.renew", label: "客户保护续期", group: "客户中心", description: "为本人仍持有且处于宽限期的客户续期45天", kind: "ACTION" },
  { code: "customers.renew.review", label: "审核下属续期", group: "客户中心", description: "审核直属销售员第三次及之后的保护续期", kind: "ACTION" },
  { code: "customers.assign", label: "分配公海客户", group: "客户中心", description: "仅分配尚未认领或离职待分配客户", kind: "ACTION", core: true },
  { code: "customers.handover", label: "离职客户交接", group: "客户中心", description: "将停用或离职账号的客户整批释放或交接", kind: "ACTION", core: true },
  { code: "customers.ai_evidence_view", label: "查看AI分析依据", group: "客户中心", description: "查看有权访问客户的AI完整分析依据；默认仅管理员开启", kind: "ACTION" },

  { code: "imports.view", label: "客户导入", group: "客户中心", description: "进入客户导入并查看导入批次", kind: "PAGE" },
  { code: "imports.create", label: "执行数据导入", group: "客户中心", description: "预览并提交客户文件导入", kind: "ACTION" },
  { code: "imports.data_all", label: "查看全部导入记录", group: "客户中心", description: "查看所有归属人的导入批次", kind: "DATA" },

  // AI 获客与 AI 筛选是两个独立的业务闭环。每一项获客权限都归属此页面，
  // 因此前端可见性、接口鉴权和用户权限中心使用同一套权限代码。
  { code: "ai.acquisition.view", label: "AI获客", group: "AI获客与筛选", description: "进入AI获客任务、结果与核验明细", kind: "PAGE", core: true },
  { code: "ai.acquisition.data_all", label: "查看全部AI获客数据", group: "AI获客与筛选", description: "查看本部门授权范围内其他创建人的获客任务、候选结果与费用明细", kind: "DATA" },
  { code: "ai.acquisition.create", label: "创建AI获客任务", group: "AI获客与筛选", description: "按目标国家、行业和关键词创建获客任务", kind: "ACTION" },
  { code: "ai.acquisition.control", label: "控制AI获客任务", group: "AI获客与筛选", description: "暂停、继续、取消或重试本人有权管理的获客任务", kind: "ACTION" },
  { code: "ai.acquisition.evidence.view", label: "查看AI获客依据", group: "AI获客与筛选", description: "查看目标匹配、在营状态、联系信息与来源页面的核验依据", kind: "ACTION" },
  { code: "ai.acquisition.usage.view", label: "查看AI获客用量与费用", group: "AI获客与筛选", description: "查看获客调用量、免费额度使用和可核对的费用明细", kind: "ACTION" },
  { code: "ai.acquisition.settings.manage", label: "管理AI获客规则与费用控制", group: "AI获客与筛选", description: "配置支持国家、质量准入门槛、标准模式免费渠道和智能模式费用上限", kind: "ACTION", core: true },
  { code: "ai.tasks.view", label: "AI筛选", group: "AI获客与筛选", description: "进入AI筛选并查看任务详情", kind: "PAGE", core: true },
  { code: "ai.data_all", label: "查看授权范围内AI筛选数据", group: "AI获客与筛选", description: "可按授权范围内的归属人查看任务与结果", kind: "DATA" },
  { code: "ai.tasks.create", label: "创建AI筛选任务", group: "AI获客与筛选", description: "选择客户并创建筛选任务", kind: "ACTION" },
  { code: "ai.tasks.control", label: "控制AI筛选任务", group: "AI获客与筛选", description: "停止、继续、取消或重试任务", kind: "ACTION" },
  { code: "ai.tasks.delete", label: "删除AI筛选任务", group: "AI获客与筛选", description: "删除本人有权管理的任务", kind: "ACTION" },
  { code: "ai.results.view", label: "查看AI结果与依据", group: "AI获客与筛选", description: "查看任务报告、客户结果和分析依据", kind: "ACTION" },
  { code: "ai.results.review", label: "复核AI分析结果", group: "AI获客与筛选", description: "人工修正目标判断、等级和评分", kind: "ACTION" },
  { code: "ai.usage.view", label: "查看AI筛选用量与费用", group: "AI获客与筛选", description: "进入AI筛选用量页面；默认仅系统管理员开启，可由管理员按角色或用户授权", kind: "ACTION" },
  { code: "ai.usage.view_all", label: "查看授权范围内AI用量", group: "AI获客与筛选", description: "查看授权范围内归属人的AI用量与费用", kind: "DATA" },
  { code: "ai.cost_summary.view", label: "查看AI历史成本总览", group: "AI获客与筛选", description: "查看系统全历史分析次数及第三方API成本汇总；默认仅系统管理员开启", kind: "ACTION" },
  { code: "ai.settings.manage", label: "管理AI筛选设置", group: "AI获客与筛选", description: "配置付费渠道、日周月硬性上限和单客户调用限制；默认仅系统管理员开启", kind: "ACTION" },

  { code: "followups.view", label: "跟进管理", group: "客户中心", description: "进入跟进管理并查看计划", kind: "PAGE" },
  { code: "followups.data_all", label: "查看全部跟进数据", group: "客户中心", description: "可按归属人查看全部跟进记录", kind: "DATA" },
  { code: "followups.create", label: "新增跟进记录", group: "客户中心", description: "为有权访问的客户新增跟进", kind: "ACTION" },
  { code: "followups.edit", label: "修改本人跟进记录", group: "客户中心", description: "修改本人创建的跟进内容与附件", kind: "ACTION" },
  { code: "followups.export", label: "导出跟进记录", group: "客户中心", description: "导出当前筛选范围内的跟进记录", kind: "ACTION" },

  { code: "products.view", label: "商品资料", group: "商品中心", description: "进入商品资料并搜索可报价SKU", kind: "PAGE" },
  { code: "products.categories.view", label: "商品分类", group: "商品中心", description: "进入商品分类页面并查看分类状态", kind: "PAGE" },
  { code: "products.categories.manage", label: "维护商品分类", group: "商品中心", description: "新增、编辑、启用或停用商品分类", kind: "ACTION" },
  { code: "products.manage", label: "维护商品资料", group: "商品中心", description: "新增、编辑、启用或停用商品主档", kind: "ACTION" },
  { code: "pricebooks.view", label: "产品价格表", group: "商品中心", description: "进入产品价格表并查看有效销售参考价", kind: "PAGE" },
  { code: "pricebooks.rules.view", label: "销售报价设置", group: "商品中心", description: "查看内部报价汇率、加价率和最低毛利规则", kind: "PAGE", core: true },
  { code: "pricebooks.sales.view", label: "查看销售参考价", group: "商品中心", description: "查看已发布美元销售参考价；不包含采购成本和利润底线", kind: "DATA" },
  { code: "pricebooks.cost.total.view", label: "查看完整成本合计", group: "商品中心", description: "仅查看采购、包装和其他费用合计，不显示成本拆分和来源", kind: "DATA" },
  { code: "pricebooks.cost.view", label: "查看采购成本", group: "商品中心", description: "查看人民币采购价、包装费、其他成本及其来源；销售员默认不可见", kind: "DATA" },
  { code: "pricebooks.manage", label: "维护产品价格", group: "商品中心", description: "新增、调整或停用产品价格版本", kind: "ACTION", core: true },
  { code: "pricebooks.import", label: "导入产品报价表", group: "商品中心", description: "上传并预览商品资料或系统 SKU 调价文件，处理来源歧义和异常行", kind: "ACTION", core: true },
  { code: "pricebooks.publish", label: "发布产品价格表", group: "商品中心", description: "发布已核准商品及价格，或确认按系统 SKU 匹配的整批调价；未核准内容继续隔离", kind: "ACTION", core: true },
  { code: "pricebooks.rules.manage", label: "维护销售报价规则", group: "商品中心", description: "维护报价汇率、加价率、最低毛利和商品或分类覆盖规则", kind: "ACTION", core: true },

  { code: "quotes.view", label: "报价单", group: "销售管理", description: "查看权限范围内的报价单", kind: "PAGE" },
  { code: "quotes.data_all", label: "查看全部报价", group: "销售管理", description: "可按归属人只读查看全部报价", kind: "DATA" },
  { code: "quotes.create", label: "创建报价单", group: "销售管理", description: "为本人客户创建报价单", kind: "ACTION" },
  { code: "quotes.edit", label: "编辑本人报价", group: "销售管理", description: "编辑本人尚未确认的报价单", kind: "ACTION" },
  { code: "quotes.confirm", label: "确认本人报价", group: "销售管理", description: "记录客户确认并创建销售订单和待完善备货单", kind: "ACTION" },
  { code: "quotes.export", label: "导出报价单", group: "销售管理", description: "按标准PI模板导出报价Excel", kind: "ACTION" },
  { code: "quotes.cancel", label: "取消本人报价", group: "销售管理", description: "取消本人未确认的报价单", kind: "ACTION" },

  { code: "orders.view", label: "PI订单", group: "销售管理", description: "查看PI订单和历史销售订单", kind: "PAGE" },
  { code: "orders.preview", label: "预览PI单据", group: "销售管理", description: "打开PI单据预览页面；正式单据的导出仍需导出权限", kind: "ACTION" },
  { code: "orders.create", label: "创建PI订单", group: "销售管理", description: "销售员和主管为本人客户创建PI；跟单员可为任意在职销售员或主管的客户创建并提交PI", kind: "ACTION" },
  { code: "orders.import", label: "导入PI订单", group: "销售管理", description: "将Excel客户PI保存为本人待补全导入草稿，核对后再创建PI订单", kind: "ACTION" },
  { code: "orders.data_all", label: "查看全部销售订单", group: "销售管理", description: "管理员和获授权财务员可查看全部 PI；主管还需单独开启下属数据开关，且仅能只读查看下属订单", kind: "DATA" },
  { code: "orders.edit", label: "修改本人订单", group: "销售管理", description: "修改本人PI草稿或历史订单说明", kind: "ACTION" },
  { code: "orders.cost_review", label: "复核本人创建PI的销售成本", group: "销售管理", description: "整单交货代后，仅创建该PI的销售员、主管或跟单员可逐项修正销售预估成本；不显示实际采购价", kind: "ACTION" },
  { code: "orders.delete_draft", label: "删除未提交PI草稿", group: "销售管理", description: "仅有授权且属于本人创建范围、从未提交仓库的PI草稿可删除；已提交历史不可删除", kind: "ACTION" },
  { code: "orders.delete_cancelled", label: "删除已取消PI", group: "销售管理", description: "默认仅管理员；可授权给角色或用户。只从PI列表移除，备货及审计记录保留", kind: "ACTION" },
  { code: "orders.cancel", label: "取消本人订单", group: "销售管理", description: "仅有授权且属于本人可操作范围的未结束订单可取消，并填写原因联动备货单", kind: "ACTION" },
  { code: "orders.export", label: "导出销售订单", group: "销售管理", description: "导出允许范围内的订单明细", kind: "ACTION" },

  { code: "stock.view", label: "备货单", group: "采购管理", description: "查看允许范围内的采购备货单", kind: "PAGE" },
  { code: "suppliers.view", label: "供应商档案", group: "采购管理", description: "查看供应商档案；仓库仅获取可选代码", kind: "PAGE" },
  { code: "suppliers.manage", label: "维护供应商档案", group: "采购管理", description: "新增、修改和停用供应商档案", kind: "ACTION" },
  { code: "suppliers.returns.view", label: "供应商退货", group: "采购管理", description: "查看供应商送货单的退货登记及状态", kind: "PAGE" },
  { code: "suppliers.returns.manage", label: "登记与更正实物退货", group: "采购管理", description: "仓库登记退货、撤回未确认记录及申请冲正", kind: "ACTION" },
  { code: "suppliers.returns.credit", label: "确认退货货款", group: "财务管理", description: "财务确认退货扣款、标记争议及审核冲正", kind: "ACTION" },
  { code: "supplier.reconciliation.view", label: "供应商对账", group: "财务管理", description: "按供应商和日期核对送货单、PI分配及应付款", kind: "PAGE" },
  { code: "supplier.reconciliation.manage", label: "登记供应商付款", group: "财务管理", description: "按已核对的送货单登记不可删除的付款流水", kind: "ACTION" },
  { code: "supplier.documents.void", label: "作废符合条件的错误送货单", group: "财务管理", description: "在供应商对账中作废无有效回货、付款或下游关联的录错单据；管理员和财务默认可操作", kind: "ACTION" },
  { code: "stock.preview", label: "预览备货单", group: "采购管理", description: "打开备货单预览页面；正式单据的导出仍需导出权限", kind: "ACTION" },
  { code: "stock.data_all", label: "查看全部备货单", group: "采购管理", description: "按归属人查看全部采购备货进度", kind: "DATA" },
  { code: "stock.update", label: "更新备货状态", group: "采购管理", description: "采购备货人员更新备货状态与备注", kind: "ACTION" },
  { code: "stock.procurement.edit", label: "确认实际采购价", group: "采购管理", description: "指定采购人员核实并维护备货单实际采购单价；可与备货状态权限分别授权", kind: "ACTION" },
  { code: "stock.actual_cost.edit", label: "核实仓库最新成本价", group: "采购管理", description: "仓库按最新报价核实成本价；与真实采购价分离，销售只读", kind: "ACTION" },
  { code: "supplier.documents.view", label: "送货单凭证与待补清单", group: "采购管理", description: "查看关联送货单号与纸单影像；销售员和制单员始终禁止", kind: "PAGE" },
  { code: "supplier.documents.manage", label: "补录供应商送货单凭证", group: "采购管理", description: "仓库登记后补录真实纸单号与上传影像；须同时有查看凭证权限", kind: "ACTION" },
  { code: "stock.prepare", label: "完善备货信息", group: "采购管理", description: "仓库员完善历史报价产生的备货草稿；PI明细由销售在PI订单中修改", kind: "ACTION" },
  { code: "stock.submit", label: "确认备货草稿", group: "采购管理", description: "仓库员确认历史报价产生的备货草稿；PI由销售确认后自动提交", kind: "ACTION" },
  { code: "stock.export", label: "导出备货单", group: "采购管理", description: "导出有权查看的正式备货单（Excel、PDF、打印）", kind: "ACTION" },

  { code: "finance.ledger.view", label: "订单核算", group: "财务管理", description: "查看PI回款、财务费用和最新成本口径应计提成金额；纯利另行授权", kind: "PAGE" },
  { code: "finance.ledger.data_all", label: "查看全部PI订单核算", group: "财务管理", description: "查看全部PI的回款、费用汇总与流水，并按所属销售员筛选；未授权时仅查看本人负责的PI", kind: "DATA" },
  { code: "finance.receipts.manage", label: "登记客户回款", group: "财务管理", description: "登记多次客户回款及冲正流水", kind: "ACTION" },
  { code: "finance.shipment_release.manage", label: "确认财务例外放行", group: "财务管理", description: "核实有效部分回款后直接放行或撤销，保留原因和操作留痕，不改变应收与回款", kind: "ACTION" },
  { code: "finance.expenses.manage", label: "登记财务费用与调整提成", group: "财务管理", description: "登记国际物流、报销费用与冲正流水，并留痕调整应计提成金额", kind: "ACTION" },
  { code: "finance.net_profit.view", label: "查看实际纯利", group: "财务管理", description: "查看按实际采购成本及整单费用核算的纯利；默认仅管理员，可单独授权", kind: "DATA" },
  { code: "pi.rates.view", label: "汇率设置", group: "财务管理", description: "查看PI参考汇率和业务汇率规则", kind: "PAGE" },
  { code: "pi.rates.manage", label: "维护汇率规则", group: "财务管理", description: "维护PI业务汇率规则和手工参考价", kind: "ACTION" },
  { code: "pi.accounts.view", label: "收款账户", group: "财务管理", description: "查看全部PI收款账户及启停状态", kind: "PAGE" },
  { code: "pi.accounts.manage", label: "维护收款账户", group: "财务管理", description: "新增、编辑及启停PI收款账户", kind: "ACTION" },

  { code: "reports.view", label: "查看报表中心", group: "报表中心", description: "进入报表中心查看统计数据", kind: "PAGE" },
  { code: "sales.performance.view", label: "业绩分析", group: "销售管理", description: "进入业绩分析查看已确认 PI 的销售走势、客户与产品表现", kind: "PAGE" },
  { code: "sales.performance.data_all", label: "查看团队业绩", group: "销售管理", description: "在业务授权范围内切换归属人并查看团队业绩", kind: "DATA" },
  { code: "sales.performance.actual_profit.view", label: "旧版业绩纯利权限", group: "财务管理", description: "已由查看实际纯利权限替代", kind: "DATA" },
  { code: "reports.data_all", label: "查看全部报表数据", group: "报表中心", description: "可按归属人查看全部销售报表", kind: "DATA" },
  { code: "reports.actual_profit.view", label: "旧版报表纯利权限", group: "财务管理", description: "已由查看实际纯利权限替代", kind: "DATA" },
  { code: "reports.export", label: "导出报表", group: "报表中心", description: "导出允许范围内的报表", kind: "ACTION" },

  { code: "costs.view", label: "费用中心", group: "系统管理", description: "查看全部第三方API费用及明细；默认仅管理员开启", kind: "PAGE" },
  { code: "costs.export", label: "导出费用明细", group: "系统管理", description: "导出统一API费用台账", kind: "ACTION" },

  { code: "notifications.view", label: "查看通知中心", group: "通知中心", description: "查看并处理发送给本人的业务通知", kind: "PAGE" },

  { code: "system.users.view", label: "查看用户管理", group: "系统管理", description: "查看账号与审核状态", kind: "PAGE", core: true },
  { code: "system.users.manage", label: "管理用户账号", group: "系统管理", description: "审核、启停、改角色、重置密码", kind: "ACTION", core: true },
  { code: "system.roles.view", label: "查看权限配置", group: "系统管理", description: "查看角色与用户权限", kind: "PAGE", core: true },
  { code: "system.roles.manage", label: "配置角色与用户权限", group: "系统管理", description: "调整角色默认权限和用户覆盖权限", kind: "ACTION", core: true },
  { code: "system.audit.view", label: "查看操作日志", group: "系统管理", description: "查看本人产生的系统关键操作记录；系统管理员可切换操作人", kind: "PAGE" },
  { code: "system.notifications.view", label: "管理公告与通知策略", group: "通知中心", description: "仅管理员配置通知方式并向全部用户或指定角色发布公告", kind: "ACTION", core: true },
  { code: "system.security.view", label: "查看安全设置", group: "系统管理", description: "只读查看登录与密码安全策略", kind: "PAGE" },
  { code: "system.security.manage", label: "修改安全设置", group: "系统管理", description: "修改登录锁定与临时密码策略", kind: "ACTION", core: true },
];

export const PERMISSION_CODES = new Set(PERMISSION_CATALOG.map((item) => item.code));
export const CORE_PERMISSION_CODES = new Set(PERMISSION_CATALOG.filter((item) => item.core).map((item) => item.code));

// Historical quote documents remain readable through legacy routes, but the
// retired module is not an assignable menu in the current PI-first workflow.
export function isRetiredPermission(code: string) {
  return code.startsWith("quotes.") || code === "sales.performance.actual_profit.view" || code === "reports.actual_profit.view";
}

export function isKnownPermission(code: string) {
  return PERMISSION_CODES.has(code);
}

/**
 * Every data/action permission belongs to one visible page. Keeping this map
 * beside the catalog makes the permission tree and server-side enforcement
 * use the same hierarchy as the current sidebar.
 */
export function permissionPageCode(code: string) {
  if (code.endsWith(".view") && PERMISSION_CATALOG.some((item) => item.code === code && item.kind === "PAGE")) return code;
  if (code.startsWith("dashboard.")) return "dashboard.view";
  if (code.startsWith("customers.pool.")) return "customers.pool.view";
  if (code.startsWith("customers.mine.")) return "customers.mine.view";
  if (code === "customers.claim" || code === "customers.assign") return "customers.pool.view";
  if (["customers.create", "customers.edit", "customers.delete", "customers.export", "customers.batch_edit", "customers.release", "customers.renew", "customers.renew.review", "customers.data_all"].includes(code)) return "customers.mine.view";
  if (code.startsWith("customers.")) return "customers.view";
  if (code.startsWith("imports.")) return "imports.view";
  if (code.startsWith("ai.acquisition.")) return "ai.acquisition.view";
  if (code.startsWith("ai.")) return "ai.tasks.view";
  if (code.startsWith("followups.")) return "followups.view";
  if (code.startsWith("products.categories.")) return "products.categories.view";
  if (code.startsWith("products.")) return "products.view";
  if (code.startsWith("pricebooks.rules.")) return "pricebooks.rules.view";
  if (code.startsWith("pricebooks.")) return "pricebooks.view";
  if (code.startsWith("quotes.")) return "quotes.view";
  if (code.startsWith("orders.")) return "orders.view";
  if (code.startsWith("stock.")) return "stock.view";
  if (code === "supplier.documents.void") return "supplier.reconciliation.view";
  if (code === "supplier.documents.manage") return "supplier.documents.view";
  if (code.startsWith("suppliers.returns.")) return "suppliers.returns.view";
  if (code.startsWith("suppliers.")) return "suppliers.view";
  if (code.startsWith("supplier.reconciliation.")) return "supplier.reconciliation.view";
  if (code.startsWith("finance.")) return "finance.ledger.view";
  if (code.startsWith("pi.rates.")) return "pi.rates.view";
  if (code.startsWith("pi.accounts.")) return "pi.accounts.view";
  if (code.startsWith("reports.")) return "reports.view";
  if (code.startsWith("sales.performance.")) return "sales.performance.view";
  if (code.startsWith("costs.")) return "costs.view";
  if (code.startsWith("notifications.")) return "notifications.view";
  if (code.startsWith("system.users.")) return "system.users.view";
  if (code.startsWith("system.roles.")) return "system.roles.view";
  if (code.startsWith("system.audit.")) return "system.audit.view";
  if (code.startsWith("system.notifications.")) return "notifications.view";
  if (code.startsWith("system.security.")) return "system.security.view";
  return code;
}

export function supplierGrantForbidden(role: string, permission: string) {
  if (permission === "stock.actual_cost.edit" && role !== "WAREHOUSE" && role !== "ADMIN") return true;
  // Supplier returns have dedicated page/manage/credit permissions and may be
  // explicitly delegated by an administrator. Other supplier financial and
  // procurement permissions remain blocked for sales and clerical roles.
  if (permission.startsWith("suppliers.returns.")) return false;
  return (role === "SALES" || role === "ORDER_CLERK")
    && (permission.startsWith("supplier.") || permission.startsWith("suppliers.")
      || permission === "sales.performance.actual_profit.view" || permission === "reports.actual_profit.view");
}

export type PermissionAccount = {
  role: UserRole;
  permissions: string[];
  supervisor_can_view_subordinates?: boolean;
  supervisor_can_view_customers?: boolean;
};

/** The same decision is used by server handlers and the role regression matrix. */
export function evaluatePermission(account: PermissionAccount, permission: string) {
  if (account.role === "ADMIN") return true;
  if (supplierGrantForbidden(account.role, permission)) return false;
  // My Customers has a separate, explicit per-user grant. A role default or
  // the general supervisor switch must never expose subordinate customers.
  if (account.role === "SUPERVISOR" && permission === "customers.data_all"
    && !account.supervisor_can_view_customers) return false;
  if (account.role === "SUPERVISOR" && !canViewSubordinateData(account)
    && isSubordinateDataPermission(permission) && permission !== "customers.data_all") return false;
  const pagePermission = permissionPageCode(permission);
  if (CORE_PERMISSION_CODES.has(permission) || CORE_PERMISSION_CODES.has(pagePermission)) return false;
  if (!account.permissions.includes(permission)) return false;
  // Customer lists are independent menu permissions, but both still require
  // the shared customer-detail access gate used by the layout and RLS.
  if (permission !== "customers.view" && permission.startsWith("customers.")
    && !account.permissions.includes("customers.view")) return false;
  return pagePermission === permission || account.permissions.includes(pagePermission);
}

export type UserProfile = {
  id: string;
  role: UserRole;
  status: AccountStatus;
  department_id?: string | null;
};

export function canManageAll(role: UserRole) {
  return role === "ADMIN" || role === "SUPERVISOR";
}

export function canManageDepartment(profile: UserProfile, departmentId: string | null) {
  void departmentId;
  return canManageAll(profile.role);
}

export function canAccessCustomer(
  profile: UserProfile,
  customer: { owner_id: string | null; department_id: string | null; status: string },
) {
  if (canManageAll(profile.role)) return true;
  return customer.owner_id === profile.id || customer.status === "UNCLAIMED" || customer.status === "RELEASED";
}

export const ROLE_LABELS: Record<BuiltinUserRole, string> & Record<string, string> = {
  ADMIN: "系统管理员",
  SUPERVISOR: "主管",
  SALES: "销售员",
  ORDER_CLERK: "跟单员",
  WAREHOUSE: "仓库员",
  FINANCE: "财务员",
};

export function isOrderClerkForbiddenPermission(permission: string) {
  // Legacy UI call sites still consult this predicate. All ordinary grants now
  // flow through the same catalog and page/action checks as other roles.
  void permission;
  return false;
}

export const STATUS_LABELS: Record<AccountStatus, string> = {
  PENDING: "待审核",
  ACTIVE: "已启用",
  REJECTED: "已拒绝",
  DISABLED: "已停用",
  DEPARTED: "已离职",
  LOCKED: "已锁定",
};

export function normalizeRole(value: unknown): UserRole {
  const role = String(value || "").toUpperCase();
  if (role === "MANAGER") return "SUPERVISOR";
  if (/^[A-Z][A-Z0-9_]{1,39}$/.test(role)) return role;
  throw new Error("UNKNOWN_ROLE");
}

export function normalizeStatus(value: unknown): AccountStatus {
  const status = String(value || "PENDING").toUpperCase();
  return ACCOUNT_STATUSES.includes(status as AccountStatus) ? status as AccountStatus : "PENDING";
}

