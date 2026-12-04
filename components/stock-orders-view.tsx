"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, LoaderCircle, Search, ShoppingCart } from "lucide-react";
import { STOCK_STATUS_LABELS, type StockOrderStatus } from "@/lib/types";
import { UserScopeSelect } from "@/components/user-scope-select";
import { AppFilterBar, AppStatusBadge, appFieldClass } from "@/components/ui/app-list";
import { AppPagination } from "@/components/ui/app-pagination";
import { AppSelect } from "@/components/ui/app-select";
import { SearchableMultiSelectFilter } from "@/components/ui/searchable-multi-select-filter";
import { CompactDateRange } from "@/components/ui/compact-date-range";
import { canOpenListRow } from "@/lib/ui/list-row-navigation";
import { CountryLabel } from "@/components/country-label";
import { COUNTRY_OPTIONS } from "@/lib/countries";
import { downloadFilteredExport } from "@/lib/ui/download-filtered-export";
import { RowActionItem, RowActionMenu } from "@/components/ui/row-action-menu";
import { StockProgressCell } from "@/components/stock-progress-cell";
import { PiPaymentStatusBadge, PiPaymentStatusHeader } from "@/components/pi-payment-status";
import type { PiPaymentStatusView } from "@/lib/finance/pi-payment-status";
import { STOCK_EXECUTING_STATUSES, type StockProgress } from "@/lib/stock-progress";
import { batchExportFilename, documentExportFilename } from "@/lib/export-file-name";
import { fetchAllStockRemediationRows } from "@/lib/stock-remediation-queue";

type Row = { id:string; sales_order_id:string; stock_number:string; order_number:string; warehouse_reference_number:string|null; customer_short_name:string; customer_name:string|null; customer_detail_id:string|null; destination_country:string|null; status:StockOrderStatus; progress:StockProgress; payment_status?:PiPaymentStatusView|null; status_note:string|null; stocking_requirements:string|null; expected_ready_at:string; created_at:string; updated_at:string; sales?:{name?:string|null;email?:string}|null; preparer?:{name?:string|null;email?:string}|null };
type Payload = { data:Row[]; count:number; profile:{role:string}; can_view_all:boolean; can_view_pi:boolean; can_export:boolean; can_preview:boolean; can_view_documents:boolean };
const STOCK_FILTER_STATUSES: StockOrderStatus[] = ["DRAFT", "WAITING", "PREPARING", "RECEIVED", "SORTING", "READY_TO_SHIP", "SHIPPED", "SHORTAGE", "CANCELLED", "READY"];
const initialStockStatuses = (value: string): string[] => value === "ACTIVE" ? [...STOCK_EXECUTING_STATUSES] : value === "OTHER" ? ["DRAFT", "CANCELLED", "READY"] : STOCK_FILTER_STATUSES.includes(value as StockOrderStatus) ? [value] : [];

