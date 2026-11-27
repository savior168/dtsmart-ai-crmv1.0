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
  if (search && !/^[\p{L}\p{N} ._-]{1,80}$/u.test(search)) throw new Error("PI编号或客户搜索条件无效");
  if (!validDate(from) || !validDate(to) || from && to && from > to
    || !/^[1-9]\d{0,5}$/.test(rawPage) || Number(rawPage) > 100000) {
    throw new Error("筛选日期或页码无效");
  }
  return {
    search, from, to, page: Number(rawPage), pageSize: 20,
    toExclusive: to ? new Date(Date.parse(`${to}T00:00:00+08:00`) + 86400000).toISOString() : "",
  };
}
