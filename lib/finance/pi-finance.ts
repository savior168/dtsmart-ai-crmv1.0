export type PiFinanceEntry = {
  entry_kind: "RECEIPT" | "INTERNATIONAL_LOGISTICS" | "OTHER_COST";
  direction: number;
  amount_cny: number;
  applied_order_amount: number | null;
};

export type PiCostLine = { id: string; quantity: number };
export type PiCostSource = {
  stock_order_item_id: string;
  quantity: number;
  purchase_unit_price_cny: number;
  warehouse_actual_unit_cost_cny: number | null;
};

export function summarizePiFinance(input: {
  orderAmount: number;
  orderTotalCny: number | null;
  lines: PiCostLine[];
  sources: PiCostSource[];
  warehouseExpenses: { packaging_cny: number; shipping_cny: number; other_cny: number } | null;
  entries: PiFinanceEntry[];
  allShipped: boolean;
}) {
  const cents = (value: number) => Math.round(value * 100);
  const amount = (value: number) => cents(value) / 100;
  const receiptEntries = input.entries.filter((entry) => entry.entry_kind === "RECEIPT");
  const receiptApplied = receiptEntries.reduce((sum, entry) => sum + cents(entry.direction * Number(entry.applied_order_amount || 0)), 0) / 100;
  const receiptCny = receiptEntries.reduce((sum, entry) => sum + cents(entry.direction * entry.amount_cny), 0) / 100;
  const logistics = input.entries.filter((entry) => entry.entry_kind === "INTERNATIONAL_LOGISTICS")
    .reduce((sum, entry) => sum + cents(entry.direction * entry.amount_cny), 0) / 100;
  const financeOther = input.entries.filter((entry) => entry.entry_kind === "OTHER_COST")
    .reduce((sum, entry) => sum + cents(entry.direction * entry.amount_cny), 0) / 100;
  const due = amount(input.orderAmount - receiptApplied);
  let latestCents = 0;
  let purchaseCents = 0;
  let sourceComplete = input.lines.length > 0;
  let latestComplete = sourceComplete;
  for (const line of input.lines) {
    const sources = input.sources.filter((source) => source.stock_order_item_id === line.id);
    const quantity = sources.reduce((sum, source) => sum + source.quantity, 0);
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0 || quantity !== line.quantity) sourceComplete = false;
    for (const source of sources) {
      const validMoney = (value: number) => Number.isFinite(value) && value >= 0
        && Number.isSafeInteger(cents(value)) && Math.abs(value * 100 - cents(value)) < 1e-7;
      if (!Number.isSafeInteger(source.quantity) || !validMoney(source.purchase_unit_price_cny)) sourceComplete = false;
      else purchaseCents += source.quantity * cents(source.purchase_unit_price_cny);
      if (source.warehouse_actual_unit_cost_cny === null || !validMoney(source.warehouse_actual_unit_cost_cny)) latestComplete = false;
      else latestCents += source.quantity * cents(source.warehouse_actual_unit_cost_cny);
    }
  }
  if (!sourceComplete) latestComplete = false;
  const warehouse = input.warehouseExpenses;
  const warehouseValid = warehouse && [warehouse.packaging_cny, warehouse.shipping_cny, warehouse.other_cny]
    .every((value) => Number.isFinite(value) && value >= 0 && Number.isSafeInteger(cents(value)));
  const warehouseCents = warehouseValid
    ? cents(warehouse.packaging_cny) + cents(warehouse.shipping_cny) + cents(warehouse.other_cny) : null;
  const salesCents = input.orderTotalCny !== null && Number.isFinite(input.orderTotalCny)
    && input.orderTotalCny > 0 && Number.isSafeInteger(cents(input.orderTotalCny)) ? cents(input.orderTotalCny) : null;
  const expenseCents = warehouseCents === null ? null : warehouseCents + cents(logistics) + cents(financeOther);
  const canFinalize = input.allShipped && sourceComplete && warehouseCents !== null && salesCents !== null;
  return {
    received_order_currency: receiptApplied,
    received_cny: receiptCny,
    outstanding_order_currency: due,
    latest_cost_cny: sourceComplete && latestComplete ? latestCents / 100 : null,
    actual_purchase_cost_cny: sourceComplete ? purchaseCents / 100 : null,
    warehouse_expenses_cny: warehouseCents === null ? null : warehouseCents / 100,
    international_logistics_cny: logistics,
    finance_other_cny: financeOther,
    commission_reference_cny: canFinalize && latestComplete && expenseCents !== null
      ? (salesCents! - latestCents - expenseCents) / 100 : null,
    net_profit_cny: canFinalize && expenseCents !== null
      ? (salesCents! - purchaseCents - expenseCents) / 100 : null,
    calculation_ready: canFinalize && latestComplete,
  };
}
