"use client";

import { useState } from "react";
import { AppDialog, DialogActions } from "@/components/ui/app-dialog";
import { parsePiClipboardTsv, parsePiProductRows } from "@/lib/pi-product-import";
import { diffPiAmendment, type PiAmendmentLine } from "@/lib/orders/pi-amendment-diff";
import { warehousePiAmendment, type PiAmendmentRecord, type WarehousePiChange } from "@/lib/orders/pi-amendment-view";
import { PI_REQUIREMENT_IMAGE_COUNT_LIMIT_PER_LINE, PI_REQUIREMENT_IMAGE_LIMIT } from "@/lib/pi-requirement-image";

type Editable = PiAmendmentLine & { line_number: number | null; unit_price_payment?: number; requirement_image_count?: number };
const moneyValid = (value: number) => Number.isFinite(value) && value >= 0
  && value <= 999999999999.99 && Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;
const lineLabel = (line: { item_name?: unknown; brand?: unknown; model?: unknown; quality?: unknown } | null) => line
  ? [line.item_name, line.brand, line.model, line.quality].filter(Boolean).join(" · ") : "—";

export function PiAmendmentSalesPanel({ orderId, revision, items, progress, amendments,
  currency, fxRate,
  appliedCount, canRequest, onUpdated }: {
  orderId: string; revision: number; items: Editable[];
  currency: string; fxRate: number;
  progress: Array<{ line_number: number; received_quantity: number; prepared_quantity: number; shipped_quantity: number }>;
  amendments: PiAmendmentRecord[]; appliedCount: number; canRequest: boolean; onUpdated: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<Editable[] | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [imagesByItem, setImagesByItem] = useState<Record<string, File[]>>({});
  const [pendingSubmissionId, setPendingSubmissionId] = useState<string | null>(null);
  const [resumingPendingImages, setResumingPendingImages] = useState(false);
  const [resumeInitialCounts, setResumeInitialCounts] = useState<Record<string, number>>({});
  const originalById = new Map(items.map((item) => [item.id, item]));
  const removedItems = draft ? items.filter((item) => !draft.some((row) => row.id === item.id)) : [];
  const changedItems = draft?.filter((row) => {
    const original = originalById.get(row.id);
    return original && (Number(row.quantity) !== Number(original.quantity)
      || Number(row.unit_price_cny) !== Number(original.unit_price_cny)
      || Number(row.estimated_unit_cost_cny) !== Number(original.estimated_unit_cost_cny));
  }) || [];
  const addedCount = draft?.filter((row) => !originalById.has(row.id)).length || 0;
  const progressByLine = new Map(progress.map((row) => [row.line_number, row]));
  const locked = new Set(items.filter((item) => item.line_number !== null
    && Number(progressByLine.get(item.line_number)?.shipped_quantity || 0) > 0).map((item) => item.id));
  function edit(index: number, key: keyof Editable, value: string | number) {
    setDraft((current) => current?.map((row, rowIndex) => rowIndex === index
      ? { ...row, [key]: value, ...(key === "unit_price_cny" ? { unit_price_payment: currency === "CNY" ? Number(value) : fxRate > 0 ? Math.round(Number(value) * fxRate * 100) / 100 : 0 } : {}) }
      : row) || null);
  }
  function importPastedRows(text: string) {
    try {
      if (!draft || !text.trim()) throw new Error("请先复制产品明细表格并粘贴");
      const parsed = parsePiProductRows(parsePiClipboardTsv(text), fxRate, currency);
      if (draft.length + parsed.length > 500) throw new Error("每张PI最多500条产品明细，请分批处理");
      const additions: Editable[] = parsed.map((row) => ({
        id: crypto.randomUUID(), line_number: null,
        item_name: row.item_name, brand: row.brand, model: row.model, quality: row.quality,
        description: row.description, description_zh: row.description_zh,
        preparation_requirement: row.preparation_requirement, internal_note: row.internal_note,
        quantity: Number(row.quantity || 0), unit_price_cny: Number(row.unit_price_cny || 0),
        unit_price_payment: Number(row.unit_price_payment || 0),
        estimated_unit_cost_cny: Number(row.estimated_unit_cost_cny || 0),
      }));
      setDraft((current) => current ? [...current, ...additions] : current);
      const incomplete = parsed.filter((row) => !row.item_name || !row.brand || !row.model || !row.quality
        || !row.quantity || row.unit_price_cny === "" || row.estimated_unit_cost_cny === "").length;
      setPasteOpen(false); setPasteText("");
      setError(incomplete ? `已追加 ${additions.length} 行，其中 ${incomplete} 行必填资料不完整，请补齐后提交变更。` : "");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "表格识别失败"); }
  }
  async function pasteRows() {
    setError("");
    try {
      if (!navigator.clipboard?.readText) throw new Error("clipboard-unavailable");
      const text = await navigator.clipboard.readText();
      if (!text.trim()) throw new Error("clipboard-empty");
      importPastedRows(text);
    } catch { setPasteOpen(true); }
  }
  async function withdraw(requestId: string) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/orders/${orderId}/amendments?request_id=${encodeURIComponent(requestId)}`, { method: "DELETE" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "撤回变更失败");
      await onUpdated();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "撤回变更失败"); }
    finally { setBusy(false); }
  }
  function selectImages(itemId: string, files: FileList | null) {
    if (!files?.length) return;
    const selected = [...files];
    const current = imagesByItem[itemId] || [];
    const previouslyUploaded = resumingPendingImages ? resumeInitialCounts[itemId] || 0 : 0;
    const expected = resumingPendingImages ? draft?.find((row) => row.id === itemId)?.requirement_image_count : null;
    if (current.length + selected.length + previouslyUploaded > (expected ?? PI_REQUIREMENT_IMAGE_COUNT_LIMIT_PER_LINE)
      || selected.some((file) => !["image/jpeg", "image/png", "image/webp"].includes(file.type)
        || file.size <= 0 || file.size > PI_REQUIREMENT_IMAGE_LIMIT)) {
      setError("每项最多 3 张理货图片；仅支持不超过 5MB 的 JPG、PNG 或 WebP");
      return;
    }
    setImagesByItem((previous) => ({ ...previous, [itemId]: [...current, ...selected] }));
    setError("");
  }
  function closeDraft() {
    if (busy) return;
    const needsRefresh = Boolean(pendingSubmissionId);
    setDraft(null); setPendingSubmissionId(null); setResumingPendingImages(false);
    setResumeInitialCounts({}); setImagesByItem({});
    if (needsRefresh) void onUpdated().catch(() => setError("申请已保存，请刷新页面查看待上传图片"));
  }
  async function submit() {
    if (!draft || busy) return;
    try {
      if (!reason.trim() || reason.length > 500 || draft.length < 1 || draft.length > 500
        || draft.some((row) => !row.item_name.trim() || !row.brand.trim() || !row.model.trim()
          || !row.quality.trim()
          || !Number.isSafeInteger(Number(row.quantity)) || Number(row.quantity) <= 0
          || !moneyValid(Number(row.unit_price_cny)) || !moneyValid(Number(row.estimated_unit_cost_cny)))) {
        throw new Error("请填写变更原因、必填产品资料、整数数量及准确的人民币单价");
      }
      const proposed = draft.map((row) => ({ ...row, quantity: Number(row.quantity),
        unit_price_cny: Number(row.unit_price_cny),
        estimated_unit_cost_cny: Number(row.estimated_unit_cost_cny),
        ...(!originalById.has(row.id) ? { requirement_image_count: (imagesByItem[row.id] || []).length } : {}) }));
      const progressMap = new Map(items.map((row) => [row.id, {
        received_quantity: Number(progressByLine.get(row.line_number || -1)?.received_quantity || 0),
        prepared_quantity: Number(progressByLine.get(row.line_number || -1)?.prepared_quantity || 0),
        shipped_quantity: Number(progressByLine.get(row.line_number || -1)?.shipped_quantity || 0),
      }]));
      const changes = diffPiAmendment(items, proposed, progressMap);
      if (!changes.length) throw new Error("请先修改至少一项产品");
      if (changes.every((change) => change.kind === "PRICE")) {
        throw new Error("仅修改售价或销售成本无需仓库确认。请关闭弹窗，在对应产品行使用「更正价格」；多项产品请逐项更正并留痕。");
      }
      setBusy(true); setError("");
      let requestId = pendingSubmissionId;
      if (!requestId) {
        const response = await fetch(`/api/orders/${orderId}/amendments`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expected_revision: revision, items: proposed, reason: reason.trim() }),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || "变更申请失败");
        requestId = body.amendment.id;
        setPendingSubmissionId(requestId);
      }
      const imageEndpoint = `/api/orders/${orderId}/amendments/${requestId}/images`;
      const uploadedResponse = await fetch(imageEndpoint, { cache: "no-store" });
      const uploadedBody = await uploadedResponse.json().catch(() => ({}));
      if (!uploadedResponse.ok) throw new Error(uploadedBody.error || "读取已上传图片失败");
      for (const row of proposed) {
        const selected = imagesByItem[row.id] || [];
        const uploaded = (uploadedBody.images || []).filter((image: { pi_amendment_item_id: string }) => image.pi_amendment_item_id === row.id).length;
        const expected = pendingSubmissionId && resumingPendingImages
          ? Number(draft.find((item) => item.id === row.id)?.requirement_image_count || 0)
          : Number(row.requirement_image_count || 0);
        const uploadOffset = resumingPendingImages ? uploaded - (resumeInitialCounts[row.id] || 0) : uploaded;
        if (resumingPendingImages && (resumeInitialCounts[row.id] || 0) + selected.length !== expected)
          throw new Error(`第 ${row.line_number || "新增"} 项还需选择 ${Math.max(0, expected - (resumeInitialCounts[row.id] || 0))} 张理货图片`);
        if (uploadOffset < 0 || uploadOffset > selected.length) throw new Error("附件状态已变化，请刷新后重试");
        for (const file of selected.slice(uploadOffset)) {
          const form = new FormData();
          form.set("item_id", row.id); form.set("file", file);
          const response = await fetch(imageEndpoint, { method: "POST", body: form });
          const body = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(body.error || "理货图片上传失败");
        }
      }
      const finalized = await fetch(imageEndpoint, { method: "PATCH" });
      const finalizedBody = await finalized.json().catch(() => ({}));
      if (!finalized.ok) throw new Error(finalizedBody.error || "理货图片未上传完整");
      setPendingSubmissionId(null); setResumingPendingImages(false); setResumeInitialCounts({}); setImagesByItem({}); setDraft(null); setReason("");
      await onUpdated();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "变更申请失败"); }
    finally { setBusy(false); }
  }
  return <section className="border-t p-5" aria-label="PI订单变更">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 className="font-semibold">订单变更 · 已生效 {appliedCount}/3 次</h2>
        <p className="mt-1 text-xs text-slate-600">仅创建人可申请，须仓库确认后生效。已交货代行不可修改；数量不得低于已回货/理货数，有实物的行不能删除或替换产品身份。</p></div>
      {canRequest ? <button type="button" onClick={() => { setError(""); setImagesByItem({}); setPendingSubmissionId(null); setResumingPendingImages(false); setResumeInitialCounts({}); setDraft(items.map((row) => ({ ...row }))); }}
        className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">申请变更</button> : null}
    </div>
    <div className="mt-3 space-y-2">{amendments.map((record) => {
      const view = warehousePiAmendment(record);
      return <div key={record.id} className={`rounded-lg border p-3 text-sm ${record.status === "PENDING" ? "border-amber-300 bg-amber-50" : "bg-slate-50"}`}>
        <p className="font-medium">{record.status === "PENDING" ? "待仓库确认" : record.status === "APPLIED" ? `已生效 · PI v${record.applied_revision}` : record.status === "WITHDRAWN" ? "申请已撤回" : "已驳回"} · {new Date(record.created_at).toLocaleString("zh-CN")}</p>
        <p className="mt-1 text-slate-600">原因：{record.reason}</p><AmendmentChanges changes={view.changes} images={record.requirement_images}/>
        {record.status === "PENDING" && !record.requirement_images_ready ? <div className="mt-2 text-amber-800">理货图片尚未上传完毕，仓库暂不能确认。
          <button type="button" disabled={busy} onClick={() => { setError(""); setImagesByItem({}); setDraft(record.proposed_items as Editable[]); setReason(record.reason); setPendingSubmissionId(record.id); setResumingPendingImages(true); setResumeInitialCounts(Object.fromEntries((record.requirement_images || []).map((image) => [image.pi_amendment_item_id, (record.requirement_images || []).filter((entry) => entry.pi_amendment_item_id === image.pi_amendment_item_id).length]))); }} className="ml-2 font-medium text-blue-700 underline">继续上传图片</button>
        </div> : null}
        {record.status === "PENDING" ? <button type="button" disabled={busy} onClick={() => void withdraw(record.id)} className="mt-2 rounded border border-slate-300 px-2 py-1 text-xs disabled:opacity-50">撤回待确认申请</button> : null}
        {record.decision_note ? <p className="mt-1 text-slate-600">仓库说明：{record.decision_note}</p> : null}
      </div>;
    })}</div>
    {error && !draft ? <p role="alert" className="mt-2 rounded bg-rose-50 p-2 text-sm text-rose-700">{error}</p> : null}
    <AppDialog open={draft !== null} title="申请PI订单变更" description="仓库确认后同步更新 PI 与备货单。已交货代行不可修改；数量不得低于已回货/理货数；有实物的行不能删除或替换产品身份。新增同类产品也会作为独立行登记。" onClose={closeDraft} width="max-w-[96vw]">
      {draft ? <form onSubmit={(event) => { event.preventDefault(); void submit(); }} className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-2 text-xs" aria-live="polite">
          <span className="rounded bg-emerald-50 px-2 py-1 text-emerald-800">新增 {addedCount}</span>
          <span className="rounded bg-amber-50 px-2 py-1 text-amber-800">已修改 {changedItems.length}</span>
          <span className="rounded bg-rose-50 px-2 py-1 text-rose-800">拟删除 {removedItems.length}</span>
          <span className="text-slate-500">彩色标记仅为本次申请草稿；仓库确认前不会改动正式订单。</span>
        </div>
        {removedItems.length ? <div className="flex flex-wrap items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs text-rose-900" aria-label="拟删除产品">
          <strong>拟删除：</strong>{removedItems.map((item) => <span key={item.id} className="rounded border border-rose-200 bg-white px-2 py-1">
            原第 {item.line_number} 项 · {lineLabel(item)} · {item.quantity} 件
            <button type="button" onClick={() => setDraft((current) => current ? [...current, item].sort((a, b) => (a.line_number ?? Infinity) - (b.line_number ?? Infinity)) : current)} className="ml-2 font-medium text-blue-700">撤销删除</button>
          </span>)}</div> : null}
        <div className="max-h-[50vh] overflow-auto rounded-lg border border-slate-200">
          <table className="w-full min-w-[2050px] text-left text-xs">
            <thead className="bg-slate-50/70"><tr>{["序号", "产品类型 *", "产品品牌 *", "产品型号 *", "产品质量 *", "产品描述", "产品质量/描述补充（展示给后端）", "成本单价（CNY） *", "销售单价（CNY） *", ...(currency !== "CNY" ? [`销售单价（${currency || "付款币种"}）`] : []), "数量 *", "销售金额（CNY）", ...(currency !== "CNY" ? [`销售金额（${currency || "付款币种"}）`] : []), "总利润（CNY）", "利润率", "理货要求", "销售备注", "操作"].map((head) => <th key={head} className="whitespace-nowrap px-2 py-3 font-medium">{head}</th>)}</tr></thead>
            <tbody>{draft.map((row, index) => {
              const isLocked = locked.has(row.id);
              const isExisting = row.line_number !== null;
              const original = originalById.get(row.id);
              const isAdded = !original;
              const quantityChanged = original && Number(row.quantity) !== Number(original.quantity);
              const costChanged = original && Number(row.estimated_unit_cost_cny) !== Number(original.estimated_unit_cost_cny);
              const saleChanged = original && Number(row.unit_price_cny) !== Number(original.unit_price_cny);
              const isChanged = quantityChanged || costChanged || saleChanged;
              const qty = Number(row.quantity) || 0;
              const lineProgress = progressByLine.get(row.line_number || -1);
              const received = Number(lineProgress?.received_quantity || 0);
              const prepared = Number(lineProgress?.prepared_quantity || 0);
              const minQuantity = Math.max(1, received, prepared);
              const cannotDelete = isExisting && (received > 0 || prepared > 0 || isLocked);
              const sale = Number(row.unit_price_cny) || 0;
              const cost = Number(row.estimated_unit_cost_cny) || 0;
              const paymentPrice = currency === "CNY" ? sale : Number(row.unit_price_payment ?? (fxRate > 0 ? Math.round(sale / fxRate * 100) / 100 : 0));
              const inputClass = "h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900 disabled:bg-slate-100";
              const textCell = (key: "item_name" | "brand" | "model" | "quality" | "description" | "description_zh", label: string, optional = false) => <td key={key} className="px-1.5 py-1.5"><input aria-label={`第${index + 1}行${label}`} disabled={isLocked || isExisting} required={!optional} value={String(row[key] || "")} onChange={(event) => edit(index, key, event.target.value)} className={`${inputClass} w-36`} /></td>;
              return <tr key={row.id} className={`border-t align-middle ${isLocked ? "border-slate-100 bg-slate-50" : isAdded ? "border-emerald-200 bg-emerald-50/70" : isChanged ? "border-amber-200 bg-amber-50/70" : "border-slate-100"}`}>
                <td className="whitespace-nowrap px-2 py-1.5">{row.line_number || index + 1}{isLocked ? <span className="mt-1 block text-[11px] text-slate-500">已交货代·锁定</span> : isAdded ? <span className="mt-1 block font-medium text-emerald-700">新增</span> : isChanged ? <span className="mt-1 block font-medium text-amber-700">已修改</span> : null}</td>
                {textCell("item_name", "产品类型")}{textCell("brand", "产品品牌")}{textCell("model", "产品型号")}{textCell("quality", "产品质量")}{textCell("description", "产品描述", true)}{textCell("description_zh", "产品质量/描述补充（展示给后端）", true)}
                <td className="px-1.5 py-1.5"><input disabled={isLocked} aria-label={`第${index + 1}行成本单价（CNY）`} type="number" min="0" step="0.01" value={Number(row.estimated_unit_cost_cny)} onChange={(event) => edit(index, "estimated_unit_cost_cny", Number(event.target.value))} className={`${inputClass} w-28 ${costChanged ? "border-amber-400 !bg-amber-50" : ""}`} /></td>
                <td className="px-1.5 py-1.5"><input disabled={isLocked} aria-label={`第${index + 1}行销售单价（CNY）`} type="number" min="0" step="0.01" value={Number(row.unit_price_cny)} onChange={(event) => edit(index, "unit_price_cny", Number(event.target.value))} className={`${inputClass} w-28 ${saleChanged ? "border-amber-400 !bg-amber-50" : ""}`} /></td>
                {currency !== "CNY" ? <td className="whitespace-nowrap px-2 py-1.5">{currency} {paymentPrice.toFixed(2)}</td> : null}
                <td className="px-1.5 py-1.5"><input disabled={isLocked} aria-label={`第${index + 1}行数量`} type="number" min={minQuantity} step="1" value={qty} onChange={(event) => edit(index, "quantity", Number(event.target.value))} className={`${inputClass} w-20 ${quantityChanged ? "border-amber-400 !bg-amber-50" : ""}`} />{isExisting && (received || prepared) ? <span className="mt-1 block max-w-28 text-[10px] leading-4 text-amber-700">回货 {received} · 理货 {prepared}；最少 {minQuantity}</span> : null}</td>
                <td className="whitespace-nowrap px-2 py-1.5 font-medium">CNY {(sale * qty).toFixed(2)}</td>
                {currency !== "CNY" ? <td className="whitespace-nowrap px-2 py-1.5 font-medium text-blue-700">{currency} {(paymentPrice * qty).toFixed(2)}</td> : null}
                <td className="whitespace-nowrap px-2 py-1.5">CNY {((sale - cost) * qty).toFixed(2)}</td>
                <td className="whitespace-nowrap px-2 py-1.5">{sale > 0 ? `${((sale - cost) / sale * 100).toFixed(2)}%` : "—"}</td>
                <td className="min-w-56 px-1.5 py-1.5"><input disabled={isLocked || isExisting || Boolean(pendingSubmissionId)} aria-label={`第${index + 1}行理货要求`} value={row.preparation_requirement || ""} onChange={(event) => edit(index, "preparation_requirement", event.target.value)} className={`${inputClass} w-52`} />
                  {isAdded ? <div className="mt-1 max-w-52 text-[11px]"><label className="cursor-pointer text-blue-700">＋ 上传理货图片<input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={Boolean(pendingSubmissionId && !resumingPendingImages)} onChange={(event) => { selectImages(row.id, event.target.files); event.target.value = ""; }} className="sr-only" /></label>
                    {(imagesByItem[row.id] || []).map((file, fileIndex) => <div key={`${file.name}-${fileIndex}`} className="flex items-center gap-1"><span className="truncate" title={file.name}>{file.name}</span>{!pendingSubmissionId ? <button type="button" onClick={() => setImagesByItem((previous) => ({ ...previous, [row.id]: (previous[row.id] || []).filter((_, index) => index !== fileIndex) }))} className="text-rose-600">移除</button> : null}</div>)}
                  </div> : null}</td>
                <td className="px-1.5 py-1.5"><input disabled={isLocked || isExisting} aria-label={`第${index + 1}行销售备注`} value={row.internal_note || ""} onChange={(event) => edit(index, "internal_note", event.target.value)} className={`${inputClass} w-36`} /></td>
                <td className="whitespace-nowrap px-2 py-1.5">{!isLocked ? <button type="button" disabled={cannotDelete} title={cannotDelete ? "已有回货或理货数量，不能删除" : "删除该产品行"} aria-label={`删除第${index + 1}行`} onClick={() => setDraft((current) => current?.filter((_, rowIndex) => rowIndex !== index) || null)} className="text-rose-600 disabled:cursor-not-allowed disabled:opacity-40">{cannotDelete ? "实物未清" : "删除"}</button> : "—"}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2"><button type="button" onClick={() => void pasteRows()} className="rounded-lg border border-blue-300 px-3 py-2 text-blue-700">粘贴表格</button><button type="button" disabled={(draft?.length ?? 0) >= 500} onClick={() => setDraft((current) => [...current || [], { id: crypto.randomUUID(), line_number: null,
            item_name: "", brand: "", model: "", quality: "", description: "", description_zh: "", preparation_requirement: "", internal_note: "", quantity: 1, unit_price_cny: 0, unit_price_payment: 0, estimated_unit_cost_cny: 0 }])} className="rounded-lg border border-blue-300 px-3 py-2 text-blue-700 disabled:opacity-50">＋ 添加产品</button>
          </div>
          <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 text-sm" aria-live="polite">
            <span>产品总数量：<strong>{draft.reduce((sum, row) => sum + Number(row.quantity || 0), 0)} 件</strong></span>
            <span>产品销售额：<strong>CNY {draft.reduce((sum, row) => sum + Number(row.quantity || 0) * Number(row.unit_price_cny || 0), 0).toFixed(2)}</strong></span>
            <span>产品总成本（暂估）：<strong>CNY {draft.reduce((sum, row) => sum + Number(row.quantity || 0) * Number(row.estimated_unit_cost_cny || 0), 0).toFixed(2)}</strong></span>
            <span>产品总利润（暂估）：<strong>CNY {draft.reduce((sum, row) => sum + Number(row.quantity || 0) * (Number(row.unit_price_cny || 0) - Number(row.estimated_unit_cost_cny || 0)), 0).toFixed(2)}</strong></span>
            <span>产品总利润率（暂估）：<strong>{draft.reduce((sum, row) => sum + Number(row.quantity || 0) * Number(row.unit_price_cny || 0), 0) > 0 ? `${(draft.reduce((sum, row) => sum + Number(row.quantity || 0) * (Number(row.unit_price_cny || 0) - Number(row.estimated_unit_cost_cny || 0)), 0) / draft.reduce((sum, row) => sum + Number(row.quantity || 0) * Number(row.unit_price_cny || 0), 0) * 100).toFixed(2)}%` : "—"}</strong></span>
          </div>
        </div>
        {false ? <div className="hidden">
          {(draft || []).map((row, index) => <div key={row.id} className={`rounded-lg border p-3 ${locked.has(row.id) ? "bg-slate-50" : "bg-white"}`}>
          <div className="mb-2 flex justify-between"><b>{row.line_number ? `原第 ${row.line_number} 项` : "新增产品"}{locked.has(row.id) ? " · 已交货代，锁定" : ""}</b>
            {!locked.has(row.id) ? <button type="button" onClick={() => setDraft((current) => current?.filter((_, rowIndex) => rowIndex !== index) || null)} className="text-rose-700">删除此项</button> : null}</div>
          <div className="grid gap-2 md:grid-cols-4">{(["item_name","brand","model","quality","description","description_zh","preparation_requirement","internal_note","quantity","unit_price_cny","estimated_unit_cost_cny"] as const).map((key) => <label key={key} className="text-xs text-slate-600">
            {({ item_name: "产品类型", brand: "品牌", model: "型号", quality: "质量", description: "产品描述", description_zh: "后端补充规格", preparation_requirement: "理货要求", internal_note: "内部备注", quantity: "数量", unit_price_cny: "售价（CNY/件）", estimated_unit_cost_cny: "销售成本（CNY/件）" })[key]}
            <input disabled={locked.has(row.id)} required={!(["description","description_zh","preparation_requirement","internal_note"] as string[]).includes(key)}
              type={["quantity","unit_price_cny","estimated_unit_cost_cny"].includes(key) ? "number" : "text"}
              step={key === "quantity" ? "1" : "0.01"} min={["quantity","unit_price_cny","estimated_unit_cost_cny"].includes(key) ? key === "quantity" ? "1" : "0" : undefined}
              value={String(row[key] ?? "")} onChange={(event) => edit(index,key,["quantity","unit_price_cny","estimated_unit_cost_cny"].includes(key) ? Number(event.target.value) : event.target.value)}
              className="mt-1 h-9 w-full rounded border px-2 disabled:bg-slate-100" /></label>)}</div>
        </div>)}</div> : null}
        <label className="block">变更原因（必填）<textarea required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1 min-h-20 w-full rounded border p-2" /></label>
        {error ? <p role="alert" className="rounded bg-rose-50 p-2 text-rose-700">{error}</p> : null}
        <DialogActions busy={busy} onCancel={closeDraft} confirmLabel={pendingSubmissionId ? "重试上传并完成申请" : "提交仓库确认"} />
      </form> : null}
    </AppDialog>
    <AppDialog open={pasteOpen} title="粘贴产品明细" description="与创建 PI 使用相同的表格识别规则；导入项会追加为新产品，不覆盖原有行。" onClose={() => setPasteOpen(false)} width="max-w-3xl">
      {error ? <p role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}
      <textarea autoFocus aria-label="粘贴PI变更产品明细表格" value={pasteText} onChange={(event) => setPasteText(event.target.value)} rows={10} placeholder="在此按 Ctrl+V 粘贴 Excel 产品明细" className="w-full rounded-lg border border-slate-300 p-3 font-mono text-xs" />
      <div className="mt-3 flex justify-end gap-2"><button type="button" onClick={() => setPasteOpen(false)} className="rounded-lg border px-4 py-2">取消</button><button type="button" onClick={() => importPastedRows(pasteText)} className="rounded-lg bg-blue-600 px-4 py-2 text-white">识别并追加</button></div>
    </AppDialog>
  </section>;
}

export function AmendmentChanges({ changes, images = [] }: { changes: WarehousePiChange["changes"];
  images?: Array<{ id: string; pi_amendment_item_id: string; filename: string }> }) {
  return <div className="mt-2 space-y-1">{changes.map((change, index) => <div key={`${change.line_number || "new"}-${index}`}
    className={`rounded border px-2 py-1.5 text-xs ${change.kind === "新增" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : change.kind === "删除" ? "border-rose-200 bg-rose-50 text-rose-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
    <b>{change.kind}{change.line_number ? ` · 原第 ${change.line_number} 项` : ""}</b>{" "}
    {change.kind === "删除" ? <s>{lineLabel(change.before)} · {String(change.before?.quantity)} 件</s>
      : change.kind === "新增" ? <span>{lineLabel(change.after)} · {String(change.after?.quantity)} 件</span>
      : <span>{lineLabel(change.before)} · {String(change.before?.quantity)} 件 → {lineLabel(change.after)} · {String(change.after?.quantity)} 件</span>}
    {change.sales_price_changed || change.seller_cost_changed ? <span className="ml-2 font-medium">（价格信息已调整）</span> : null}
    {images.filter((image) => image.pi_amendment_item_id === change.after?.id).map((image) =>
      <a key={image.id} href={`/api/attachments/${image.id}?preview=1`} target="_blank" rel="noopener noreferrer"
        className="ml-2 text-blue-700 underline" title={image.filename}>理货图片：{image.filename}</a>)}
  </div>)}</div>;
}

