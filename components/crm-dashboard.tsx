"use client";
import { PI_DATA_REFRESH_EVENT, PI_DATA_REFRESH_STORAGE_KEY } from "@/lib/ui/pi-data-refresh";

import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import {
  BellRing,
  Bot,
  CalendarDays,
  CheckSquare2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Handshake,
  Info,
  LoaderCircle,
  Mail,
  MessageSquareText,
  Phone,
  RefreshCw,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  UserRoundPlus,
  UsersRound,
} from "lucide-react";
import { CompactDateRange } from "@/components/ui/compact-date-range";
import { UserScopeSelect } from "@/components/user-scope-select";
import { CountryLabel } from "@/components/country-label";
import { businessRange } from "@/lib/reports/business-date-range";
import { BUSINESS_DATE_PRESETS, businessDatePreset, type BusinessDatePreset } from "@/lib/reports/date-presets";

function Link(props: ComponentProps<typeof NextLink>) {
  return <NextLink prefetch={false} {...props} />;
}

type GradeRow = { grade: string; count: number; percentage: number };
type FunnelRow = { label: string; value: number; percentage: number };
type CountryRow = { name: string; count: number; percentage: number };
type ProtectionRow = { id: string; customer_id: string; customer_name: string; country: string | null; expires_at: string; days: number };
type FollowupRow = { id: string; customer_id: string; customer_name: string; phone: string | null; email: string | null; country: string | null; ai_level: string | null; last_followup: string | null; followup_time: string | null; type: string; status: string; protection_days: number | null };
type ActivityRow = { id: string; action: string; text: string; created_at: string; href?: string };
type DashboardData = {
  range: { from: string; to: string };
  filters: { countries: string[] };
  totals: { my_customers: number; pending_ai: number; valid_customers: number; intentions: number; today_followups: number; expiring_protection: number; quotes: number; deals: number; all_time_deals: number };
  distribution: GradeRow[];
  funnel: FunnelRow[];
  country_top: CountryRow[];
  protections: ProtectionRow[];
  followups: FollowupRow[];
  activities: ActivityRow[];
  activity_mode?: "STOCK_PROGRESS" | "CUSTOMER";
  activity_warning?: string;
};
type PerformanceSummary = { totals?: { orders?: number; cny?: number; usd?: number; product_profit_cny?: number; product_profit_usd?: number; product_margin?: number | null; missing_cny?: number; missing_usd?: number; missing_profit_orders?: number; missing_profit_usd_orders?: number } };

const panelClass = "rounded-xl border border-slate-200 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)]";
const gradeColors: Record<string, string> = { A: "#20c56b", B: "#2f80ed", C: "#8358ed", D: "#f5a623", 未筛选: "#cbd5e1" };
const statusLabels: Record<string, string> = { UNCLAIMED: "待认领", CLAIMED: "潜在客户", FOLLOWING: "意向客户", QUOTE: "报价中", DEAL: "已成交", RELEASED: "无效客户" };
const typeLabels: Record<string, string> = { EMAIL: "邮件", WHATSAPP: "whatsapp", PHONE: "电话", LINKEDIN: "LinkedIn", OTHER: "其他" };
function number(value: number) { return new Intl.NumberFormat("zh-CN").format(value); }
function money(value: number) { return new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value); }

function retryDelay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException("Request aborted", "AbortError"));
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    function abort() {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      reject(new DOMException("Request aborted", "AbortError"));
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

async function fetchDashboard(url: string, signal: AbortSignal): Promise<DashboardData> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, { cache: "no-store", signal });
    } catch (error) {
      if (signal.aborted) throw error;
      lastError = error;
      if (!(error instanceof TypeError) || attempt === 2) break;
      await retryDelay(300 * (attempt + 1), signal);
      continue;
    }

    const body = await response.json().catch(() => null) as (Partial<DashboardData> & { error?: string; retryable?: boolean }) | null;
    if (response.ok) {
      if (!body || !body.totals || !Array.isArray(body.distribution) || !Array.isArray(body.activities)) {
        throw new Error("工作台返回数据格式异常，请重新加载");
      }
      return body as DashboardData;
    }

    lastError = new Error(body?.error || (response.status >= 500 ? "工作台数据暂时繁忙，请稍后重试" : "工作台数据加载失败"));
    const retryable = response.status === 429 || response.status === 503 || body?.retryable === true;
    if (!retryable || attempt === 2) throw lastError;
    await retryDelay(300 * (attempt + 1), signal);
  }

  if (signal.aborted) throw new DOMException("Request aborted", "AbortError");
  if (lastError instanceof TypeError) throw new Error("网络连接暂时不稳定，已自动重试，请检查网络后重新加载");
  throw lastError instanceof Error ? lastError : new Error("工作台数据加载失败，请重新加载");
}

