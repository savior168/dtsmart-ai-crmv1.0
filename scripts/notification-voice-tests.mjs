import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { notificationVoiceText } from "../lib/notification-voice.ts";
import { announcementTone, notificationDisplayContent, notificationToastSessionKey, notificationToastStorageKey, notificationToastSummary, shouldShowNotificationToast } from "../lib/notification-toast.ts";
import { defaultNotificationPolicy, isUrgentOperationalNotice, isUrgentWarehousePiChange, notificationPolicyType, requiresBusinessAction, requiresManualNotificationDismissal, URGENT_STOCK_NOTICE_TITLES } from "../lib/notification-policy.ts";

assert.match(notificationVoiceText({ type: "FOLLOWUP_DUE", content: "Call buyer" }), /跟进提醒/);
assert.equal(defaultNotificationPolicy("FOLLOWUP_DUE").voice_enabled, false);
assert.equal(defaultNotificationPolicy("FOLLOWUP_DUE").popup_enabled, false);
assert.equal(defaultNotificationPolicy("STOCK_ORDER_CREATED").popup_enabled, true);
assert.equal(defaultNotificationPolicy("PI_CHANGE_REQUESTED").popup_enabled, true);
assert.equal(defaultNotificationPolicy("PI_CHANGE_REQUESTED").voice_enabled, true);
assert.equal(defaultNotificationPolicy("SUPPLIER_FINANCE_REVIEW").popup_enabled, true);
assert.equal(defaultNotificationPolicy("SUPPLIER_FINANCE_REVIEW").voice_enabled, false);
assert.equal(defaultNotificationPolicy("SUPPLIER_WAREHOUSE_RESULT").popup_enabled, false);
assert.equal(requiresBusinessAction({ type: "SUPPLIER_FINANCE_REVIEW", action_status: "PENDING" }), true);
assert.equal(requiresBusinessAction({ type: "SUPPLIER_FINANCE_REVIEW", action_status: "RESOLVED" }), false);
assert.match(notificationVoiceText({ type: "SUPPLIER_FINANCE_REVIEW" }), /待财务核对/);
assert.match(notificationVoiceText({ type: "SUPPLIER_WAREHOUSE_RESULT" }), /处理结果/);
assert.equal(isUrgentWarehousePiChange({ type: "PI_CHANGE_REQUESTED" }, "WAREHOUSE"), true);
assert.equal(isUrgentWarehousePiChange({ type: "PI_CHANGE_REQUESTED" }, "SALES"), false);
assert.equal(requiresManualNotificationDismissal({ type: "PI_CHANGE_REQUESTED" }, "WAREHOUSE"), true);
assert.equal(requiresManualNotificationDismissal({ type: "STOCK_STATUS_CHANGED", title: "备货异常已更新" }, "SALES"), true);
assert.equal(requiresManualNotificationDismissal({ type: "STOCK_STATUS_CHANGED", title: "备货状态已更新", content: "缺货异常" }, "ORDER_CLERK"), true);
assert.equal(requiresManualNotificationDismissal({ type: "STOCK_STATUS_CHANGED", title: "备货状态已更新", content: "已备齐" }, "SALES"), false);
assert.equal(isUrgentOperationalNotice({ type: "PI_CHANGE_REQUESTED", action_status: "PENDING" }), true);
assert.equal(isUrgentOperationalNotice({ type: "PI_CHANGE_REQUESTED", action_status: "RESOLVED" }), false, "仓库已确认或驳回后不得继续弹待办");
assert.equal(isUrgentOperationalNotice({ type: "PI_CHANGE_REJECTED" }), true);
assert.equal(isUrgentOperationalNotice({ type: "PI_CHANGE_APPLIED" }), false);
for (const title of URGENT_STOCK_NOTICE_TITLES) assert.equal(isUrgentOperationalNotice({ type: "STOCK_STATUS_CHANGED", title }), true);
assert.equal(isUrgentOperationalNotice({ type: "STOCK_STATUS_CHANGED", title: "备货进度已更新" }), false);
for (const [title, tone, manual] of [
  ["系统维护预告｜PI订单", "information", false],
  ["系统维护中｜PI订单", "warning", true],
  ["服务暂停通知｜PI订单", "critical", true],
  ["系统故障通知｜PI订单", "critical", true],
  ["服务恢复通知｜PI订单", "success", false],
  ["📋 正式发布变更摘要", "information", false],
]) {
  const notice = { type: "SYSTEM_ANNOUNCEMENT", title };
  assert.equal(announcementTone(notice), tone);
  assert.equal(requiresManualNotificationDismissal(notice, "SALES"), manual);
}
assert.match(notificationToastSummary({ type: "SYSTEM_ANNOUNCEMENT", title: "系统维护中", content: "请先保存正在编辑的单据" }), /请先保存/);
assert.equal(defaultNotificationPolicy("STOCK_PROGRESS_ROUTINE").popup_enabled, false);
assert.equal(notificationPolicyType({ type: "STOCK_STATUS_CHANGED", title: "备货进度已更新" }), "STOCK_PROGRESS_ROUTINE");
assert.equal(notificationPolicyType({ type: "STOCK_STATUS_CHANGED", title: "备货异常已更新" }), "STOCK_STATUS_CHANGED");
assert.equal(defaultNotificationPolicy("UNKNOWN").popup_enabled, false);
assert.match(notificationVoiceText({ type: "SYSTEM_ANNOUNCEMENT" }), /系统公告/);
assert.equal(notificationVoiceText({ type: "FOLLOWUP_REQUIRED", content: "客户待跟进" }), null);
assert.equal(notificationVoiceText({ type: "CUSTOMER_FOLLOWUP_STATUS", content: "待跟进" }), null);
assert.equal(notificationVoiceText({ type: "UNKNOWN", content: "待处理" }), null);
assert.match(notificationVoiceText({ type: "STOCK_STATUS_CHANGED", content: "备货状态已更新为备货中" }), /新进度/);
assert.match(notificationVoiceText({ type: "STOCK_STATUS_CHANGED", content: "备货状态已更新为已回货" }), /新进度/);
assert.match(notificationVoiceText({ type: "STOCK_STATUS_CHANGED", content: "备货状态已更新为理货中" }), /新进度/);
assert.equal(notificationVoiceText({ type: "STOCK_STATUS_CHANGED", content: "订单已取消，备注中提到已发货" }), null);
assert.match(notificationVoiceText({ type: "STOCK_STATUS_CHANGED", content: "订单 D-1 的备货状态已更新为备货中：请问何时已发货？" }), /新进度/);
assert.match(notificationVoiceText({ type: "STOCK_STATUS_CHANGED", content: "Jamie 更新订单 D60058756：第5项回货0→10；" }), /D60058756/);
assert.match(notificationVoiceText({ type: "REGISTRATION_REVIEW" }), /账户审核/);
assert.match(notificationVoiceText({ type: "STOCK_ORDER_CREATED", content: "PI订单 WH-001 已提交仓库" }), /WH-001/);
assert.match(notificationVoiceText({ type: "STOCK_ORDER_CREATED", content: "Xavia：为 Eva 提交订单 D60058756 的备货单，请及时安排备货。" }), /Xavia.*Eva.*D60058756/);
assert.match(notificationVoiceText({ type: "PI_CHANGE_APPLIED", content: "Xavia：确认并同步了PI订单变更，订单号 D60058756；说明：客户增加2件。变更已同步至备货单，请核对最新明细。" }), /Xavia.*D60058756/);
assert.match(notificationVoiceText({ type: "STOCK_STATUS_CHANGED", content: "Amy：对订单 D60058756 执行备货操作：第5项回货0→10。请及时查看并按需处理。" }), /Amy.*D60058756.*第5项回货/);
assert.match(notificationVoiceText({ type: "PI_CHANGE_REQUESTED" }), /PI 订单变更待确认/);
assert.doesNotMatch(notificationVoiceText({ type: "STOCK_ORDER_CREATED", metadata: { order_number: "X@secret" } }), /secret/);
assert.match(notificationVoiceText({ type: "STOCK_STATUS_CHANGED", content: "备货状态已更新为缺货异常" }), /缺货异常/);
assert.match(notificationVoiceText({ type: "STOCK_STATUS_CHANGED", content: "订单 D-1 的备货状态已更新为待出货：请核对。" }), /待出货/);
const unread = { id: "notice-1", read_at: null, dismissed_at: null, deliver_at: "2026-10-16T00:00:01Z" };
const sessionStart = "2026-10-16T00:00:00Z";
assert.equal(shouldShowNotificationToast(unread, new Set(), sessionStart), true);
assert.equal(shouldShowNotificationToast(unread, new Set(), null), false);
assert.equal(shouldShowNotificationToast({ ...unread, deliver_at: "2026-10-15T23:59:59Z" }, new Set(), sessionStart), false);
assert.equal(shouldShowNotificationToast({ ...unread, dismissed_at: sessionStart }, new Set(), sessionStart), false);
assert.equal(shouldShowNotificationToast({ ...unread, read_at: sessionStart }, new Set(), sessionStart), false);
assert.equal(shouldShowNotificationToast(unread, new Set([unread.id]), sessionStart), false);
assert.notEqual(notificationToastStorageKey("sales@example.com"), notificationToastStorageKey("warehouse@example.com"));
assert.notEqual(notificationToastSessionKey("sales@example.com"), notificationToastSessionKey("warehouse@example.com"));
assert.equal(notificationDisplayContent("Amy 更新订单 D60058756：WAITING→PREPARING"), "Amy 更新订单 D60058756：待仓库接单→采购中");
assert.equal(notificationDisplayContent("订单 D60058756：READY_TO_SHIP→SHIPPED"), "订单 D60058756：已理货待交货代→已交货代");
assert.equal(notificationDisplayContent("WAITING_FOR_REVIEW"), "WAITING_FOR_REVIEW", "不应改写非备货状态文本");
assert.equal(notificationToastSummary({ type: "STOCK_ORDER_CREATED", metadata: { order_number: "D60058756" }, content: "Xavia 为 Eva 提交了订单 D60058756 的备货单，请及时安排备货。" }), "Xavia 为 Eva 提交了订单 D60058756 的备货单，请及时安排备货。");
assert.equal(notificationToastSummary({ type: "STOCK_STATUS_CHANGED", content: "Amy 对订单 D60058756 执行备货操作：第5项回货0→10；。请及时查看并按需处理。" }), "Amy 对订单 D60058756 执行备货操作：第5项回货0→10；。请及时查看并按需处理。");
assert.equal(notificationToastSummary({ type: "STOCK_STATUS_CHANGED", content: "Amy 对订单 D60058756 执行备货操作：第5项理货10→5；原因：实物复核。请及时查看并按需处理。" }), "Amy 对订单 D60058756 执行备货操作：第5项理货10→5；原因：实物复核。请及时查看并按需处理。");
assert.equal(notificationToastSummary({ type: "STOCK_STATUS_CHANGED", title: "PI备货单已撤回", content: "Eva 撤回了订单 D60058756 的备货单，请停止备货。" }), "Eva 撤回了订单 D60058756 的备货单，请停止备货。");
assert.equal(notificationToastSummary({ type: "STOCK_STATUS_CHANGED", title: "订单已取消", content: "Eva 取消了订单 D60058756：客户取消采购。" }), "Eva 取消了订单 D60058756：客户取消采购。");
assert.equal(notificationToastSummary({ type: "STOCK_STATUS_CHANGED", title: "备货单已确认", content: "Amy 确认了订单 D60058756 的备货单。" }), "Amy 确认了订单 D60058756 的备货单。");
assert.equal(notificationToastSummary({ type: "PI_CHANGE_APPLIED", content: "Amy 确认并同步了PI订单变更，订单号 D60058756；说明：客户增加2件。变更已同步至备货单，请核对最新明细。" }), "Amy 确认并同步了PI订单变更，订单号 D60058756；说明：客户增加2件。变更已同步至备货单，请核对最新明细。");
assert.equal(notificationToastSummary({ type: "CUSTOMER_ADMIN_ASSIGNED", content: "管理员分配了 3 个客户" }), "管理员向您分配了 3 个客户，请及时跟进。");
assert.equal(notificationToastSummary({ type: "SYSTEM_ANNOUNCEMENT" }), "请查看公告详情。");
assert.ok(notificationToastSummary({ type: "UNKNOWN", content: "a".repeat(200), action_status: "PENDING" }).length < 120);
const notificationPanel = readFileSync("components/notification-admin-panel.tsx", "utf8");
const releaseSummaryApi = readFileSync("app/api/admin/notifications/release-summary/route.ts", "utf8");
const notificationApi = readFileSync("app/api/notifications/route.ts", "utf8");
const shell = readFileSync("components/app-shell.tsx", "utf8");
const inbox = readFileSync("components/notifications-view.tsx", "utf8");
const announcementApi = readFileSync("app/api/admin/notifications/announcements/route.ts", "utf8");
const announcementListApi = readFileSync("app/api/admin/notifications/route.ts", "utf8");
const audienceMigration = readFileSync("supabase/migrations/20261016140000_role_targeted_announcements.sql", "utf8");
const settingsLayout = readFileSync("components/settings-layout-content.tsx", "utf8");
assert.match(settingsLayout, /path === "\/settings\/notifications"\) return <>{children}<\/>/, "通知页面不应重复显示系统管理介绍和导航");
for (const label of ["备货与仓库", "PI 变更", "客户与账号待办", "系统公告"]) {
  assert.ok(notificationPanel.includes(label), `通知设置应按业务类别展示：${label}`);
}
assert.match(notificationPanel, /policies\.filter\(row => group\.types\.includes\(row\.type\)\)[\s\S]*<details key=\{group\.label\}/, "通知分类应可折叠且保留各类型开关");
assert.match(notificationPanel, /所有启用用户[\s\S]*指定角色[\s\S]*USER_ROLES\.map/, "公告必须可以选择全员或指定角色");
assert.match(notificationPanel, /useState<ReleaseCategory>\("ALL"\)/, "发布记录生成器默认应汇总全部通知类型");
assert.match(notificationPanel, /value=\{announcementType\}[\s\S]*Object\.entries\(RELEASE_CATEGORIES\)/, "通知类型下拉框必须包含全部类型选项");
assert.match(releaseSummaryApi, /if \(!githubToken\)[\s\S]*私有 GitHub 提交记录/, "私有仓库摘要必须要求服务端只读 GitHub 令牌");
assert.match(releaseSummaryApi, /if \(!githubToken\)[\s\S]*GITHUB_TOKEN/, "私有仓库摘要必须校验服务端 GitHub 只读令牌");
assert.match(releaseSummaryApi, /listVerifiedVercelProductionDeployments/, "正式部署记录应读取 Vercel 项目 Production READY 记录");
assert.match(releaseSummaryApi, /VERCEL_TOKEN/, "正式发布记录必须使用服务端 Vercel 只读令牌以区分生产与预览部署");
assert.match(releaseSummaryApi, /selectReleaseChanges\(releases, roles, rawCategory as ReleaseCategory\)/, "全部通知类型应在已核验提交中按变更项筛选");
assert.match(releaseSummaryApi, /listVerifiedVercelProductionDeployments[\s\S]*deploymentBySha[\s\S]*\/commits\/\$\{encodeURIComponent\(shaKey\)\}/, "摘要只能读取并总结已在指定时间段部署到 Vercel Production 的 GitHub commit SHA，不可依据本地改动");
assert.match(notificationPanel, /audience === "ALL" \? null : selectedRoles/, "发布请求必须包含明确的接收范围");
assert.match(notificationPanel, /接收范围：\{item\.recipient_roles/, "公告历史必须显示实际接收范围");
assert.match(announcementApi, /requireAdmin\(\)[\s\S]*recipientRoles[\s\S]*USER_ROLES\.includes[\s\S]*p_recipient_roles: recipientRoles/, "只有管理员可发布，且服务端必须校验并传递角色范围");
assert.match(announcementApi, /export async function GET[\s\S]*requireAdmin\(\)[\s\S]*eq\("request_id", requestId\)/, "发布响应断线后只能由管理员按幂等请求编号核实是否已送达");
assert.match(notificationPanel, /let confirmed = false[\s\S]*response\.ok[\s\S]*announcements\?request_id=[\s\S]*body\.announcement\?\.title === cleanTitle/, "发布响应中断时必须核验幂等请求，不得盲目重复发送");
assert.match(notificationPanel, /const load = useCallback\(async \(afterPublish = false\)[\s\S]*if \(afterPublish\)[\s\S]*发布记录暂未刷新/, "公告已发布但历史刷新失败时不得误报发布失败");
assert.match(announcementListApi, /recipient_roles,recipient_count/, "公告历史必须返回角色及接收人数");
assert.match(audienceMigration, /actor\.role <> 'ADMIN'[\s\S]*u\.status = 'ACTIVE' and \(normalized_roles is null or u\.role = any\(normalized_roles\)\)/, "数据库必须再次校验管理员并只向匹配角色的启用用户送达");
assert.match(audienceMigration, /on conflict \(request_id\) do nothing[\s\S]*ANNOUNCEMENT_REQUEST_CONFLICT[\s\S]*NO_ACTIVE_RECIPIENTS/, "公告发布必须保证幂等及非空收件人");
assert.match(notificationApi, /status === "modal"[\s\S]*is\("acknowledged_at", null\)\.is\("dismissed_at", null\)/, "普通已读状态不得关闭重要/紧急公告弹框，只有明确稍后或确认操作可以关闭");
assert.match(notificationApi, /status === "modal"[\s\S]*PI_CHANGE_REQUESTED[\s\S]*URGENT_STOCK_NOTICE_TITLES/, "居中弹窗接口须纳入 PI 变更与高风险备货事件");
assert.match(notificationApi, /requiresBusinessAction\(notice\)[\s\S]*action !== "DISMISS"[\s\S]*不能在通知中心代替业务处理/, "未完成的 PI 变更或财务审核不能靠通知中心伪造已处理或归档");
assert.match(shell, /operational \? "紧急业务待办[\s\S]*关闭仅隐藏本次弹窗，业务待办仍保留[\s\S]*稍后处理[\s\S]*立即处理/, "紧急业务弹窗必须提供立即处理与稍后关闭，且不误称关闭等于办结");
assert.match(shell, /announcementModal \? \(\(\) => \{[\s\S]*?<div className="fixed inset-0 z-\[90\][^>]*role="presentation">/, "紧急弹窗遮罩不得绑定点击关闭事件");
assert.match(shell, /if \(openDetail && item\.href\) handlingNoticeRef\.current = \{ from: path, href: item\.href\.split\("\?"\)\[0\] \};[\s\S]*else await loadAnnouncements\(\);/, "点击去处理时不得立即弹出下一条紧急待办遮挡目标页面");
assert.match(inbox, /businessPending = requiresBusinessAction\(item\)[\s\S]*!businessPending[\s\S]*标记已处理/, "业务审批须在业务流程中完成而非手动点通知已处理");
assert.match(notificationApi, /action === "READ_ALL"[\s\S]*metadata->>delivery_level\.eq\.NORMAL/, "全部已读不得绕过需要居中提示的重要或紧急公告");
assert.match(audienceMigration, /revoke all on function public\.publish_system_announcement\(uuid,text,text,text\[\]\)[\s\S]*from public, anon, authenticated/, "定向公告函数不得向匿名用户开放");
assert.match(notificationApi, /eq\("recipient_id", user\.id\)[\s\S]*enrichOperationNotices/, "通知仍须先按当前收件人隔离，再补充操作上下文");
assert.match(notificationApi, /stock_order_events[\s\S]*created_by[\s\S]*cleanName\(actor\.name, actor\.email\)/, "备货操作弹框必须根据真实事件操作者用户名生成文案");
assert.match(notificationApi, /\$\{cleanName\(actor\.name, actor\.email\)\}：为 \$\{cleanName\(sales\?\.name, "用户"\)\} 提交订单/, "代提交时须展示制单人与归属人的用户名，但不显示角色名");
assert.match(notificationApi, /订单 \$\{number\} 的\$\{transition\}/, "备货提醒应包含业务订单号和状态变更摘要");
assert.doesNotMatch(notificationApi, /String\(event\.note \|\| ""\)/, "通知不得将仓库原始备注发送给销售或跟单");
assert.doesNotMatch(notificationApi, /actorRole\(|（制单人）|归属销售员|请仓库|请销售员/, "操作通知不应展示角色名称");
assert.match(notificationApi, /PI_CHANGE_APPLIED[\s\S]*decided_by[\s\S]*确认并同步了PI订单变更/, "PI变更处理提醒必须列出实际处理人和操作结果");
console.log("notification voice whitelist tests passed");


