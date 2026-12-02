const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/;

function validDate(value: string) {
  if (!value) return true;
  const match = datePattern.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() + 1 === month
    && parsed.getUTCDate() === day;
}

export function parsePiLedgerSearch(params: URLSearchParams) {
  const search = (params.get("search") || "").trim();
  const from = params.get("from") || "";
  const to = params.get("to") || "";
  const rawPage = params.get("page") || "1";
  const rawPageSize = params.get("page_size") || "20";
  const rawSalesUserId = params.get("sales_user_id") || "";
  const currency = params.get("currency") || "";
  const settlementMonth = params.get("settlement_month") || "";
  const registrationStatus = params.get("registration_status") || "";
  const orderStatuses = params.getAll("order_statuses");
  const legacyOrderStatus = params.get("order_status") || "";
  if (registrationStatus && !["UNREGISTERED", "PENDING_REVIEW", "REVIEWED"].includes(registrationStatus)) {
    throw new Error("登记核对状态无效");
  }
  if (legacyOrderStatus && orderStatuses.length || orderStatuses.length > 10
    || new Set(orderStatuses).size !== orderStatuses.length
    || [...orderStatuses, ...(legacyOrderStatus ? [legacyOrderStatus] : [])]
      .some((status) => !["CONFIRMED", "STOCK_DRAFT", "WAITING_STOCK", "PREPARING", "RECEIVED", "SORTING", "READY_TO_SHIP", "SHIPPED", "READY", "SHORTAGE"].includes(status))) {
    throw new Error("PI订单状态无效");
  }
  if (rawSalesUserId && rawSalesUserId !== "all"
    && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawSalesUserId)) {
    throw new Error("销售员筛选无效");
  }
  if (currency && !/^[A-Z]{3}$/.test(currency)) throw new Error("PI币种筛选无效");
  if (settlementMonth && !/^\d{4}-(0[1-9]|1[0-2])$/.test(settlementMonth)) throw new Error("结算月份无效");
  if (search && !/^[\p{L}\p{N} ._-]{1,80}$/u.test(search)) throw new Error("PI编号或客户搜索条件无效");
  if (!validDate(from) || !validDate(to) || from && to && from > to
    || !/^[1-9]\d{0,5}$/.test(rawPage) || Number(rawPage) > 100000
    || ![10, 20, 50, 100].includes(Number(rawPageSize))) {
    throw new Error("筛选日期或页码无效");
  }
  return {
    search, from, to, currency, settlementMonth, salesUserId: rawSalesUserId === "all" ? "" : rawSalesUserId, registrationStatus,
    orderStatuses: orderStatuses.length ? orderStatuses : legacyOrderStatus ? [legacyOrderStatus] : [],
    page: Number(rawPage), pageSize: Number(rawPageSize),
    toExclusive: to ? new Date(Date.parse(`${to}T00:00:00+08:00`) + 86400000).toISOString() : "",
  };
}
