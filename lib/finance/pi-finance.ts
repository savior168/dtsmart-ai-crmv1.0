export type PiFinanceEntry = {
  entry_kind: "RECEIPT" | "INTERNATIONAL_LOGISTICS" | "OTHER_COST";
  direction: number;
  amount_cny: number | null;
  applied_order_amount: number | null;
};

export function piFinanceMonth(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit" }).formatToParts(date);
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}`;
}

export type PiCostLine = { id: string; quantity: number };
export type PiSalesCostLine = { quantity: number; estimated_unit_cost_cny: number | null };
export type PiCostSource = {
  stock_order_item_id: string;
  quantity: number;
  purchase_unit_price_cny: number;
};

export function summarizePiFinance(input: {
  orderAmount: number;
  orderTotalCny: number | null;
  lines: PiCostLine[];
  piLines: PiSalesCostLine[];
  sources: PiCostSource[];
  warehouseExpenses: { packaging_cny: number; shipping_cny: number; other_cny: number } | null;
  entries: PiFinanceEntry[];
  allShipped: boolean;
  costsReviewed?: boolean;
}) {
  const cents = (value: number) => Math.round(value * 100);
  const amount = (value: number) => cents(value) / 100;
  const receiptEntries = input.entries.filter((entry) => entry.entry_kind === "RECEIPT");
  const receiptApplied = receiptEntries.reduce((sum, entry) => sum + cents(entry.direction * Number(entry.applied_order_amount || 0)), 0) / 100;
  const unconvertedReceiptCents = receiptEntries.filter((entry) => entry.amount_cny === null)
    .reduce((sum, entry) => sum + cents(entry.direction * Number(entry.applied_order_amount || 0)), 0);
  const receiptCny = unconvertedReceiptCents !== 0 ? null
    : receiptEntries.reduce((sum, entry) => sum + cents(entry.direction * entry.amount_cny!), 0) / 100;
  const logistics = input.entries.filter((entry) => entry.entry_kind === "INTERNATIONAL_LOGISTICS")
    .reduce((sum, entry) => sum + cents(entry.direction * entry.amount_cny!), 0) / 100;
  const financeOther = input.entries.filter((entry) => entry.entry_kind === "OTHER_COST")
    .reduce((sum, entry) => sum + cents(entry.direction * entry.amount_cny!), 0) / 100;
  const due = amount(input.orderAmount - receiptApplied);
  let latestCents = 0;
  let purchaseCents = 0;
  let sourceComplete = input.lines.length > 0;
  let latestComplete = input.piLines.length > 0;
  for (const line of input.piLines) {
    const unitCost = line.estimated_unit_cost_cny;
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0 || unitCost === null
      || !Number.isFinite(unitCost) || unitCost < 0 || !Number.isSafeInteger(cents(unitCost))
      || Math.abs(unitCost * 100 - cents(unitCost)) >= 1e-7) {
      latestComplete = false;
      continue;
    }
    latestCents += line.quantity * cents(unitCost);
  }
  for (const line of input.lines) {
    const sources = input.sources.filter((source) => source.stock_order_item_id === line.id);
    const quantity = sources.reduce((sum, source) => sum + source.quantity, 0);
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0 || quantity !== line.quantity) sourceComplete = false;
    for (const source of sources) {
      const validMoney = (value: number) => Number.isFinite(value) && value >= 0
        && Number.isSafeInteger(cents(value)) && Math.abs(value * 100 - cents(value)) < 1e-7;
      if (!Number.isSafeInteger(source.quantity) || !validMoney(source.purchase_unit_price_cny)) sourceComplete = false;
      else purchaseCents += source.quantity * cents(source.purchase_unit_price_cny);
    }
  }
  const warehouse = input.warehouseExpenses;
  const warehouseValid = warehouse && [warehouse.packaging_cny, warehouse.shipping_cny, warehouse.other_cny]
    .every((value) => Number.isFinite(value) && value >= 0 && Number.isSafeInteger(cents(value)));
  const warehouseCents = warehouseValid
    ? cents(warehouse.packaging_cny) + cents(warehouse.shipping_cny) + cents(warehouse.other_cny) : null;
  const salesCents = input.orderTotalCny !== null && Number.isFinite(input.orderTotalCny)
    && input.orderTotalCny > 0 && Number.isSafeInteger(cents(input.orderTotalCny)) ? cents(input.orderTotalCny) : null;
  const expenseCents = warehouseCents === null ? null : warehouseCents + cents(logistics) + cents(financeOther);
  const costReady = input.allShipped && sourceComplete && warehouseCents !== null;
  const paidCents = receiptCny !== null && receiptCny > 0 && due <= 0 ? cents(receiptCny) : null;
  const canFinalize = costReady && paidCents !== null;
  const grossReady = input.allShipped && latestComplete && paidCents !== null && expenseCents !== null;
  const grossCents = grossReady ? paidCents! - latestCents - expenseCents! : null;
  const settlementReady = grossReady && sourceComplete && input.costsReviewed === true;
  const settlementCents = settlementReady && receiptCny !== null && receiptCny > 0 ? cents(receiptCny) - latestCents - expenseCents! : null;
  const netCents = canFinalize && expenseCents !== null ? paidCents! - purchaseCents - expenseCents : null;
  return {
    received_order_currency: receiptApplied,
    received_cny: receiptCny,
    outstanding_order_currency: due,
    latest_cost_cny: latestComplete ? latestCents / 100 : null,
    actual_purchase_cost_cny: sourceComplete ? purchaseCents / 100 : null,
    warehouse_expenses_cny: warehouseCents === null ? null : warehouseCents / 100,
    international_logistics_cny: logistics,
    finance_other_cny: financeOther,
    gross_profit_cny: grossCents === null ? null : grossCents / 100,
    profit_rate_pct: grossCents === null ? null : grossCents / paidCents! * 100,
    commission_reference_cny: settlementReady ? grossCents! / 100 : null,
    settlement_profit_cny: settlementCents === null ? null : settlementCents / 100,
    receipt_difference_cny: salesCents === null || due > 0 || receiptCny === null || receiptCny <= 0 ? null : (cents(receiptCny) - salesCents) / 100,
    net_profit_cny: netCents === null ? null : netCents / 100,
    net_profit_rate_pct: netCents === null ? null : netCents / paidCents! * 100,
    calculation_ready: costReady && latestComplete,
  };
}
