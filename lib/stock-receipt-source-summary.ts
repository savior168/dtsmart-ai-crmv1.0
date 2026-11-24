export type ReceiptSourceSummaryInput = {
  stock_order_item_id: string;
  supplier_code: string;
  note_number: string;
  quantity: number;
};

/** Summarize signed receipt ledger rows by their actual supplier delivery note. */
export function summarizeReceiptSources(
  receipts: ReceiptSourceSummaryInput[],
  itemId: string,
) {
  const quantities = new Map<string, { supplier_code: string; note_number: string; quantity: number }>();
  for (const receipt of receipts) {
    if (receipt.stock_order_item_id !== itemId) continue;
    const supplierCode = receipt.supplier_code.trim();
    const noteNumber = receipt.note_number.trim();
    if (!supplierCode || !noteNumber || !Number.isSafeInteger(receipt.quantity)) continue;
    const key = `${supplierCode}\u0000${noteNumber}`;
    const current = quantities.get(key);
    quantities.set(key, {
      supplier_code: supplierCode,
      note_number: noteNumber,
      quantity: (current?.quantity || 0) + receipt.quantity,
    });
  }
  return [...quantities.values()]
    .filter((source) => source.quantity > 0)
    .sort((left, right) => left.supplier_code.localeCompare(right.supplier_code, "zh-CN")
      || left.note_number.localeCompare(right.note_number, "zh-CN"));
}
