import { NextRequest, NextResponse } from "next/server";
import { authErrorStatus, hasPermission, requirePermission } from "@/lib/auth/current-user";
import { piFinanceMonth, summarizePiFinance, type PiCostSource, type PiFinanceEntry } from "@/lib/finance/pi-finance";
import { convertPiReceipt } from "@/lib/finance/pi-receipt-fx";
import { loadPiCostReviewHash } from "@/lib/finance/pi-cost-review";
import { parsePiLedgerSearch } from "@/lib/finance/pi-ledger-search";
import { piRegistrationStatus } from "@/lib/finance/pi-registration-status";
import { assessPiPayment } from "@/lib/finance/pi-payment-status";
import { sqlErrorMessage } from "@/lib/sales-flow";
import { createAdminClient } from "@/lib/supabase/admin";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const date = /^\d{4}-\d{2}-\d{2}$/;
const currencyCode = /^[A-Z]{3}$/;
const settlementMonth = /^\d{4}-(0[1-9]|1[0-2])$/;
const money = (value: unknown) => typeof value === "number" && Number.isFinite(value)
  && value > 0 && value <= 99999999999999.99
  && Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;
const nonNegativeMoney = (value: unknown) => value === 0 || money(value);

async function insertEntry(admin: ReturnType<typeof createAdminClient>, row: Record<string, unknown>) {
  const { data, error } = await admin.from("pi_finance_entries").insert(row).select("id").single();
  if (!error) return data;
  if (error.code !== "23505") throw error;
  const existing = await admin.from("pi_finance_entries").select("id,created_by,sales_order_id,entry_kind,entry_date,currency,direction,reverses_entry_id,amount,amount_cny,receipt_fx_cny_per_unit,receipt_fx_order_per_unit,applied_order_amount,payment_account_id,reference_number,item_name,note")
    .eq("request_id", String(row.request_id)).maybeSingle();
  if (existing.error) throw existing.error;
  const saved = existing.data;
  if (saved && saved.created_by === row.created_by && saved.sales_order_id === row.sales_order_id
    && saved.entry_kind === row.entry_kind && saved.direction === row.direction
    && saved.entry_date === row.entry_date && saved.currency === row.currency
    && saved.reverses_entry_id === (row.reverses_entry_id ?? null)
    && Number(saved.amount) === Number(row.amount)
    && (saved.amount_cny == null ? null : Number(saved.amount_cny)) === (row.amount_cny ?? null)
    && (saved.receipt_fx_cny_per_unit == null ? null : Number(saved.receipt_fx_cny_per_unit)) === (row.receipt_fx_cny_per_unit == null ? null : Number(row.receipt_fx_cny_per_unit))
    && (saved.receipt_fx_order_per_unit == null ? null : Number(saved.receipt_fx_order_per_unit)) === (row.receipt_fx_order_per_unit == null ? null : Number(row.receipt_fx_order_per_unit))
    && Number(saved.applied_order_amount || 0) === Number(row.applied_order_amount || 0)
    && saved.payment_account_id === (row.payment_account_id ?? null)
    && saved.reference_number === (row.reference_number ?? null)
    && saved.item_name === (row.item_name ?? null)
    && saved.note === (row.note ?? null)) {
    return { id: saved.id };
  }
  throw new Error("该流水请求已登记或原流水已冲正，请刷新核对");
}

