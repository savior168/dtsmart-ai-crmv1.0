import { createAdminClient } from "@/lib/supabase/admin";
import { piCostReviewHash } from "@/lib/finance/pi-cost-review-hash";

export async function loadPiCostReviewHash(admin: ReturnType<typeof createAdminClient>, orderId: string) {
  const orderResult = await admin.from("sales_orders").select("*").eq("id", orderId).single();
  if (orderResult.error) throw orderResult.error;
  const stockResult = await admin.from("stock_orders").select("*").eq("sales_order_id", orderId).maybeSingle();
  if (stockResult.error) throw stockResult.error;
  const stockId = stockResult.data?.id;
  const readAll = async (table: "sales_order_items" | "stock_order_items" | "pi_finance_entries") => {
    const rows: Record<string, unknown>[] = [];
    for (let offset = 0; ; offset += 1000) {
      const query = admin.from(table).select("*");
      const result = table === "sales_order_items" ? await query.eq("sales_order_id", orderId).range(offset, offset + 999)
        : table === "stock_order_items" ? await query.eq("stock_order_id", stockId!).range(offset, offset + 999)
          : await query.eq("sales_order_id", orderId).range(offset, offset + 999);
      if (result.error) throw result.error;
      rows.push(...(result.data || []));
      if (!result.data || result.data.length < 1000) break;
    }
    return rows;
  };
  const [orderLines, stockLines, entries, expensesResult] = await Promise.all([
    readAll("sales_order_items"),
    stockId ? readAll("stock_order_items") : Promise.resolve([]),
    readAll("pi_finance_entries"),
    stockId ? admin.from("stock_order_expenses").select("*").eq("stock_order_id", stockId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (expensesResult.error) throw expensesResult.error;
  const stockLineIds = stockLines.map((line) => String(line.id));
  const sources: Record<string, unknown>[] = [];
  for (let index = 0; index < stockLineIds.length; index += 50) {
    for (let offset = 0; ; offset += 1000) {
      const result = await admin.from("supplier_receipt_allocations").select("*")
        .in("stock_order_item_id", stockLineIds.slice(index, index + 50)).range(offset, offset + 999);
      if (result.error) throw result.error;
      sources.push(...(result.data || []));
      if (!result.data || result.data.length < 1000) break;
    }
  }
  return piCostReviewHash({ order: orderResult.data, orderLines, stock: stockResult.data,
    stockLines, sources, expenses: expensesResult.data, entries });
}
