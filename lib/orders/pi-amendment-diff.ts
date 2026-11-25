export type PiAmendmentLine = {
  id: string;
  line_number?: number | null;
  item_name: string;
  brand: string;
  model: string;
  quality: string;
  quality_en?: string | null;
  description?: string | null;
  description_en?: string | null;
  description_zh?: string | null;
  preparation_requirement?: string | null;
  internal_note?: string | null;
  quantity: number;
  unit_price_cny: number;
  estimated_unit_cost_cny: number;
};

export type StockLineProgress = { received_quantity: number; prepared_quantity?: number; shipped_quantity: number };

export type PiLineChange = {
  id: string;
  kind: "ADDED" | "REMOVED" | "REPLACED" | "QUANTITY" | "PRICE" | "SPEC";
  before: PiAmendmentLine | null;
  after: PiAmendmentLine | null;
  // Every post-start amendment needs warehouse acknowledgement. This flag
  // additionally means existing physical stock must be reconciled first.
  physical_reconciliation_required: boolean;
};

function sameProduct(a: PiAmendmentLine, b: PiAmendmentLine) {
  return a.item_name === b.item_name && a.brand === b.brand
    && a.model === b.model && a.quality === b.quality
    && (a.quality_en ?? "") === (b.quality_en ?? "");
}

export function diffPiAmendment(
  before: PiAmendmentLine[],
  after: PiAmendmentLine[],
  progress: Map<string, StockLineProgress>,
): PiLineChange[] {
  const oldIds = new Set(before.map((line) => line.id));
  const newIds = new Set(after.map((line) => line.id));
  if (oldIds.size !== before.length || newIds.size !== after.length
    || [...before, ...after].some((line) => !line.id || !Number.isSafeInteger(line.quantity)
      || line.quantity <= 0 || !Number.isFinite(line.unit_price_cny)
      || line.unit_price_cny < 0 || !Number.isFinite(line.estimated_unit_cost_cny)
      || line.estimated_unit_cost_cny < 0)) {
    throw new Error("PI产品明细存在重复行或无效数量、价格");
  }
  const previous = new Map(before.map((line) => [line.id, line]));
  const next = new Map(after.map((line) => [line.id, line]));
  const changes: PiLineChange[] = [];
  for (const line of before) {
    const updated = next.get(line.id) || null;
    const state = progress.get(line.id) || { received_quantity: 0, shipped_quantity: 0 };
    if (!Number.isSafeInteger(state.received_quantity) || !Number.isSafeInteger(state.shipped_quantity)
      || state.received_quantity < 0 || state.shipped_quantity < 0
      || state.shipped_quantity > state.received_quantity
      || state.received_quantity > line.quantity) throw new Error("备货进度无效");
    const kinds: PiLineChange["kind"][] = !updated ? ["REMOVED"]
      : [
        ...(!sameProduct(line, updated) ? ["REPLACED" as const] : []),
        ...(line.quantity !== updated.quantity ? ["QUANTITY" as const] : []),
        ...(line.unit_price_cny !== updated.unit_price_cny
          || line.estimated_unit_cost_cny !== updated.estimated_unit_cost_cny ? ["PRICE" as const] : []),
        ...((line.description ?? "") !== (updated.description ?? "")
          || (line.description_en ?? "") !== (updated.description_en ?? "")
          || (line.description_zh ?? "") !== (updated.description_zh ?? "")
          || (line.preparation_requirement ?? "") !== (updated.preparation_requirement ?? "")
          || (line.internal_note ?? "") !== (updated.internal_note ?? "") ? ["SPEC" as const] : []),
      ];
    const prepared = state.prepared_quantity || 0;
    if (!Number.isSafeInteger(prepared) || prepared < 0 || prepared > state.received_quantity) {
      throw new Error("备货进度无效");
    }
    if (kinds.length && state.shipped_quantity > 0) {
      throw new Error(`第 ${line.line_number ?? line.id} 项已有交货代数量，不允许修改或删除`);
    }
    if (kinds.includes("REMOVED") && (state.received_quantity > 0 || prepared > 0)) {
      throw new Error(`第 ${line.line_number ?? line.id} 项已有回货或理货数量，不能直接删除；请先由仓库核对并处理实物`);
    }
    if (updated && kinds.includes("QUANTITY") && updated.quantity < Math.max(state.received_quantity, prepared)) {
      throw new Error(`第 ${line.line_number ?? line.id} 项变更后数量不能低于已回货/理货数量（${Math.max(state.received_quantity, prepared)} 件）`);
    }
    if (updated && kinds.includes("REPLACED") && (state.received_quantity > 0 || prepared > 0)) {
      throw new Error(`第 ${line.line_number ?? line.id} 项已有回货，不能直接替换产品类型/品牌/型号/质量；请先由仓库处理实物`);
    }
    for (const kind of kinds) changes.push({ id: line.id, kind, before: line, after: updated,
      physical_reconciliation_required: state.received_quantity > 0
        && (kind === "REMOVED" || kind === "REPLACED" || kind === "SPEC"
          || kind === "QUANTITY" && updated !== null && updated.quantity < state.received_quantity),
    });
  }
  for (const line of after) if (!previous.has(line.id)) {
    changes.push({ id: line.id, kind: "ADDED", before: null, after: line,
      physical_reconciliation_required: false });
  }
  return changes;
}