async function readAll<T>(makeQuery: (offset: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const rows: T[] = [];
  for (let offset = 0; ; offset += 1000) {
    const result = await makeQuery(offset);
    if (result.error) throw result.error;
    rows.push(...(result.data || []));
    if (!result.data || result.data.length < 1000) break;
  }
  return rows;
}

export async function GET(request: NextRequest) {
  try {
    const { account } = await requirePermission("finance.ledger.view");
    const admin = createAdminClient();
    const orderId = request.nextUrl.searchParams.get("order_id") || "";
    if (orderId && !uuid.test(orderId)) throw new Error("PI编号无效");
    if (!orderId) {
      const summaryOnly = request.nextUrl.searchParams.get("summary_only") === "1";
      const { search, from, toExclusive, currency, settlementMonth, salesUserId, registrationStatus, orderStatuses, page, pageSize } = parsePiLedgerSearch(request.nextUrl.searchParams);
      let query = admin.from("sales_orders")
        .select("id,order_number,warehouse_reference_number,customer_name_snapshot,customer_short_name,currency,total_amount,total_cny,confirmed_at,created_at,sales_user_id,status", { count: "exact" })
        .neq("status", "DRAFT").neq("status", "CANCELLED").order("created_at", { ascending: false })
        .order("id", { ascending: false });
      if (!hasPermission(account, "finance.ledger.data_all")) {
        if (salesUserId && salesUserId !== account.id) throw new Error("FORBIDDEN");
        query = query.eq("sales_user_id", account.id);
      } else if (salesUserId) query = query.eq("sales_user_id", salesUserId);
      if (currency) query = query.eq("currency", currency);
      if (orderStatuses.length) query = query.in("status", orderStatuses);
      if (search) query = query.or(`warehouse_reference_number.ilike.%${search}%,order_number.ilike.%${search}%,customer_name_snapshot.ilike.%${search}%,customer_short_name.ilike.%${search}%`);
      if (from) query = query.gte("created_at", `${from}T00:00:00+08:00`);
      if (toExclusive) query = query.lt("created_at", toExclusive);
      const result = summaryOnly || registrationStatus || settlementMonth
        ? { data: await readAll((offset) => query.range(offset, offset + 999)), count: null, error: null }
        : await query.range((page - 1) * pageSize, page * pageSize - 1);
      if (result.error) throw result.error;
      const candidates = result.data || [];
      const candidateSettlements: Array<{ sales_order_id: string; settlement_month: string }> = [];
      if (settlementMonth) {
        for (let index = 0; index < candidates.length; index += 50) {
          candidateSettlements.push(...await readAll((offset) => admin.from("pi_finance_settlement_months")
            .select("sales_order_id,settlement_month").in("sales_order_id", candidates.slice(index, index + 50).map((item) => item.id))
            .order("sales_order_id").range(offset, offset + 999)));
        }
      }
      const settlementByOrder = new Map(candidateSettlements.map((item) => [item.sales_order_id, item.settlement_month.slice(0, 7)]));
      const matchedOrders = settlementMonth ? candidates.filter((order) =>
        (settlementByOrder.get(order.id) || piFinanceMonth(order.confirmed_at || order.created_at)) === settlementMonth) : candidates;
      const pageOrders = summaryOnly ? matchedOrders : settlementMonth && !registrationStatus
        ? matchedOrders.slice((page - 1) * pageSize, page * pageSize) : matchedOrders;
      const orderIds = pageOrders.map((order) => order.id);
      const salesUserIds = [...new Set(pageOrders.map((order) => order.sales_user_id).filter((id): id is string => Boolean(id)))];
      const salesUsers = salesUserIds.length ? await readAll<{ id: string; name: string }>((offset) => admin
        .from("users").select("id,name").in("id", salesUserIds).order("id").range(offset, offset + 999)) : [];
      const stockRows = orderIds.length ? await readAll<{ id: string; sales_order_id: string }>((offset) => admin
        .from("stock_orders").select("id,sales_order_id").in("sales_order_id", orderIds).order("id").range(offset, offset + 999)) : [];
      const stockIds = stockRows.map((stock) => stock.id);
      const [lines, piLines, warehouseExpenses, financeEntries, settlements, reviews, expenseItems, commissionAdjustments] = await Promise.all([
        stockIds.length ? readAll<{ id: string; stock_order_id: string; quantity: number; shipped_quantity: number }>((offset) => admin
          .from("stock_order_items").select("id,stock_order_id,quantity,shipped_quantity")
          .in("stock_order_id", stockIds).is("pi_amendment_cancelled_at", null).order("id").range(offset, offset + 999)) : [],
        orderIds.length ? readAll<{ sales_order_id: string; quantity: number; estimated_unit_cost_cny: number | null }>((offset) => admin
          .from("sales_order_items").select("sales_order_id,quantity,estimated_unit_cost_cny")
          .in("sales_order_id", orderIds).is("pi_amendment_cancelled_at", null).order("id").range(offset, offset + 999)) : [],
        stockIds.length ? readAll<{ stock_order_id: string; packaging_cost_cny: number; shipping_expenses_cny: number; procurement_expenses_cny: number }>((offset) => admin
          .from("stock_order_expenses").select("stock_order_id,packaging_cost_cny,shipping_expenses_cny,procurement_expenses_cny")
          .in("stock_order_id", stockIds).order("stock_order_id").range(offset, offset + 999)) : [],
        orderIds.length ? readAll<PiFinanceEntry & { sales_order_id: string }>((offset) => admin
          .from("pi_finance_entries").select("sales_order_id,entry_kind,direction,amount_cny,applied_order_amount")
          .in("sales_order_id", orderIds).order("id").range(offset, offset + 999)) : [],
        orderIds.length ? readAll<{ sales_order_id: string; settlement_month: string; updated_at: string }>((offset) => admin
          .from("pi_finance_settlement_months").select("sales_order_id,settlement_month,updated_at")
          .in("sales_order_id", orderIds).order("sales_order_id").range(offset, offset + 999)) : [],
        orderIds.length ? readAll<{ sales_order_id: string; snapshot_hash: string }>((offset) => admin
          .from("pi_finance_cost_reviews").select("sales_order_id,snapshot_hash")
          .in("sales_order_id", orderIds).order("reviewed_at", { ascending: false }).order("id", { ascending: false })
          .range(offset, offset + 999)) : [],
        stockIds.length ? readAll<{ id: string; stock_order_id: string; expense_type: string; amount_cny: number; expense_item: string | null }>((offset) => admin
          .from("stock_order_expense_entries").select("id,stock_order_id,expense_type,amount_cny,expense_item")
          .in("stock_order_id", stockIds).order("id").range(offset, offset + 999)) : [],
        orderIds.length ? readAll<{ sales_order_id: string; snapshot_hash: string; amount_cny: number }>((offset) => admin
          .from("pi_finance_commission_adjustments").select("sales_order_id,snapshot_hash,amount_cny")
          .in("sales_order_id", orderIds).order("created_at", { ascending: false }).order("id", { ascending: false })
          .range(offset, offset + 999)) : [],
      ]);
      const expenseCorrections: Array<{ entry_id: string; revised_cny: number; expense_item: string | null }> = [];
      for (let index = 0; index < expenseItems.length; index += 50) {
        expenseCorrections.push(...await readAll((offset) => admin.from("stock_order_expense_entry_corrections")
          .select("entry_id,revised_cny,expense_item").in("entry_id", expenseItems.slice(index, index + 50).map((item) => item.id))
          .order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + 999)));
      }
      const latestCorrection = new Map<string, typeof expenseCorrections[number]>();
      for (const item of expenseCorrections) if (!latestCorrection.has(item.entry_id)) latestCorrection.set(item.entry_id, item);
      const latestReview = new Map<string, string>();
      for (const item of reviews) if (!latestReview.has(item.sales_order_id)) latestReview.set(item.sales_order_id, item.snapshot_hash);
      const latestCommission = new Map<string, typeof commissionAdjustments[number]>();
      for (const item of commissionAdjustments) if (!latestCommission.has(item.sales_order_id)) latestCommission.set(item.sales_order_id, item);
      const lineIds = lines.map((line) => line.id);
      const costSources: PiCostSource[] = [];
      for (let index = 0; index < lineIds.length; index += 50) {
        costSources.push(...await readAll<PiCostSource>((offset) => admin.from("supplier_receipt_allocations")
          .select("stock_order_item_id,quantity,purchase_unit_price_cny")
          .in("stock_order_item_id", lineIds.slice(index, index + 50)).order("id").range(offset, offset + 999)));
      }
      const canViewNetProfit = hasPermission(account, "finance.net_profit.view");
      const canRecordReceipt = hasPermission(account, "finance.receipts.manage");
      const canRecordExpense = hasPermission(account, "finance.expenses.manage");
      const salesPeople = hasPermission(account, "finance.ledger.data_all")
        ? await readAll<{ id: string; name: string; status: string }>((offset) => admin.from("users")
          .select("id,name,status").in("role", ["ADMIN", "SUPERVISOR", "SALES"])
          .order("name").order("id").range(offset, offset + 999)) : [];
      const orders = await Promise.all(pageOrders.map(async (order) => {
        const stockId = stockRows.find((stock) => stock.sales_order_id === order.id)?.id;
        const orderLines = lines.filter((line) => line.stock_order_id === stockId);
        const expense = warehouseExpenses.find((item) => item.stock_order_id === stockId);
        const financeInput = { orderAmount: Number(order.total_amount),
          orderTotalCny: order.total_cny == null ? null : Number(order.total_cny),
          lines: orderLines.map((line) => ({ id: line.id, quantity: Number(line.quantity) })),
          piLines: piLines.filter((line) => line.sales_order_id === order.id).map((line) => ({
            quantity: Number(line.quantity), estimated_unit_cost_cny: line.estimated_unit_cost_cny == null ? null : Number(line.estimated_unit_cost_cny) })),
          sources: costSources.filter((source) => orderLines.some((line) => line.id === source.stock_order_item_id))
            .map((source) => ({ ...source, quantity: Number(source.quantity),
              purchase_unit_price_cny: Number(source.purchase_unit_price_cny) })),
          warehouseExpenses: expense ? { packaging_cny: Number(expense.packaging_cost_cny),
            shipping_cny: Number(expense.shipping_expenses_cny), other_cny: Number(expense.procurement_expenses_cny) } : null,
          entries: financeEntries.filter((entry) => entry.sales_order_id === order.id).map((entry) => ({
            entry_kind: entry.entry_kind, direction: Number(entry.direction), amount_cny: entry.amount_cny == null ? null : Number(entry.amount_cny),
            applied_order_amount: entry.applied_order_amount == null ? null : Number(entry.applied_order_amount) })),
          allShipped: Boolean(orderLines.length && orderLines.every((line) => Number(line.shipped_quantity) >= Number(line.quantity))),
        };
        let summary = summarizePiFinance(financeInput);
        let costReviewed = false;
        if (latestReview.has(order.id)) {
          const currentHash = await loadPiCostReviewHash(admin, order.id);
          if (currentHash === latestReview.get(order.id)) {
            costReviewed = true;
            summary = summarizePiFinance({ ...financeInput, costsReviewed: true });
            const adjustment = latestCommission.get(order.id);
            if (summary.commission_reference_cny !== null && adjustment?.snapshot_hash === currentHash)
              summary.commission_reference_cny = Number(adjustment.amount_cny);
          }
        }
        const stockExpenseItems = expenseItems.filter((item) => item.stock_order_id === stockId && item.expense_type === "OTHER")
          .map((item) => ({ type: item.expense_type, name: latestCorrection.get(item.id)?.expense_item || item.expense_item,
            amount_cny: Number(latestCorrection.get(item.id)?.revised_cny ?? item.amount_cny) }))
          .filter((item) => item.amount_cny > 0);
        const settlement = settlements.find((item) => item.sales_order_id === order.id);
        const effectiveStatus = piRegistrationStatus(financeInput.entries, costReviewed);
        return { ...order, sales_user_name: salesUsers.find((user) => user.id === order.sales_user_id)?.name || null,
          registration_status: effectiveStatus,
          cost_reviewed: costReviewed,
          settlement_month: settlement?.settlement_month?.slice(0, 7) || piFinanceMonth(order.confirmed_at || order.created_at),
          settlement_updated_at: settlement?.updated_at || null,
          summary: { ...summary,
          actual_purchase_cost_cny: canViewNetProfit ? summary.actual_purchase_cost_cny : null,
          net_profit_cny: canViewNetProfit ? summary.net_profit_cny : null,
          net_profit_rate_pct: canViewNetProfit ? summary.net_profit_rate_pct : null },
          warehouse_costs: expense ? { packaging_cny: Number(expense.packaging_cost_cny),
            shipping_cny: Number(expense.shipping_expenses_cny), other_cny: Number(expense.procurement_expenses_cny),
            items: stockExpenseItems } : null };
      }));
      const filteredOrders = registrationStatus ? orders.filter((order) => order.registration_status === registrationStatus) : orders;
      if (summaryOnly) {
        const byCurrency: Record<string, { pi_amount: number; received_amount: number }> = {};
        let commissionCny = 0;
        let commissionPending = 0;
        for (const order of filteredOrders) {
          const key = order.currency || "CNY";
          const amounts = byCurrency[key] ?? { pi_amount: 0, received_amount: 0 };
          amounts.pi_amount += Number(order.total_amount);
          amounts.received_amount += Number(order.summary.received_order_currency);
          byCurrency[key] = amounts;
          if (order.summary.commission_reference_cny === null) commissionPending++;
          else commissionCny += Number(order.summary.commission_reference_cny);
        }
        return NextResponse.json({ total: filteredOrders.length, by_currency: byCurrency,
          commission_cny: Math.round(commissionCny * 100) / 100, commission_pending: commissionPending });
      }
      return NextResponse.json({ orders: registrationStatus ? filteredOrders.slice((page - 1) * pageSize, page * pageSize) : filteredOrders,
        total: registrationStatus ? filteredOrders.length : settlementMonth ? matchedOrders.length : result.count || 0, page, page_size: pageSize,
        can_view_net_profit: canViewNetProfit, can_record_receipt: canRecordReceipt,
        can_record_expense: canRecordExpense, sales_people: salesPeople });
    }
    const { data: order, error: orderError } = await admin.from("sales_orders")
      .select("id,order_number,warehouse_reference_number,customer_name_snapshot,customer_short_name,currency,total_amount,total_cny,payment_shipment_control_required,payment_account_id,status,pi_revision,confirmed_at,created_at,sales_user_id")
      .eq("id", orderId).maybeSingle();
    if (orderError) throw orderError;
    if (!order) return NextResponse.json({ error: "PI不存在" }, { status: 404 });
    if (!hasPermission(account, "finance.ledger.data_all") && order.sales_user_id !== account.id) throw new Error("FORBIDDEN");
    // The cost snapshot is independent of the read models below and is the
    // slowest part of the drawer; overlap it with the other database reads.
    const reviewHashPromise = loadPiCostReviewHash(admin, orderId);
    const piLinesPromise = readAll<{ quantity: number; estimated_unit_cost_cny: number | null }>((offset) => admin
      .from("sales_order_items").select("quantity,estimated_unit_cost_cny")
      .eq("sales_order_id", orderId).is("pi_amendment_cancelled_at", null).order("id").range(offset, offset + 999));
    const { data: stock, error: stockError } = await admin.from("stock_orders")
      .select("id,status").eq("sales_order_id", orderId).maybeSingle();
    if (stockError) throw stockError;
    const stockId = stock?.id || "";
    const [{ data: stockLines, error: lineError }, { data: expenses, error: expenseError }] = stockId
      ? await Promise.all([
        admin.from("stock_order_items").select("id,line_number,item_name,quantity,shipped_quantity,pi_amendment_cancelled_at")
          .eq("stock_order_id", stockId).is("pi_amendment_cancelled_at", null),
        admin.from("stock_order_expenses")
          .select("packaging_cost_cny,shipping_expenses_cny,procurement_expenses_cny")
          .eq("stock_order_id", stockId).maybeSingle(),
      ]) : [{ data: [], error: null }, { data: null, error: null }];
    if (lineError) throw lineError;
    if (expenseError) throw expenseError;
    const lineIds = (stockLines || []).map((line) => line.id);
    const sourcesPromise = Promise.all(Array.from({ length: Math.ceil(lineIds.length / 50) }, (_, chunk) =>
      readAll<PiCostSource>((offset) => admin.from("supplier_receipt_allocations")
        .select("stock_order_item_id,quantity,purchase_unit_price_cny")
        .in("stock_order_item_id", lineIds.slice(chunk * 50, chunk * 50 + 50))
        .order("id").range(offset, offset + 999))));
    const entriesPromise = readAll<PiFinanceEntry & { id: string; request_id: string; entry_date: string;
      currency: string; amount: number; receipt_fx_order_per_unit: number | null;
      payment_account_id: string | null; reference_number: string | null;
      item_name: string | null; note: string | null; reverses_entry_id: string | null;
      created_by: string; created_at: string }>((offset) => admin.from("pi_finance_entries")
      .select("id,request_id,entry_kind,entry_date,currency,amount,amount_cny,receipt_fx_cny_per_unit,receipt_fx_order_per_unit,applied_order_amount,payment_account_id,reference_number,item_name,note,direction,reverses_entry_id,created_by,created_at")
      .eq("sales_order_id", orderId).order("created_at", { ascending: true }).order("id")
      .range(offset, offset + 999));
    const canRecordReceipt = hasPermission(account, "finance.receipts.manage");
    const [piLines, sourceChunks, entries, accounts, policyResult, reviewHash, reviewResult, settlementResult, commissionResult, allReleases, releaseValidResult] = await Promise.all([
      piLinesPromise,
      sourcesPromise,
      entriesPromise,
      canRecordReceipt ? admin.from("pi_payment_accounts")
        .select("id,label,currency,active").order("label") : Promise.resolve(null),
      admin.from("pi_shipment_policy").select("allow_partial_paid_handoff").eq("id", true).single(),
      reviewHashPromise,
      admin.from("pi_finance_cost_reviews").select("snapshot_hash,reviewed_at").eq("sales_order_id", orderId)
        .order("reviewed_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle(),
      admin.from("pi_finance_settlement_months").select("settlement_month,updated_at").eq("sales_order_id", orderId).maybeSingle(),
      admin.from("pi_finance_commission_adjustments").select("snapshot_hash,amount_cny,reason,created_at")
        .eq("sales_order_id", orderId).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle(),
      readAll<{ id: string; status: string; reason_code: string; reason: string; receipt_reference: string | null;
        confirmed_by: string; confirmed_at: string; expires_at: string; revoked_by: string | null;
        revoked_at: string | null; revocation_note: string | null; pi_revision: number; pi_currency: string;
        pi_total_amount: number; receipt_count: number; received_amount: number }>((offset) => admin
        .from("pi_shipment_releases").select("id,status,reason_code,reason,receipt_reference,confirmed_by,confirmed_at,expires_at,revoked_by,revoked_at,revocation_note,pi_revision,pi_currency,pi_total_amount,receipt_count,received_amount")
        .eq("sales_order_id", orderId).order("confirmed_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + 999)),
      admin.rpc("pi_shipment_release_is_valid", { p_order_id: orderId }),
    ]);
    const sources = sourceChunks.flat();
    if (accounts?.error) throw accounts.error;
    const summary = summarizePiFinance({
      orderAmount: Number(order.total_amount), orderTotalCny: order.total_cny == null ? null : Number(order.total_cny),
      lines: (stockLines || []).map((line) => ({ id: line.id, quantity: Number(line.quantity) })),
      piLines: piLines.map((line) => ({ quantity: Number(line.quantity),
        estimated_unit_cost_cny: line.estimated_unit_cost_cny == null ? null : Number(line.estimated_unit_cost_cny) })),
      sources: sources.map((source) => ({ ...source, quantity: Number(source.quantity),
        purchase_unit_price_cny: Number(source.purchase_unit_price_cny) })),
      warehouseExpenses: expenses ? { packaging_cny: Number(expenses.packaging_cost_cny),
        shipping_cny: Number(expenses.shipping_expenses_cny), other_cny: Number(expenses.procurement_expenses_cny) } : null,
      entries: entries.map((entry) => ({ entry_kind: entry.entry_kind, direction: Number(entry.direction),
        amount_cny: entry.amount_cny == null ? null : Number(entry.amount_cny), applied_order_amount: entry.applied_order_amount == null ? null : Number(entry.applied_order_amount) })),
      allShipped: Boolean(stockLines?.length && stockLines.every((line) => Number(line.shipped_quantity) >= Number(line.quantity))),
    });
    const canViewNetProfit = hasPermission(account, "finance.net_profit.view");
    const { data: shipmentPolicy, error: policyError } = policyResult;
    if (policyError) throw policyError;
    const paymentStatus = assessPiPayment({ id: order.id, currency: order.currency,
      total_amount: Number(order.total_amount), created_at: order.created_at,
      payment_shipment_control_required: order.payment_shipment_control_required }, entries.filter((entry) => entry.entry_kind === "RECEIPT")
      .map((entry) => ({ sales_order_id: order.id, currency: entry.currency,
        direction: Number(entry.direction), applied_order_amount: entry.applied_order_amount,
        receipt_fx_order_per_unit: entry.receipt_fx_order_per_unit })),
      shipmentPolicy.allow_partial_paid_handoff);
    if (releaseValidResult.error) throw releaseValidResult.error;
    const receiptEntries = entries.filter((entry) => entry.entry_kind === "RECEIPT");
    const activeRelease = releaseValidResult.data === true ? allReleases.find((row) =>
      row.status === "CONFIRMED" && Date.parse(row.expires_at) > Date.now()
      && Number(row.pi_revision) === Number(order.pi_revision) && row.pi_currency === order.currency
      && Number(row.pi_total_amount) === Number(order.total_amount)
      && Number(row.receipt_count) === receiptEntries.length
      && Math.round(Number(row.received_amount) * 100) === Math.round(paymentStatus.received * 100)) : null;
    const recentReleases = allReleases.slice(0, 10);
    const visibleReleases = activeRelease && !recentReleases.some((row) => row.id === activeRelease.id)
      ? [activeRelease, ...recentReleases] : recentReleases;
    const actorIds = [...new Set(visibleReleases.flatMap((row) =>
      [row.confirmed_by, row.revoked_by].filter((id): id is string => Boolean(id))))];
    const actorResult = actorIds.length ? await admin.from("users").select("id,name,email").in("id", actorIds) : null;
    if (actorResult?.error) throw actorResult.error;
    const actorNames = new Map((actorResult?.data || []).map((actor) => [actor.id, actor.name || actor.email]));
    const shipmentReleases = visibleReleases.map((row) => ({ ...row,
      confirmed_by_name: actorNames.get(row.confirmed_by) || "已离职用户",
      revoked_by_name: row.revoked_by ? actorNames.get(row.revoked_by) || "已离职用户" : null }));
    const hasRemainingStock = (stockLines || []).some((line) => Number(line.shipped_quantity) < Number(line.quantity));
    const effectivePaymentStatus = releaseValidResult.data === true
      && (paymentStatus.state === "PARTIAL" || paymentStatus.state === "PARTIAL_BLOCKED")
      ? { ...paymentStatus, state: "RELEASED" as const } : paymentStatus;
    const { data: latestReview, error: reviewError } = reviewResult;
    if (reviewError) throw reviewError;
    const { data: settlement, error: settlementError } = settlementResult;
    if (settlementError) throw settlementError;
    const reviewed = latestReview?.snapshot_hash === reviewHash;
    const { data: commissionAdjustment, error: commissionError } = commissionResult;
    if (commissionError) throw commissionError;
    const reviewedSummary = reviewed ? summarizePiFinance({
      orderAmount: Number(order.total_amount), orderTotalCny: order.total_cny == null ? null : Number(order.total_cny),
      lines: (stockLines || []).map((line) => ({ id: line.id, quantity: Number(line.quantity) })),
      piLines: piLines.map((line) => ({ quantity: Number(line.quantity),
        estimated_unit_cost_cny: line.estimated_unit_cost_cny == null ? null : Number(line.estimated_unit_cost_cny) })),
      sources: sources.map((source) => ({ ...source, quantity: Number(source.quantity),
        purchase_unit_price_cny: Number(source.purchase_unit_price_cny) })),
      warehouseExpenses: expenses ? { packaging_cny: Number(expenses.packaging_cost_cny),
        shipping_cny: Number(expenses.shipping_expenses_cny), other_cny: Number(expenses.procurement_expenses_cny) } : null,
      entries: entries.map((entry) => ({ entry_kind: entry.entry_kind, direction: Number(entry.direction),
        amount_cny: entry.amount_cny == null ? null : Number(entry.amount_cny), applied_order_amount: entry.applied_order_amount == null ? null : Number(entry.applied_order_amount) })),
      allShipped: Boolean(stockLines?.length && stockLines.every((line) => Number(line.shipped_quantity) >= Number(line.quantity))),
      costsReviewed: true,
    }) : summary;
    const activeAdjustment = reviewedSummary.commission_reference_cny !== null && commissionAdjustment?.snapshot_hash === reviewHash
      ? commissionAdjustment : null;
    return NextResponse.json({ order, entries, payment_accounts: accounts?.data || [], payment_status: effectivePaymentStatus,
      shipment_releases: shipmentReleases,
      active_release_id: activeRelease?.id || null,
      can_manage_shipment_release: hasPermission(account, "finance.shipment_release.manage"),
      shipment_release_block_reason: !stock ? "备货单尚未生成，暂无可放行的交货任务"
        : !hasRemainingStock ? "产品已全部交货代，无需再次放行"
          : order.status === "DRAFT" || order.status === "CANCELLED" ? "PI尚未生效，不能放行" : null,
      commission_adjustment: activeAdjustment,
      settlement_month: settlement?.settlement_month?.slice(0, 7) || piFinanceMonth(order.confirmed_at || order.created_at),
      settlement_updated_at: settlement?.updated_at || null,
      cost_review: { reviewed,
        snapshot_hash: hasPermission(account, "finance.expenses.manage") ? reviewHash : null,
        reviewed_at: reviewed ? latestReview.reviewed_at : null },
      summary: {
      ...reviewedSummary,
      commission_reference_cny: activeAdjustment ? Number(activeAdjustment.amount_cny) : reviewedSummary.commission_reference_cny,
      actual_purchase_cost_cny: canViewNetProfit ? reviewedSummary.actual_purchase_cost_cny : null,
      net_profit_cny: canViewNetProfit ? reviewedSummary.net_profit_cny : null,
      net_profit_rate_pct: canViewNetProfit ? reviewedSummary.net_profit_rate_pct : null,
    }, can_view_net_profit: canViewNetProfit,
    can_record_receipt: canRecordReceipt,
    can_record_expense: hasPermission(account, "finance.expenses.manage") });
  } catch (error) {
    const message = sqlErrorMessage(error, "PI财务数据加载失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}

export async function POST(request: NextRequest) {
  try {
    await requirePermission("finance.ledger.view");
    const body = await request.json() as Record<string, unknown>;
    if (body.action !== "REVERSE" && body.action !== "RECORD" && body.action !== "CONFIRM_COSTS" && body.action !== "SET_SETTLEMENT_MONTH" && body.action !== "ADJUST_COMMISSION") throw new Error("流水操作类型无效");
    const action = body.action;
    const admin = createAdminClient();
    if (action === "ADJUST_COMMISSION") {
      const { account } = await requirePermission("finance.expenses.manage");
      const orderId = String(body.sales_order_id || "");
      const expectedHash = String(body.expected_snapshot_hash || "");
      const reason = String(body.reason || "").trim();
      const adjustmentAmount = body.amount_cny;
      if (!uuid.test(orderId) || !/^[0-9a-f]{64}$/.test(expectedHash)
        || !nonNegativeMoney(adjustmentAmount) || reason.length < 2 || reason.length > 500)
        throw new Error("请填写有效的提成金额和调整原因");
      const { data: order, error: orderError } = await admin.from("sales_orders")
        .select("id,status,sales_user_id,total_amount").eq("id", orderId).maybeSingle();
      if (orderError) throw orderError;
      if (!order || order.status === "DRAFT" || order.status === "CANCELLED") throw new Error("PI不存在或不可调整提成");
      if (!hasPermission(account, "finance.ledger.data_all") && order.sales_user_id !== account.id) throw new Error("FORBIDDEN");
      const currentHash = await loadPiCostReviewHash(admin, orderId);
      if (currentHash !== expectedHash) throw new Error("PI或费用数据已更新，请刷新后重试");
      const { data: review, error: reviewError } = await admin.from("pi_finance_cost_reviews")
        .select("snapshot_hash").eq("sales_order_id", orderId)
        .order("reviewed_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
      if (reviewError) throw reviewError;
      if (review?.snapshot_hash !== currentHash) throw new Error("请先核齐当前费用后再调整提成");
      const receipts = await readAll<{ direction: number; applied_order_amount: number }>((offset) => admin
        .from("pi_finance_entries").select("direction,applied_order_amount")
        .eq("sales_order_id", orderId).eq("entry_kind", "RECEIPT").order("id").range(offset, offset + 999));
      const receivedCents = receipts.reduce((sum, entry) => sum + Number(entry.direction) * Math.round(Number(entry.applied_order_amount) * 100), 0);
      if (receivedCents < Math.round(Number(order.total_amount) * 100)) throw new Error("PI尚未足额回款，不能确认应计提成金额");
      const { data, error } = await admin.from("pi_finance_commission_adjustments")
        .insert({ sales_order_id: orderId, snapshot_hash: currentHash, amount_cny: adjustmentAmount,
          reason, created_by: account.id }).select("id").single();
      if (error) throw error;
      return NextResponse.json({ adjustment: data }, { status: 201 });
    }
    if (action === "SET_SETTLEMENT_MONTH") {
      const { account } = await requirePermission("finance.expenses.manage");
      const orderId = String(body.sales_order_id || "");
      const month = String(body.settlement_month || "");
      const expected = body.expected_updated_at;
      if (!uuid.test(orderId) || !settlementMonth.test(month)
        || expected !== null && (typeof expected !== "string" || Number.isNaN(Date.parse(expected)))) {
        throw new Error("结算月份或版本信息无效");
      }
      const { data: order, error: orderError } = await admin.from("sales_orders")
        .select("id,status,sales_user_id").eq("id", orderId).maybeSingle();
      if (orderError) throw orderError;
      if (!order || order.status === "DRAFT" || order.status === "CANCELLED") throw new Error("PI不存在或不可设置结算月份");
      if (!hasPermission(account, "finance.ledger.data_all") && order.sales_user_id !== account.id) throw new Error("FORBIDDEN");
      const value = `${month}-01`;
      if (expected === null) {
        const { data, error } = await admin.from("pi_finance_settlement_months")
          .insert({ sales_order_id: orderId, settlement_month: value, updated_by: account.id })
          .select("settlement_month,updated_at").single();
        if (error?.code === "23505") throw new Error("结算月份已被其他人修改，请刷新后重试");
        if (error) throw error;
        return NextResponse.json({ settlement_month: data.settlement_month.slice(0, 7), settlement_updated_at: data.updated_at });
      }
      const { data, error } = await admin.from("pi_finance_settlement_months")
        .update({ settlement_month: value, updated_by: account.id, updated_at: new Date().toISOString() })
        .eq("sales_order_id", orderId).eq("updated_at", expected)
        .select("settlement_month,updated_at").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("结算月份已被其他人修改，请刷新后重试");
      return NextResponse.json({ settlement_month: data.settlement_month.slice(0, 7), settlement_updated_at: data.updated_at });
    }
    if (action === "CONFIRM_COSTS") {
      const { account } = await requirePermission("finance.expenses.manage");
      const orderId = String(body.sales_order_id || "");
      const expectedHash = String(body.expected_snapshot_hash || "");
      if (!uuid.test(orderId) || !/^[0-9a-f]{64}$/.test(expectedHash)) throw new Error("财务核齐信息无效");
      const { data: order, error: orderError } = await admin.from("sales_orders")
        .select("id,status,sales_user_id").eq("id", orderId).maybeSingle();
      if (orderError) throw orderError;
      if (!order || order.status === "DRAFT" || order.status === "CANCELLED") throw new Error("PI不存在或不可核齐");
      if (!hasPermission(account, "finance.ledger.data_all") && order.sales_user_id !== account.id) throw new Error("FORBIDDEN");
      const currentHash = await loadPiCostReviewHash(admin, orderId);
      if (currentHash !== expectedHash) throw new Error("PI或费用数据已更新，请刷新后重新核对");
      const { data, error } = await admin.from("pi_finance_cost_reviews")
        .insert({ sales_order_id: orderId, snapshot_hash: currentHash, reviewed_by: account.id })
        .select("id").single();
      if (error) throw error;
      return NextResponse.json({ review: data }, { status: 201 });
    }
    if (action === "REVERSE") {
      const entryId = String(body.entry_id || "");
      const requestId = String(body.request_id || "");
      const reason = String(body.reason || "").trim();
      if (!uuid.test(entryId) || !uuid.test(requestId) || reason.length < 2 || reason.length > 500) throw new Error("请选择原流水并填写冲正原因");
      const { data: original, error: originalError } = await admin.from("pi_finance_entries")
        .select("*").eq("id", entryId).maybeSingle();
      if (originalError) throw originalError;
      if (!original || original.direction !== 1) throw new Error("原流水不存在或不能冲正");
      const { account } = await requirePermission(original.entry_kind === "RECEIPT" ? "finance.receipts.manage" : "finance.expenses.manage");
      if (!hasPermission(account, "finance.ledger.data_all")) {
        const owner = await admin.from("sales_orders").select("sales_user_id").eq("id", original.sales_order_id).single();
        if (owner.error) throw owner.error;
        if (owner.data.sales_user_id !== account.id) throw new Error("FORBIDDEN");
      }
      const data = await insertEntry(admin, {
        request_id: requestId, sales_order_id: original.sales_order_id, entry_kind: original.entry_kind,
        entry_date: new Date().toISOString().slice(0, 10), currency: original.currency,
        amount: original.amount, amount_cny: original.amount_cny, receipt_fx_cny_per_unit: original.receipt_fx_cny_per_unit,
        receipt_fx_order_per_unit: original.receipt_fx_order_per_unit,
        applied_order_amount: original.applied_order_amount, payment_account_id: original.payment_account_id,
        reference_number: original.reference_number, item_name: original.item_name,
        note: reason, direction: -1, reverses_entry_id: original.id, created_by: account.id,
      });
      return NextResponse.json({ entry: data }, { status: 201 });
    }
    const kind = String(body.entry_kind || "");
    if (!["RECEIPT", "INTERNATIONAL_LOGISTICS", "OTHER_COST"].includes(kind)) throw new Error("请选择有效的流水类型");
    const { account } = await requirePermission(kind === "RECEIPT" ? "finance.receipts.manage" : "finance.expenses.manage");
    const orderId = String(body.sales_order_id || "");
    const requestId = String(body.request_id || "");
    const entryDate = String(body.entry_date || "");
    const currency = String(body.currency || "").toUpperCase();
    const itemName = String(body.item_name || "").trim();
    const reference = String(body.reference_number || "").trim();
    const note = String(body.note || "").trim();
    const amount = body.amount;
    const receiptFx = kind === "RECEIPT" && currency !== "CNY" ? String(body.receipt_fx_cny_per_unit ?? "") : null;
    const amountCny = kind === "RECEIPT" ? currency === "CNY" ? amount
      : convertPiReceipt(Number(amount), receiptFx) : body.amount_cny;
    if (!uuid.test(orderId) || !uuid.test(requestId) || !date.test(entryDate)
      || !currencyCode.test(currency) || !money(amount)
      || note.length > 500 || reference.length > 120
      || kind === "OTHER_COST" && (itemName.length < 2 || itemName.length > 100)
      || kind !== "OTHER_COST" && itemName.length > 0) throw new Error("请填写有效的日期、金额、币种及费用项目");
    const { data: order, error: orderError } = await admin.from("sales_orders")
      .select("id,status,currency,sales_user_id,payment_account_id").eq("id", orderId).maybeSingle();
    if (orderError) throw orderError;
    if (!order || order.status === "CANCELLED") throw new Error("PI不存在或已取消");
    if (!hasPermission(account, "finance.ledger.data_all") && order.sales_user_id !== account.id) throw new Error("FORBIDDEN");
    const orderFx = kind === "RECEIPT" && currency !== order.currency
      ? order.currency === "CNY" ? receiptFx : String(body.receipt_fx_order_per_unit ?? "") : null;
    const applied = kind === "RECEIPT" ? currency === order.currency ? amount
      : order.currency === "CNY" ? amountCny : convertPiReceipt(Number(amount), orderFx) : null;
    if (kind === "RECEIPT" && !money(applied)) throw new Error("本笔回款抵扣PI的金额无效，请核对汇率");
    if (kind === "RECEIPT" && currency !== "CNY" && (amountCny === null || !money(amountCny))) {
      throw new Error("外币回款须填写有效的本笔收款汇率，折算人民币金额须大于零");
    }
    if (kind !== "RECEIPT" && (currency !== "CNY" || !money(amountCny) || amountCny !== amount)) {
      throw new Error("国际物流费和报销费用须按人民币金额登记");
    }
    const paymentAccountId = kind === "RECEIPT" ? String(body.payment_account_id || "") : null;
    if (kind === "RECEIPT" && (!paymentAccountId || !uuid.test(paymentAccountId))) throw new Error("请选择实际到账账户");
    if (paymentAccountId) {
      const { data: paymentAccount, error } = await admin.from("pi_payment_accounts")
        .select("id").eq("id", paymentAccountId).eq("currency", currency).eq("active", true).maybeSingle();
      if (error) throw error;
      if (!paymentAccount) throw new Error("收款账户未启用或币种与实际入账不符");
    }
    const data = await insertEntry(admin, {
      request_id: requestId, sales_order_id: orderId, entry_kind: kind, entry_date: entryDate,
      currency, amount, amount_cny: amountCny, receipt_fx_cny_per_unit: receiptFx,
      receipt_fx_order_per_unit: orderFx,
      applied_order_amount: kind === "RECEIPT" ? applied : null,
      payment_account_id: paymentAccountId, reference_number: reference || null,
      item_name: kind === "OTHER_COST" ? itemName : null, note: note || null,
      direction: 1, created_by: account.id,
    });
    return NextResponse.json({ entry: data }, { status: 201 });
  } catch (error) {
    const message = sqlErrorMessage(error, "PI财务流水保存失败");
    return NextResponse.json({ error: message }, { status: authErrorStatus(message) || 400 });
  }
}
