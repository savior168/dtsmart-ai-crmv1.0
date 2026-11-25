export type ReceiptSourceSummaryInput = {
  stock_order_item_id: string;
  supplier_code: string;
  note_number: string;
  correction_of: string | null;
  remaining_quantity: number;
};

export type ReceiptPurchasePriceSummaryInput = {
  stock_order_item_id: string;
  supplier_code: string;
  note_number: string;
  purchase_unit_price_cny: number | null;
  correction_of: string | null;
  remaining_quantity: number;
};

export function calculateActiveReceiptQuantity(
  originalQuantity: number,
  correctedAwayQuantity: number,
  returnedPhysicallyPendingCredit: number,
) {
  if (![originalQuantity, correctedAwayQuantity, returnedPhysicallyPendingCredit].every((value) => Number.isSafeInteger(value) && value >= 0)) return 0;
  return Math.max(0, originalQuantity - correctedAwayQuantity - returnedPhysicallyPendingCredit);
}

/** Summarize currently active physical source quantities by supplier delivery note. */
export function summarizeReceiptSources(
  receipts: ReceiptSourceSummaryInput[],
  itemId: string,
) {
  const quantities = new Map<string, { supplier_code: string; note_number: string; quantity: number }>();
  for (const receipt of receipts) {
    if (receipt.stock_order_item_id !== itemId || receipt.correction_of || receipt.remaining_quantity <= 0) continue;
    const supplierCode = receipt.supplier_code.trim();
    const noteNumber = receipt.note_number.trim();
    if (!supplierCode || !noteNumber || !Number.isSafeInteger(receipt.remaining_quantity)) continue;
    const key = `${supplierCode}\u0000${noteNumber}`;
    const current = quantities.get(key);
    quantities.set(key, {
      supplier_code: supplierCode,
      note_number: noteNumber,
      quantity: (current?.quantity || 0) + receipt.remaining_quantity,
    });
  }
  return [...quantities.values()]
    .filter((source) => source.quantity > 0)
    .sort((left, right) => left.supplier_code.localeCompare(right.supplier_code, "zh-CN")
      || left.note_number.localeCompare(right.note_number, "zh-CN"));
}

/** Show active receipt prices by the supplier delivery note that owns each price. */
export function summarizeReceiptPurchasePrices(
  receipts: ReceiptPurchasePriceSummaryInput[],
  itemId: string,
) {
  const prices = new Map<string, {
    supplier_code: string;
    note_number: string;
    purchase_unit_price_cny: number | null;
    quantity: number;
  }>();
  for (const receipt of receipts) {
    if (receipt.stock_order_item_id !== itemId || receipt.correction_of || receipt.remaining_quantity <= 0) continue;
    const supplierCode = receipt.supplier_code.trim();
    const noteNumber = receipt.note_number.trim();
    const unitPrice = receipt.purchase_unit_price_cny === null ? null : Number(receipt.purchase_unit_price_cny);
    if (!supplierCode || !noteNumber || (unitPrice !== null && (!Number.isFinite(unitPrice) || unitPrice < 0))
      || !Number.isSafeInteger(receipt.remaining_quantity)) continue;
    const key = `${supplierCode}\u0000${noteNumber}\u0000${unitPrice ?? "missing"}`;
    const current = prices.get(key);
    prices.set(key, {
      supplier_code: supplierCode,
      note_number: noteNumber,
      purchase_unit_price_cny: unitPrice,
      quantity: (current?.quantity || 0) + receipt.remaining_quantity,
    });
  }
  return [...prices.values()].sort((left, right) => left.supplier_code.localeCompare(right.supplier_code, "zh-CN")
    || left.note_number.localeCompare(right.note_number, "zh-CN")
    || (left.purchase_unit_price_cny ?? Number.POSITIVE_INFINITY) - (right.purchase_unit_price_cny ?? Number.POSITIVE_INFINITY));
}
