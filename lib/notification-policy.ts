import { announcementTone } from "./notification-toast.ts";

export const NOTIFICATION_TYPES = [
  { type: "STOCK_ORDER_CREATED", label: "新备货单", popup: true, voice: true },
  { type: "STOCK_STATUS_CHANGED", label: "整单备货状态与异常", popup: true, voice: true },
  { type: "STOCK_PROGRESS_ROUTINE", label: "逐项回货与理货数量更新", popup: false, voice: false },
  { type: "STOCK_DOCUMENT_MISSING", label: "已交货代 PI 缺送货单凭证", popup: false, voice: false },
  { type: "SUPPLIER_FINANCE_REVIEW", label: "供应商事项待财务核对", popup: true, voice: false },
  { type: "SUPPLIER_WAREHOUSE_RESULT", label: "财务核对结果反馈仓库", popup: false, voice: false },
  { type: "PI_CHANGE_REQUESTED", label: "PI 变更待确认", popup: true, voice: true },
  { type: "PI_CHANGE_APPLIED", label: "PI 变更已确认", popup: true, voice: true },
  { type: "PI_CHANGE_REJECTED", label: "PI 变更被退回", popup: true, voice: true },
  { type: "PI_FEE_ADJUSTED", label: "PI 客户费用调整", popup: false, voice: false },
  { type: "REGISTRATION_REVIEW", label: "新账号待审核", popup: true, voice: true },
  { type: "PROTECTION_RENEWAL_REVIEW", label: "客户保护续期待审核", popup: true, voice: true },
  { type: "CUSTOMER_ADMIN_ASSIGNED", label: "管理员分配客户", popup: true, voice: true },
  { type: "CUSTOMER_HANDOVER", label: "客户交接", popup: true, voice: true },
  { type: "FOLLOWUP_DUE", label: "客户跟进提醒", popup: false, voice: false },
  { type: "SYSTEM_ANNOUNCEMENT", label: "系统公告", popup: true, voice: false },
] as const;

export type NotificationPolicy = { type: string; popup_enabled: boolean; voice_enabled: boolean };

export function isUrgentWarehousePiChange(notice: { type: string }, role: string | undefined) {
  return role === "WAREHOUSE" && notice.type === "PI_CHANGE_REQUESTED";
}

export function requiresBusinessAction(notice: { type: string; action_status?: string | null }) {
  return notice.action_status === "PENDING" &&
    ["PI_CHANGE_REQUESTED", "SUPPLIER_FINANCE_REVIEW"].includes(notice.type);
}

export const URGENT_STOCK_NOTICE_TITLES = [
  "订单已取消", "PI备货单已撤回", "备货异常已更新", "PI订单销售成本待复核", "PI整单已交货代，请复核销售成本",
] as const;

export function isUrgentOperationalNotice(notice: { type: string; title?: string | null; action_status?: string | null }) {
  if (notice.type === "PI_CHANGE_REQUESTED") return notice.action_status === "PENDING";
  if (notice.type === "PI_CHANGE_REJECTED") return true;
  return notice.type === "STOCK_STATUS_CHANGED" && URGENT_STOCK_NOTICE_TITLES.some(title => title === notice.title);
}

export function requiresManualNotificationDismissal(
  notice: { type: string; title?: string | null; content?: string | null },
  role: string | undefined,
) {
  if (isUrgentWarehousePiChange(notice, role)) return true;
  if (notice.type === "SYSTEM_ANNOUNCEMENT") return ["critical", "warning"].includes(announcementTone(notice));
  return isUrgentOperationalNotice(notice) || (notice.type === "STOCK_STATUS_CHANGED" && Boolean(notice.content?.includes("缺货异常")));
}

export function notificationPolicyType(notice: { type: string; title?: string | null }) {
  return notice.type === "STOCK_STATUS_CHANGED" && notice.title === "备货进度已更新"
    ? "STOCK_PROGRESS_ROUTINE" : notice.type;
}

export function defaultNotificationPolicy(type: string): NotificationPolicy {
  const item = NOTIFICATION_TYPES.find(candidate => candidate.type === type);
  return { type, popup_enabled: item?.popup ?? false, voice_enabled: item?.voice ?? false };
}