function relativeTime(value: string) {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return "刚刚";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}分钟前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}小时前`;
  if (seconds < 172800) return "昨天";
  return new Date(value).toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
}

function scopedHref(path: string, scopeUserId: string, range?: { from: string; to: string }) {
  const [pathname, query = ""] = path.split("?");
  const params = new URLSearchParams(query);
  // 全部归属人必须显式传给目标页；省略参数会回退成当前登录人的客户，
  // 造成卡片数字和列表结果不一致。
  if (scopeUserId) params.set("user_id", scopeUserId);
  if (range) { params.set("from", range.from); params.set("to", range.to); }
  return `${pathname}?${params.toString()}`;
}

function DonutChart({ rows, total, scopeUserId, range }: { rows: GradeRow[]; total: number; scopeUserId: string; range: { from: string; to: string } }) {
  const router = useRouter();
  const hasData = rows.some((item) => item.count > 0);
  let cursor = 0;
  const gradient = hasData ? rows.map((item) => { const start = cursor; cursor += item.percentage; return `${gradeColors[item.grade] || "#94a3b8"} ${start}% ${cursor}%`; }).join(",") : "#e2e8f0 0 100%";
  function openGrade(grade: string) { router.push(scopedHref(grade === "未筛选" ? "/customers?ai_status=pending" : `/customers?ai_level=${encodeURIComponent(grade)}&ai_status=done`, scopeUserId, range)); }
  return <button type="button" onClick={() => openGrade(rows.find((item) => item.count > 0)?.grade || "未筛选")} className="relative h-[132px] w-[132px] shrink-0 rounded-full transition hover:scale-[1.02] 2xl:h-[150px] 2xl:w-[150px]" style={{ background: `conic-gradient(from -90deg,${gradient})` }} aria-label="AI筛选分布图，点击查看客户">
    <span className="absolute inset-[26px] rounded-full bg-white shadow-inner 2xl:inset-[30px]" />
    <span className="pointer-events-none absolute inset-0 grid place-items-center text-center"><span><small className="block text-xs text-slate-500">总客户数</small><b className="mt-1 block text-xl">{number(total)}</b></span></span>
  </button>;
}

function funnelHref(label: string, scopeUserId: string, range: { from: string; to: string }) {
  if (label === "新客户") return scopedHref("/customers?status=UNCLAIMED", scopeUserId, range);
  if (label === "潜在客户") return scopedHref("/customers?status=CLAIMED", scopeUserId, range);
  if (label === "报价中") return scopedHref("/customers?status=QUOTE", scopeUserId, range);
  if (label === "成交客户") return scopedHref("/customers?status=DEAL", scopeUserId, range);
  if (label === "无效客户") return scopedHref("/customers?status=RELEASED", scopeUserId, range);
  return scopedHref("/customers", scopeUserId, range);
}

function FunnelChart({ rows, scopeUserId, range }: { rows: FunnelRow[]; scopeUserId: string; range: { from: string; to: string } }) {
  const colors = ["#2563eb", "#2498e9", "#21b8c5", "#45c994", "#f4b51f"];
  return <div className="grid grid-cols-[minmax(180px,1fr)_88px] items-center gap-3 px-5 pb-5 pt-1">
    <div className="flex min-h-[210px] flex-col items-center justify-center" aria-label="销售漏斗图">
      {rows.map((item, index) => <Link key={item.label} href={funnelHref(item.label, scopeUserId, range)} aria-label={`查看${item.label}客户，共${item.value}条`} title={`点击查看${item.label}：${number(item.value)} 条`} className="dashboard-funnel-layer dashboard-funnel-enter grid h-[42px] place-items-center text-center text-xs font-medium text-white outline-none" style={{ width: `${100 - index * 14}%`, backgroundColor: colors[index], clipPath: "polygon(0 0,100% 0,90% 100%,10% 100%)", animationDelay: `${index * 65}ms` }}>{item.label}</Link>)}
    </div>
    <div className="flex min-h-[210px] flex-col justify-center">{rows.map((item) => <div key={item.label} className="flex h-[42px] items-center justify-end whitespace-nowrap text-[11px] text-slate-600"><b className="font-medium text-slate-900">{number(item.value)}</b>（{item.percentage}%）</div>)}</div>
  </div>;
}

function DashboardHeader({ title, href }: { title: string; href: string }) {
  return <div className="flex h-12 items-center justify-between px-4"><h3 className="flex items-center gap-2 text-[15px] font-semibold text-slate-900">{title}<Info size={14} className="text-slate-400" /></h3><Link href={href} className="text-xs font-medium text-blue-600 hover:text-blue-700">查看详情</Link></div>;
}

export function CrmDashboard({ showPerformance = true, canImportCustomers = false, canCreateAiScreening = false, canFilterOwner = false }: { showPerformance?: boolean; canImportCustomers?: boolean; canCreateAiScreening?: boolean; canFilterOwner?: boolean }) {
  const now = useMemo(() => new Date(), []);
  const [from, setFrom] = useState(() => businessDatePreset("month", now).from);
  const [to, setTo] = useState(() => businessDatePreset("month", now).to);
  const [selectedPreset, setSelectedPreset] = useState<BusinessDatePreset | "">("month");
  const [country, setCountry] = useState("");
  const [scopeUserId, setScopeUserId] = useState("");
  const [data, setData] = useState<DashboardData | null>(null);
  const [performance, setPerformance] = useState<PerformanceSummary | null>(null);
  const [performanceError, setPerformanceError] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [protectionPage, setProtectionPage] = useState(1);
  const requestId = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const protectionPageSize = 4;

  const load = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const request = ++requestId.current;
    setLoading(true); setError("");
    setPerformance(null); setPerformanceError("");
    const params = new URLSearchParams({ from, to, country });
    if (scopeUserId) params.set("user_id", scopeUserId);
    const performanceParams = new URLSearchParams(businessRange(from, to));
    if (scopeUserId) performanceParams.set("user_id", scopeUserId);
    const performanceTask = showPerformance ? (async () => {
      try {
        const response = await fetch(`/api/reports/sales/performance?${performanceParams}`, { cache: "no-store", signal: controller.signal });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || "PI业绩加载失败");
        if (request === requestId.current) setPerformance(body);
      } catch (reason) {
        if (!controller.signal.aborted && request === requestId.current) setPerformanceError(reason instanceof Error ? reason.message : "PI业绩加载失败");
      }
    })() : Promise.resolve();
    try {
      const body = await fetchDashboard(`/api/dashboard/stats?${params}`, controller.signal);
      if (request !== requestId.current) return;
      setData(body);
      setProtectionPage(1);
    } catch (reason) {
      if (!controller.signal.aborted && request === requestId.current) setError(reason instanceof Error ? reason.message : "工作台数据加载失败");
    } finally {
      if (request === requestId.current) setLoading(false);
    }
    void performanceTask;
  }, [country, from, scopeUserId, showPerformance, to]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 120);
    return () => { window.clearTimeout(timer); controllerRef.current?.abort(); requestId.current += 1; };
  }, [load]);
  useEffect(() => {
    if (!showPerformance) return;
    const refresh = () => { void load(); };
    const onStorage = (event: StorageEvent) => { if (event.key === PI_DATA_REFRESH_STORAGE_KEY) refresh(); };
    window.addEventListener(PI_DATA_REFRESH_EVENT, refresh);
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", refresh);
    return () => { window.removeEventListener(PI_DATA_REFRESH_EVENT, refresh); window.removeEventListener("storage", onStorage); window.removeEventListener("focus", refresh); };
  }, [load, showPerformance]);

  function reset() {
    const current = businessDatePreset("month", new Date());
    setFrom(current.from); setTo(current.to); setSelectedPreset("month"); setCountry(""); setScopeUserId("");
  }

  function selectPreset(value: string) {
    if (!value) { setSelectedPreset(""); return; }
    const preset = value as BusinessDatePreset;
    const next = businessDatePreset(preset);
    setFrom(next.from); setTo(next.to); setSelectedPreset(preset);
  }

  const cards = data ? [
    { label: "我的客户", value: data.totals.my_customers, href: scopedHref("/customers", scopeUserId, data.range), icon: UsersRound, color: "text-blue-600", background: "bg-blue-50", trend: "当前归属人范围", trendColor: "text-blue-600" },
    { label: "待AI筛选", value: data.totals.pending_ai, href: scopedHref("/customers?ai_status=pending", scopeUserId, data.range), icon: Bot, color: "text-violet-600", background: "bg-violet-50", trend: "尚未AI评分", trendColor: "text-violet-600" },
    { label: "AI核验有效", value: data.totals.valid_customers, href: scopedHref("/customers?target=valid&ai_status=done", scopeUserId, data.range), icon: Sparkles, color: "text-emerald-600", background: "bg-emerald-50", trend: "AI判定为目标客户", trendColor: "text-emerald-600" },
    { label: "潜在客户", value: data.totals.intentions, href: scopedHref("/customers?status=CLAIMED", scopeUserId, data.range), icon: UserRoundPlus, color: "text-indigo-600", background: "bg-indigo-50", trend: "已进入销售跟进", trendColor: "text-indigo-600" },
    { label: "已成交客户总数", value: data.totals.all_time_deals, href: scopedHref("/customers?status=DEAL", scopeUserId), icon: Handshake, color: "text-emerald-600", background: "bg-emerald-50", trend: `全部日期 · 本期新增且已成交 ${number(data.totals.deals)} 家`, trendColor: "text-emerald-600" },
    { label: "今日待跟进", value: data.totals.today_followups, href: scopedHref("/followups?scope=today", scopeUserId), icon: CheckSquare2, color: "text-orange-600", background: "bg-orange-50", trend: "今日计划任务", trendColor: "text-orange-600" },
    { label: "即将保护到期", value: data.totals.expiring_protection, href: scopedHref("/customers?tab=protection", scopeUserId), icon: ShieldCheck, color: "text-amber-500", background: "bg-amber-50", trend: "剩余 0–7 天", trendColor: "text-amber-600" },
  ] : [];
  const protectionPages = Math.max(
    1,
    Math.ceil((data?.protections.length || 0) / protectionPageSize),
  );
  const visibleProtections = data?.protections.slice(
    (protectionPage - 1) * protectionPageSize,
    protectionPage * protectionPageSize,
  ) || [];

  return (
    <main className="dashboard-page min-h-[calc(100vh-64px)] bg-[#f8fafc] px-4 py-4 xl:px-5">
      <div className="mx-auto max-w-[1660px]">
        <section className="mb-4 flex flex-wrap items-center gap-3">
          <CompactDateRange label="统计日期" from={from} to={to} onFromChange={(value) => { setFrom(value); setSelectedPreset(""); }} onToChange={(value) => { setTo(value); setSelectedPreset(""); }} presets={BUSINESS_DATE_PRESETS} selectedPreset={selectedPreset} onPresetChange={selectPreset} className="shadow-sm"/>
          <input aria-label="国家筛选" value={country} onChange={(event) => setCountry(event.target.value)} placeholder="输入国家名称" className="h-10 w-40 rounded-lg border border-slate-200 bg-white px-4 text-sm shadow-sm" />
          {canFilterOwner ? <UserScopeSelect permission="dashboard.data_all" value={scopeUserId} onChange={setScopeUserId} className="h-10 min-w-52 rounded-lg border border-slate-200 bg-white px-3 text-sm shadow-sm" reserveWhileLoading /> : null}
          <button type="button" onClick={reset} className="inline-flex h-10 items-center gap-2 rounded-lg border border-blue-500 bg-white px-5 text-sm font-medium text-blue-600 transition hover:bg-blue-50"><RefreshCw size={16} />重置</button>
          {canImportCustomers || canCreateAiScreening ? <span className="mx-1 hidden h-6 w-px bg-slate-200 xl:block" /> : null}
          {canImportCustomers ? <Link href="/import?destination=private" className="inline-flex h-10 items-center gap-2 rounded-lg border bg-white px-4 text-sm font-medium text-slate-700 shadow-sm hover:border-blue-300 hover:text-blue-700"><UsersRound size={16}/>导入我的客户</Link> : null}
          {canCreateAiScreening ? <Link href="/ai-screening/new" className="inline-flex h-10 items-center gap-2 rounded-lg border bg-white px-4 text-sm font-medium text-slate-700 shadow-sm hover:border-blue-300 hover:text-blue-700"><Bot size={16}/>创建AI筛选</Link> : null}
        </section>

        {error && data ? <div role="alert" className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800"><span>{error}，当前保留上次成功加载的数据。</span><button type="button" onClick={() => void load()} className="shrink-0 font-medium underline">重新加载</button></div> : null}
        {error && !data ? <section className={`${panelClass} grid min-h-56 place-items-center p-8 text-center`}><div><BellRing className="mx-auto text-rose-500" /><p role="alert" className="mt-3 text-sm text-rose-700">{error}</p><button type="button" onClick={() => void load()} className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-sm text-white">重新加载</button></div></section> : loading && !data ? <section className={`${panelClass} grid min-h-[520px] place-items-center`}><div className="text-center text-sm text-slate-500"><LoaderCircle className="mx-auto animate-spin text-blue-600" /><p className="mt-3">正在加载工作台数据…</p></div></section> : data ? <>
          {showPerformance ? <section className={`${panelClass} mt-4 overflow-hidden p-4 dashboard-reveal`}>
            <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-medium uppercase tracking-[0.16em] text-blue-600">业绩快照</p><h2 className="mt-1 text-[17px] font-semibold text-slate-900">已确认 PI</h2><p className="mt-1 text-xs text-slate-500">结果概览；客户、产品排名与订单复盘统一在业绩分析查看。</p></div><Link href="/sales/performance" className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-700">查看完整业绩分析 <ChevronRight size={14}/></Link></div>
            {performanceError ? <p role="status" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">业绩快照暂不可用：{performanceError}</p> : null}
            <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              <PerformanceMetric label="有效 PI" value={performance ? (performance.totals?.orders ?? 0) : "—"} emphasis="slate" />
              <PerformanceMetric label="成交金额" value={performance ? `CNY ${money(Number(performance.totals?.cny || 0))}　/　${Number(performance.totals?.orders || 0) > 0 && performance.totals?.missing_usd === performance.totals?.orders ? "待回溯" : `$${money(Number(performance.totals?.usd || 0))}${performance.totals?.missing_usd ? "（部分待回溯）" : ""}`}` : "—"} emphasis="blue" />
              <PerformanceMetric label="PI产品毛利 · 毛利率" value={performance ? `CNY ${money(Number(performance.totals?.product_profit_cny || 0))}　/　${Number(performance.totals?.orders || 0) > 0 && performance.totals?.missing_profit_usd_orders === performance.totals?.orders ? "待回溯" : `$${money(Number(performance.totals?.product_profit_usd || 0))}${performance.totals?.missing_profit_usd_orders ? "（部分待回溯）" : ""}`}　·　${performance.totals?.product_margin == null ? "毛利率待核" : `毛利率 ${Number(performance.totals.product_margin).toFixed(2)}%`}` : "—"} emphasis="green" />
            </div>
            {(performance?.totals?.missing_cny || performance?.totals?.missing_usd || performance?.totals?.missing_profit_orders || performance?.totals?.missing_profit_usd_orders) ? <p className="mt-3 text-xs text-amber-700">有历史汇率或 PI 成本缺失的单据；毛利仅汇总成本可核实单据。进入业绩分析查看待核实明细。</p> : <p className="mt-2 text-[11px] text-slate-500">毛利按 PI 成本单价 × 数量计算；不含运费及其他费用。</p>}
          </section> : null}

          <section className="mt-4">
            <div className="mb-2 flex items-end justify-between gap-3"><div><p className="text-xs font-medium uppercase tracking-[0.16em] text-slate-400">运营概览</p><h2 className="mt-1 text-[15px] font-semibold text-slate-900">客户经营与今日行动</h2></div><Link href="/reports#customer-operations" className="text-xs font-medium text-blue-600">查看运营报表</Link></div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {cards.slice(4).map((card,index) => { const Icon = card.icon; return <Link key={card.label} href={card.href} style={{ animationDelay: `${index * 45}ms` }} className={`${panelClass} dashboard-reveal group relative min-h-[110px] overflow-hidden p-4 transition hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md`}><ChevronRight size={16} className="absolute right-3 top-4 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-blue-600" /><div className="flex items-center gap-3"><span className={`dashboard-icon-pulse grid h-12 w-12 shrink-0 place-items-center rounded-xl ${card.background} ${card.color}`}><Icon size={28} strokeWidth={1.9} /></span><div className="min-w-0"><p className="truncate text-[13px] text-slate-600">{card.label}</p><strong className="mt-0.5 block text-[25px] leading-8 tracking-tight text-slate-950">{number(card.value)}</strong></div></div><p className={`mt-2 text-center text-xs font-medium ${card.trendColor}`}>{card.trend}</p></Link>; })}
            </div>
          </section>

          <section className="mt-4">
            <details open className="mt-3 rounded-xl border bg-white p-3"><summary className="cursor-pointer text-sm font-medium text-slate-700">客户储备与 AI 筛选指标</summary><div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">{cards.slice(0, 4).map((card) => { const Icon = card.icon; return <Link key={card.label} href={card.href} className="group rounded-lg border p-3 transition hover:border-blue-300"><span className="flex items-center gap-2 text-xs text-slate-500"><Icon size={16} />{card.label}</span><b className="mt-2 block text-xl">{number(card.value)}</b><small className="text-blue-600">查看对应客户</small></Link>; })}</div></details>
          </section>

          <section className="mt-4">
            <details open className="rounded-xl border border-slate-200 bg-white p-3"><summary className="cursor-pointer text-sm font-medium text-slate-600">客户开发辅助分析 <span className="ml-1 text-xs font-normal text-slate-400">AI等级 · 销售阶段</span></summary><div className="mt-3 grid gap-3 xl:grid-cols-3">
            <article className={`${panelClass} dashboard-reveal flex h-[290px] min-h-0 flex-col overflow-hidden`}><DashboardHeader title="AI筛选分布" href="/reports" /><div className="flex min-h-0 flex-1 items-center justify-center gap-2 overflow-hidden px-2 pb-4 pt-2"><DonutChart rows={data.distribution} total={data.totals.my_customers} scopeUserId={scopeUserId} range={data.range} /><div className="min-w-0 flex-1 space-y-1">{data.distribution.map((item) => { const pending = item.grade === "未筛选"; return <Link href={scopedHref(pending ? "/customers?ai_status=pending" : `/customers?ai_level=${item.grade}&ai_status=done`, scopeUserId, data.range)} key={item.grade} title={pending ? "查看待AI筛选客户" : `查看${item.grade}级客户`} className="grid grid-cols-[auto_1fr_auto] items-center gap-2 rounded-lg px-2 py-2 text-xs transition hover:-translate-y-0.5 hover:bg-slate-50 hover:shadow-sm"><i className="h-2.5 w-2.5 rounded-full" style={{ background: gradeColors[item.grade] }} /><span className="text-slate-600">{pending ? "未筛选" : `${item.grade}级（${item.grade === "A" ? "高潜力" : item.grade === "B" ? "有潜力" : item.grade === "C" ? "待观察" : "低潜力"}）`}</span><b className="whitespace-nowrap font-medium">{number(item.count)}（{item.percentage}%）</b></Link>; })}</div></div></article>
            <article className={`${panelClass} dashboard-reveal flex h-[290px] min-h-0 flex-col overflow-hidden`} style={{ animationDelay: "130ms" }}><DashboardHeader title="销售漏斗" href="/reports" /><div className="min-h-0 flex-1 overflow-hidden"><FunnelChart rows={data.funnel} scopeUserId={scopeUserId} range={data.range} /></div></article>
            <article className={`${panelClass} dashboard-reveal flex h-[290px] min-h-0 flex-col overflow-hidden`} style={{ animationDelay: "250ms" }}><div className="flex h-12 shrink-0 items-center justify-between px-4"><h3 className="flex items-center gap-2 text-[15px] font-semibold">保护到期提醒<Info size={14} className="text-slate-400" /></h3><Link href="/customers/protection" className="text-xs font-medium text-blue-600">查看全部</Link></div><div className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto px-4">{data.protections.length ? visibleProtections.map((item) => <Link key={item.id} href={`/customers/${item.customer_id}`} className="flex h-[48px] items-center justify-between gap-3 text-xs hover:text-blue-700"><span className="min-w-0"><b className="block truncate font-medium text-slate-700">{item.customer_name}</b><span className="mt-0.5 block text-slate-500"><CountryLabel value={item.country} /></span></span><span className="shrink-0 text-right"><b className="block text-red-500">{item.days} 天后到期</b><time className="mt-0.5 block text-slate-500">{new Date(item.expires_at).toLocaleDateString("zh-CN")}</time></span></Link>) : <div className="grid h-full place-items-center text-sm text-slate-400"><div className="text-center"><ShieldCheck className="mx-auto mb-2 text-slate-300" /><p>7天内没有保护到期客户</p></div></div>}</div>{data.protections.length ? <footer className="flex h-[46px] shrink-0 items-center justify-between border-t border-slate-100 px-4 text-xs text-slate-500"><span>共 {data.protections.length} 条</span><div className="flex items-center gap-2"><button type="button" aria-label="上一页保护到期提醒" disabled={protectionPage <= 1} onClick={() => setProtectionPage((page) => Math.max(1, page - 1))} className="grid h-7 w-7 place-items-center rounded border border-slate-200 text-slate-600 disabled:opacity-35"><ChevronLeft size={14} /></button><span>{protectionPage} / {protectionPages}</span><button type="button" aria-label="下一页保护到期提醒" disabled={protectionPage >= protectionPages} onClick={() => setProtectionPage((page) => Math.min(protectionPages, page + 1))} className="grid h-7 w-7 place-items-center rounded border border-slate-200 text-slate-600 disabled:opacity-35"><ChevronRight size={14} /></button></div></footer> : null}</article>
            </div></details>
          </section>

          <section className="mt-4 grid items-start gap-3 xl:grid-cols-[1.12fr_1fr]">
            <article className={`${panelClass} dashboard-reveal h-[320px] overflow-hidden`} style={{ animationDelay: "300ms" }}><div className="flex h-12 items-center justify-between px-4"><h3 className="text-[15px] font-semibold">今日待跟进（{data.totals.today_followups}）</h3><Link href="/followups" className="text-xs font-medium text-blue-600">查看全部</Link></div><div className="max-h-[228px] overflow-auto"><table className="w-full min-w-[690px] text-left text-xs"><thead className="sticky top-0 bg-slate-50 text-slate-600"><tr><th className="px-4 py-2.5 font-medium">客户名称</th><th className="px-2 py-2.5 font-medium">国家</th><th className="px-2 py-2.5 font-medium">上次跟进</th><th className="px-2 py-2.5 font-medium">跟进时间</th><th className="px-2 py-2.5 font-medium">跟进方式</th><th className="px-2 py-2.5 font-medium">状态</th><th className="px-3 py-2.5 font-medium">操作</th></tr></thead><tbody>{data.followups.length ? data.followups.map((item) => <tr key={item.id} className="border-t border-slate-100 hover:bg-blue-50/40"><td className="max-w-40 truncate px-4 py-2.5 font-medium">{item.customer_name}</td><td className="px-2 py-2.5"><CountryLabel value={item.country} /></td><td className="px-2 py-2.5 text-slate-500">{item.last_followup ? new Date(item.last_followup).toLocaleDateString("zh-CN") : "未跟进"}</td><td className="px-2 py-2.5 font-medium text-orange-600">{item.followup_time ? new Date(item.followup_time).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : "-"}</td><td className="px-2 py-2.5">{typeLabels[item.type] || item.type}</td><td className="px-2 py-2.5"><span className="rounded bg-orange-50 px-2 py-1 text-orange-600">{statusLabels[item.status] || item.status}</span></td><td className="px-3 py-2.5"><div className="flex gap-2 text-blue-600">{item.phone?<a href={`tel:${item.phone}`} aria-label={`拨打 ${item.phone}`} title={item.phone}><Phone size={15} /></a>:<Phone size={15} className="text-slate-300" aria-label="无可用电话"/>}{item.email?<a href={`mailto:${item.email}`} aria-label={`发送邮件给 ${item.email}`} title={item.email}><Mail size={15} /></a>:<Mail size={15} className="text-slate-300" aria-label="无可用邮箱"/>}<Link href={`/customers/${item.customer_id}`} aria-label="查看客户跟进"><MessageSquareText size={15} /></Link></div></td></tr>) : <tr><td colSpan={7} className="h-[175px] text-center text-slate-400">今天没有待跟进任务</td></tr>}</tbody></table></div><footer className="flex h-12 items-center justify-between border-t border-slate-100 px-4 text-xs text-slate-500"><span>共 {data.totals.today_followups} 条</span><div className="flex items-center gap-1"><button type="button" disabled className="grid h-8 w-8 place-items-center rounded border border-slate-200 disabled:opacity-40"><ChevronLeft size={15} /></button><button type="button" className="h-8 min-w-8 rounded bg-blue-600 px-2 text-white">1</button><button type="button" disabled className="grid h-8 w-8 place-items-center rounded border border-slate-200 disabled:opacity-40"><ChevronRight size={15} /></button><select aria-label="每页条数" className="ml-2 h-8 rounded border border-slate-200 px-2"><option>5条/页</option></select></div></footer></article>
            <article className={`${panelClass} h-[320px] overflow-hidden`}>
              <div className="flex h-12 items-center justify-between px-4">
                <h3 className="text-[15px] font-semibold">{data.activity_mode === "STOCK_PROGRESS" ? "最近备货动态" : "最近动态"}</h3>
                <Link href={data.activity_mode === "STOCK_PROGRESS" ? "/stock-orders" : "/customers"} className="text-xs font-medium text-blue-600">查看全部</Link>
              </div>
              <div className="max-h-[268px] divide-y divide-slate-100 overflow-y-auto px-4">
                {data.activities.length ? data.activities.map((item, index) => {
                  const Icon = item.action === "STOCK_PROGRESS" ? ShoppingCart : item.action.includes("AI") ? Sparkles : item.action.includes("FOLLOWUP") ? UsersRound : item.action.includes("STAGE") ? FileText : index % 2 ? CalendarDays : UserRoundPlus;
                  const colors = item.action === "STOCK_PROGRESS" ? "bg-cyan-500" : item.action.includes("AI") ? "bg-violet-500" : item.action.includes("FOLLOWUP") ? "bg-emerald-500" : item.action.includes("STAGE") ? "bg-orange-500" : "bg-blue-500";
                  const content = <><span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-white ${colors}`}><Icon size={15} /></span><p title={item.text || "动态内容暂不可用"} aria-label={item.text || "动态内容暂不可用"} className="line-clamp-2 min-w-0 flex-1 text-slate-700">{item.text || "动态内容暂不可用"}</p><time className="shrink-0 text-slate-400">{relativeTime(item.created_at)}</time></>;
                  return item.href ? <Link key={item.id} href={item.href} className="flex items-start gap-3 py-3 text-xs hover:text-blue-700">{content}</Link>
                    : <div key={item.id} className="flex items-start gap-3 py-3 text-xs">{content}</div>;
                }) : <div className="grid h-52 place-items-center text-sm text-slate-400"><div className="text-center"><MessageSquareText className="mx-auto mb-2 text-slate-300" /><p>{data.activity_warning || "暂无最近动态"}</p></div></div>}
              </div>
            </article>
          </section>
        </> : null}
      </div>
    </main>
  );
}

function PerformanceMetric({ label, value, emphasis }: { label: string; value: React.ReactNode; emphasis?: "blue" | "green" | "violet" | "slate" }) {
  const tones = { blue: "border-blue-100 bg-blue-50/70 text-blue-700", green: "border-emerald-100 bg-emerald-50/70 text-emerald-700", violet: "border-violet-100 bg-violet-50/70 text-violet-700", slate: "border-slate-200 bg-slate-50 text-slate-900" };
  return <div className={`rounded-xl border p-4 ${tones[emphasis || "slate"]}`}><small className="block text-xs font-medium text-slate-500">{label}</small><b className="mt-2 block text-xl font-semibold tabular-nums">{value}</b></div>;
}