export function PiAmendmentWarehousePanel({ stockId, amendments, canDecide, onUpdated }: {
  stockId: string; amendments: WarehousePiChange[]; canDecide: boolean; onUpdated: () => Promise<void>;
}) {
  const [decision, setDecision] = useState<{ id: string; approve: boolean } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    if (!decision || busy || !decision.approve && !reason.trim()) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/stock-orders/${stockId}/amendments`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request_id: decision.id, approve: decision.approve, reason: reason.trim() }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "PI变更审批失败");
      setDecision(null); setReason(""); await onUpdated();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "审批失败"); }
    finally { setBusy(false); }
  }
  if (!amendments.length) return null;
  return <section className="border-t p-4" aria-label="PI订单变更记录">
    <h2 className="font-semibold">PI订单变更 · 仓库确认记录</h2>
    <p className="mt-1 text-xs text-slate-600">待确认变更不代表已生效；涉及的产品行暂停新增作业，已交货代行不可修改。打印旧版本前请核对 PI 版本。</p>
    <div className="mt-3 space-y-2">{amendments.map((record) => <div key={record.id} className={`rounded-lg border p-3 text-sm ${record.status === "PENDING" ? "border-amber-300 bg-amber-50" : "bg-slate-50"}`}>
      <div className="flex flex-wrap justify-between gap-2"><b>{record.status === "PENDING" ? "待确认 · 尚未生效" : record.status === "APPLIED" ? `已生效 · PI v${record.applied_revision}` : record.status === "WITHDRAWN" ? "申请已撤回" : "已驳回"}</b><time className="text-slate-500">{new Date(record.created_at).toLocaleString("zh-CN")}</time></div>
      <p className="mt-1">申请原因：{record.reason}</p><AmendmentChanges changes={record.changes} images={record.requirement_images}/>
      {record.status === "PENDING" && !record.requirement_images_ready ? <p className="mt-2 text-amber-800">理货图片尚未上传完毕，请等待创建人补传后再确认。</p> : null}
      {record.decision_note ? <p className="mt-1 text-slate-600">审批说明：{record.decision_note}</p> : null}
      {canDecide && record.status === "PENDING" ? <div className="mt-3 flex gap-2"><button type="button" disabled={!record.requirement_images_ready} onClick={() => { setError(""); setDecision({ id: record.id, approve: true }); }} className="rounded bg-emerald-700 px-3 py-1.5 text-white disabled:cursor-not-allowed disabled:opacity-50">核对实物并确认同步</button><button type="button" onClick={() => { setError(""); setDecision({ id: record.id, approve: false }); }} className="rounded border border-rose-300 px-3 py-1.5 text-rose-700">驳回</button></div> : null}
    </div>)}</div>
    <AppDialog open={decision !== null} title={decision?.approve ? "确认PI变更并同步备货单" : "驳回PI变更"} description="确认前请逐项核对实物、送货单及未交货代数量；数据库会一次性同步PI、报价、备货单或全部回滚。" onClose={() => { if (!busy) setDecision(null); }} width="max-w-md">
      <form onSubmit={(event) => { event.preventDefault(); void submit(); }} className="space-y-3 text-sm">
        <label className="block">{decision?.approve ? "核对说明" : "驳回原因（必填）"}<textarea required={!decision?.approve} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1 min-h-24 w-full rounded border p-2" /></label>
        {error ? <p role="alert" className="rounded bg-rose-50 p-2 text-rose-700">{error}</p> : null}
        <DialogActions busy={busy} onCancel={() => setDecision(null)} confirmLabel={decision?.approve ? "确认并同步" : "确认驳回"} tone={decision?.approve ? undefined : "danger"}/>
      </form>
    </AppDialog>
  </section>;
}