export function StockOrdersView({initialFilters={},canFilterOwner=false}:{initialFilters?:{status?:string;dateFrom?:string;dateTo?:string;creatorId?:string};canFilterOwner?:boolean}) {
  const router=useRouter();
  const listRequestVersion=useRef(0);
  const lastListRequestAt=useRef(0);
  const [data,setData]=useState<Payload|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [sessionExpired,setSessionExpired]=useState(false);
  const [q,setQ]=useState("");
  const [statuses,setStatuses]=useState<string[]>(()=>initialStockStatuses(initialFilters.status||""));
  const [country,setCountry]=useState("");
  const [sortBy,setSortBy]=useState("created_at");
  const [sortDir,setSortDir]=useState<"asc"|"desc">("desc");
  const [dateFrom,setDateFrom]=useState(initialFilters.dateFrom||"");
  const [dateTo,setDateTo]=useState(initialFilters.dateTo||"");
  const [userId,setUserId]=useState("");
  const [creatorId,setCreatorId]=useState(initialFilters.creatorId||"");
  const [page,setPage]=useState(1);
  const [pageSize,setPageSize]=useState(20);
  const [exportBusy,setExportBusy]=useState(false);
  const [singleExportId,setSingleExportId]=useState<string|null>(null);
  const [selectedIds,setSelectedIds]=useState<string[]>([]);
  const [pendingRemediationCount,setPendingRemediationCount]=useState(0);
  useEffect(()=>{
    if(!data?.can_view_documents||!["WAREHOUSE","ADMIN"].includes(data.profile.role)){setPendingRemediationCount(0);return;}
    let active=true;
    const check=async()=>{
      try {
        const [documents,legacy]=await Promise.all([
          fetchAllStockRemediationRows<{stock_order_id:string}>("/api/stock-orders/missing-documents"),
          fetchAllStockRemediationRows<{order:{id:string}}>("/api/stock-orders/legacy-receipt-sources"),
        ]);
        if(active)setPendingRemediationCount(new Set([...documents.map(row=>row.stock_order_id),...legacy.map(row=>row.order.id)]).size);
      } catch { if(active)setPendingRemediationCount(0); }
    };
    void check();
    window.addEventListener("focus",check);
    return()=>{active=false;window.removeEventListener("focus",check)};
  },[data?.can_view_documents,data?.profile.role]);
  async function exportSelected() {
    if(exportBusy||!data?.can_export||!selectedIds.length)return;
    setExportBusy(true);setError("");
    try {
      const params=new URLSearchParams({export:"1",sort_by:sortBy,sort_dir:sortDir});
      if(q.trim())params.set("q",q.trim());statuses.forEach(value=>params.append("statuses",value));if(country)params.set("country",country);if(userId)params.set("user_id",userId);
      if(creatorId)params.set("creator_id",creatorId);
      if(dateFrom)params.set("date_from",dateFrom);if(dateTo)params.set("date_to",dateTo);
      selectedIds.forEach(id=>params.append("id",id));
      await downloadFilteredExport(`/api/stock-orders?${params}`,batchExportFilename("备货单","zip"));
    } catch(cause) {
      if(cause instanceof Error && ["UNAUTHORIZED","SESSION_REVOKED"].includes(cause.message)) {
        setData(null);setSelectedIds([]);setSessionExpired(true);setError("登录已失效，请重新登录后再导出备货单");
      } else setError(cause instanceof Error?cause.message:"备货单导出失败");
    }
    finally {setExportBusy(false)}
  }
  async function exportOne(row:Row) {
    if(singleExportId)return;
    setSingleExportId(row.id);setError("");
    try {await downloadFilteredExport(`/api/stock-orders/${row.id}/export`,documentExportFilename(row.stock_number,"备货单","xlsx"))}
    catch(cause){
      if(cause instanceof Error && ["UNAUTHORIZED","SESSION_REVOKED"].includes(cause.message)) {
        setData(null);setSelectedIds([]);setSessionExpired(true);setError("登录已失效，请重新登录后再导出备货单");
      } else setError(cause instanceof Error?cause.message:"备货单导出失败，请稍后重试");
    }
    finally{setSingleExportId(null)}
  }
  const load=useCallback(async(silent=false)=>{
    const requestVersion=++listRequestVersion.current;
    lastListRequestAt.current=Date.now();
    if(!silent)setLoading(true); setError("");
    const params=new URLSearchParams({page:String(page),page_size:String(pageSize)});
    if(q.trim())params.set("q",q.trim()); statuses.forEach(value=>params.append("statuses",value)); if(country)params.set("country",country); if(userId)params.set("user_id",userId);
    if(creatorId)params.set("creator_id",creatorId);
    params.set("sort_by",sortBy); params.set("sort_dir",sortDir);
    if(dateFrom)params.set("date_from",dateFrom); if(dateTo)params.set("date_to",dateTo);
    try {
    const response=await fetch(`/api/stock-orders?${params}`,{cache:"no-store"});
    const body=await response.json().catch(()=>({}));
    if(requestVersion!==listRequestVersion.current)return;
    setLoading(false);
    if(!response.ok){
      if(response.status===401){setData(null);setSelectedIds([]);setSessionExpired(true);setError("登录已失效，请重新登录后查看备货单");}
      else {setData(null);setSessionExpired(false);setError(body.error||"备货单加载失败");}
      return;
    }
    setSessionExpired(false);setData(body);
    } catch {
      if(requestVersion!==listRequestVersion.current)return;
      setLoading(false);setData(null);setError("备货单加载失败，请稍后重试");
    }
  },[page,pageSize,q,statuses,country,userId,creatorId,dateFrom,dateTo,sortBy,sortDir]);
  useEffect(()=>{setSelectedIds([])},[q,statuses,country,userId,creatorId,dateFrom,dateTo]);
  const selectableIds=(data?.data||[]).filter(row=>!["DRAFT","CANCELLED"].includes(row.status)).map(row=>row.id);
  const pageSelection=selectableIds.slice(0,50);
  const allPageSelected=pageSelection.length>0&&pageSelection.every(id=>selectedIds.includes(id));
  function toggleSelection(id:string){setSelectedIds(current=>current.includes(id)?current.filter(item=>item!==id):current.length<50?[...current,id]:current)}
  function togglePageSelection(){setSelectedIds(current=>pageSelection.every(id=>current.includes(id))?current.filter(id=>!pageSelection.includes(id)):[...current,...pageSelection.filter(id=>!current.includes(id)).slice(0,50-current.length)])}
  useEffect(()=>{void load()},[load]);
  useEffect(()=>{const refresh=()=>{if(document.visibilityState==="visible"&&Date.now()-lastListRequestAt.current>=14000)void load(true)};const timer=window.setInterval(refresh,15000);window.addEventListener("focus",refresh);return()=>{window.clearInterval(timer);window.removeEventListener("focus",refresh)}},[load]);
  function toggleSort(key:string){setSortDir(sortBy===key&&sortDir==="asc"?"desc":"asc");setSortBy(key);setPage(1)}
  function SortHeader({label,column}:{label:string;column:string}){return <th aria-sort={sortBy===column?sortDir==="asc"?"ascending":"descending":"none"} className="px-4 py-3 font-medium"><button type="button" onClick={()=>toggleSort(column)} className="inline-flex items-center gap-1 whitespace-nowrap hover:text-blue-700">{label}{sortBy===column?sortDir==="asc"?<ArrowUp size={13}/>:<ArrowDown size={13}/>:<ArrowUpDown size={13} className="text-slate-400"/>}</button></th>}
  const canFilterCreator=canFilterOwner;
  const tableColumns=13+Number(Boolean(data?.can_export));
  return <main className="p-4 lg:p-6"><div className="mx-auto max-w-[1660px]">
    <header><h1 className="flex items-center gap-2 text-2xl font-bold"><ShoppingCart className="text-blue-600"/>采购管理</h1><div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-2"><p className="text-sm text-slate-500">销售员通过PI订单提交备货需求；仓库员完善备货信息并更新备货进度。备货状态不记录库存。</p>{pendingRemediationCount > 0 ? <Link href="/stock-orders/missing-documents" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1 text-sm font-medium text-amber-900 hover:bg-amber-100">待补录备货单 {pendingRemediationCount} 张</Link> : null}</div></header>
    <AppFilterBar>
      <label className="relative min-w-60 flex-1 xl:min-w-[240px]"><Search className="absolute left-3 top-3 text-slate-400" size={17}/><input value={q} onChange={e=>{setQ(e.target.value);setPage(1)}} placeholder="搜索客户名称、公司、PI/备货单号、电话或邮箱" className={`${appFieldClass} w-full pl-9`}/></label>
      <SearchableMultiSelectFilter label="备货流程状态" value={statuses} onChange={value=>{setStatuses(value);setPage(1)}} options={STOCK_FILTER_STATUSES.map(key=>({value:key,label:key==="DRAFT"?"备货草稿（待完善）":STOCK_STATUS_LABELS[key]}))} className="w-44 shrink-0"/>
      <AppSelect value={country} onChange={e=>{setCountry(e.target.value);setPage(1)}} className={`${appFieldClass} xl:w-[132px]`} aria-label="按目的国家筛选" forceSearch><option value="">全部目的国家</option>{COUNTRY_OPTIONS.map(option=><option key={option.code} value={option.code}>{option.name}</option>)}</AppSelect>
      {canFilterOwner?<UserScopeSelect permission="stock.data_all" kind="sales_owner" value={userId} onChange={value=>{setUserId(value);setPage(1)}} className={`${appFieldClass} xl:w-[176px]`} filterLabel="所属销售员" preserveImplicitDefault reserveWhileLoading custom/>:null}
      {canFilterCreator ? <UserScopeSelect permission="stock.data_all" kind="pi_creator" value={creatorId} onChange={value=>{setCreatorId(value);setPage(1)}} className={`${appFieldClass} xl:w-[176px]`} filterLabel="制单人" allLabel="全部制单人" preserveImplicitDefault reserveWhileLoading custom/> : null}
      <CompactDateRange label="创建日期" fromLabel="备货单创建开始日期" toLabel="备货单创建结束日期" from={dateFrom} to={dateTo} onFromChange={value=>{setDateFrom(value);setPage(1)}} onToChange={value=>{setDateTo(value);setPage(1)}} onMonthRangeApply={({ from, to }) => { setDateFrom(from); setDateTo(to); setPage(1); }}/>
      <button onClick={()=>{setQ("");setStatuses([]);setCountry("");setUserId("");setCreatorId("");setDateFrom("");setDateTo("");setSortBy("created_at");setSortDir("desc");setPage(1)}} className="h-10 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50">重置</button>
    </AppFilterBar>
    {data?.can_export?<div className="mt-3 flex flex-wrap items-center justify-end gap-2"><span className="text-xs text-slate-500">勾选指定正式备货单；可跨页选择，最多50张</span><RowActionMenu ariaLabel={`批量导出备货单，已选 ${selectedIds.length} 张`} label={`批量导出（${selectedIds.length}张）`}><RowActionItem disabled={exportBusy||selectedIds.length===0} onClick={()=>void exportSelected()}>{exportBusy?"正在导出…":"导出 Excel"}</RowActionItem><RowActionItem disabled={exportBusy||selectedIds.length===0} onClick={()=>window.open(`/stock-orders/batch-preview?${selectedIds.map(id=>`id=${encodeURIComponent(id)}`).join("&")}`,"_blank","noopener,noreferrer")}>导出 PDF</RowActionItem></RowActionMenu></div>:null}
    {error?<div className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}{sessionExpired?<Link href="/login?next=%2Fstock-orders" className="ml-2 font-semibold underline">前往登录</Link>:null}</div>:null}
    <section className="mt-4 overflow-hidden rounded-xl border bg-white shadow-sm">
      <div className="overflow-x-auto"><table className="w-full min-w-[1750px] text-left text-sm">
        <thead className="bg-slate-50 text-xs text-slate-600"><tr>
          {data?.can_export?<th className="w-10 px-3 py-3"><input type="checkbox" aria-label="选择本页可导出的备货单，最多50张" checked={allPageSelected} disabled={!pageSelection.length||(selectedIds.length>=50&&!pageSelection.some(id=>selectedIds.includes(id)))} onChange={togglePageSelection} className="size-4 accent-blue-600"/></th>:null}
          <SortHeader label="备货单号" column="stock_number"/>
          <SortHeader label="关联订单号" column="order_number"/>
          <th className="min-w-[110px] px-4 py-3 font-medium">客户名称</th>
          <SortHeader label="公司名称" column="customer_name"/>
          <th className="px-4 py-3 font-medium">目的国家</th>
          <SortHeader label="流程状态" column="status"/>
          <th className="w-[360px] min-w-[352px] px-4 py-3 font-medium">备货进度</th>
          <th className="whitespace-nowrap px-3 py-3 font-medium"><PiPaymentStatusHeader/></th>
          <th className="px-4 py-3 font-medium">所属销售员</th>
          <th className="px-4 py-3 font-medium">制单人</th>
          <SortHeader label="创建时间" column="created_at"/>
          <th className="sticky right-0 z-20 bg-slate-50 px-4 py-3 font-medium shadow-[-6px_0_10px_-10px_rgba(15,23,42,.45)]">操作</th>
        </tr></thead>
        <tbody>{loading ? <tr><td colSpan={tableColumns} className="h-56 text-center"><LoaderCircle className="mx-auto animate-spin text-blue-600"/></td></tr> : data?.data.length ? data.data.map(row =>
          <tr key={row.id} onDoubleClick={event=>{if(canOpenListRow(event.target))router.push(`/stock-orders/${row.id}`)}} className="group cursor-pointer border-t hover:bg-blue-50/40">
            {data?.can_export?<td className="px-3 py-3"><input type="checkbox" aria-label={`选择备货单 ${row.warehouse_reference_number||row.stock_number}`} checked={selectedIds.includes(row.id)} disabled={!selectableIds.includes(row.id)||(selectedIds.length>=50&&!selectedIds.includes(row.id))} onChange={()=>toggleSelection(row.id)} className="size-4 accent-blue-600"/></td>:null}
            <td className="px-4 py-3 text-xs"><Link href={`/stock-orders/${row.id}`} onClick={event=>event.stopPropagation()} className="font-medium text-blue-700 hover:underline">{row.stock_number}</Link></td>
            <td className="px-4 py-3 font-semibold">{data?.can_view_pi?<Link href={`/orders/${row.sales_order_id}`} onClick={event=>event.stopPropagation()} className="text-blue-700 hover:underline">{row.warehouse_reference_number || row.order_number}</Link>:row.warehouse_reference_number || row.order_number}</td>
            <td className="px-4 py-3 font-medium text-slate-900">{row.customer_name ? row.customer_detail_id ? <Link href={`/customers/${row.customer_detail_id}`} onClick={event=>event.stopPropagation()} className="text-blue-700 hover:underline">{row.customer_name}</Link> : row.customer_name : <span className="font-normal text-slate-400">未填写</span>}</td>
            <td className="max-w-52 px-4 py-3" title={row.customer_short_name}>{row.customer_detail_id && row.customer_short_name ? <Link href={`/customers/${row.customer_detail_id}`} onClick={event=>event.stopPropagation()} className="text-blue-700 hover:underline">{row.customer_short_name}</Link> : row.customer_short_name}</td>
            <td className="px-4 py-3"><CountryLabel value={row.destination_country}/></td>
            <td className="px-4 py-3"><AppStatusBadge status={row.status}>{row.status==="DRAFT"&&row.warehouse_reference_number?"已撤回，待重新提交":row.status==="DRAFT"?"备货草稿（待完善）":STOCK_STATUS_LABELS[row.status]}</AppStatusBadge></td>
            <td className="w-[360px] min-w-[352px] px-4 py-3">{row.status==="DRAFT"?<span className="text-xs text-slate-500">{row.warehouse_reference_number?"已撤回（历史）":"未提交"}</span>:<StockProgressCell progress={row.progress}/>}</td>
            <td className="px-3 py-3"><PiPaymentStatusBadge payment={row.payment_status} inactive={["DRAFT","CANCELLED"].includes(row.status)}/></td>
            <td className="px-4 py-3">{row.sales?.name||row.sales?.email||"-"}</td>
            <td className="px-4 py-3">{row.preparer?.name||row.preparer?.email||"未记录"}</td>
            <td className="px-4 py-3 text-xs text-slate-500">{new Date(row.created_at).toLocaleString("zh-CN")}</td>
            <td className="sticky right-0 z-10 bg-white px-4 py-3 shadow-[-6px_0_10px_-10px_rgba(15,23,42,.45)] group-hover:bg-blue-50"><div className="flex items-center gap-2"><Link href={`/stock-orders/${row.id}`} className="whitespace-nowrap font-medium text-blue-600 hover:underline">{row.status==="DRAFT"&&row.warehouse_reference_number?"查看撤回记录":row.status==="DRAFT"&&["WAREHOUSE","ADMIN"].includes(data?.profile.role||"")?"完善备货信息":"查看详情"}</Link><RowActionMenu ariaLabel={`备货单 ${row.warehouse_reference_number||row.order_number} 的更多操作`} label="更多">{data?.can_preview&&row.status!=="CANCELLED"?<RowActionItem onClick={()=>router.push(`/stock-orders/${row.id}/preview`)}>{row.status==="DRAFT"?row.warehouse_reference_number?"预览撤回记录":"预览草稿":data.can_export?"预览 / 打印":"预览备货单"}</RowActionItem>:null}{data?.can_export&&!["DRAFT","CANCELLED"].includes(row.status)?<><RowActionItem disabled={singleExportId!==null} onClick={()=>void exportOne(row)}>{singleExportId===row.id?"导出中…":"导出 Excel"}</RowActionItem><RowActionItem onClick={()=>window.open(`/stock-orders/${row.id}/preview?export=pdf`,"_blank","noopener,noreferrer")}>导出 PDF</RowActionItem></>:null}</RowActionMenu></div></td>
          </tr>) : <tr><td colSpan={tableColumns} className="h-56 text-center text-slate-400">暂无备货单</td></tr>}</tbody>
      </table></div>
      <AppPagination page={page} pageSize={pageSize} total={data?.count||0} itemLabel="张备货单" onPage={setPage} onPageSize={size=>{setPageSize(size);setPage(1)}}/>
    </section>
  </div></main>;
}
