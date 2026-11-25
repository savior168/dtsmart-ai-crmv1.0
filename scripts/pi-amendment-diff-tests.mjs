import assert from "node:assert/strict";
import { diffPiAmendment } from "../lib/orders/pi-amendment-diff.ts";

const original = { id: "line-1", item_name: "LCD", brand: "MAC", model: "A2338",
  line_number: 3, quality: "Original", quantity: 10, unit_price_cny: 120, estimated_unit_cost_cny: 100 };
const unchanged = diffPiAmendment([original], [{ ...original }], new Map());
assert.deepEqual(unchanged, []);
assert.deepEqual(diffPiAmendment([original], [], new Map()).map((change) => change.kind), ["REMOVED"]);
assert.deepEqual(diffPiAmendment([], [original], new Map()).map((change) => change.kind), ["ADDED"]);
const received = new Map([[original.id, { received_quantity: 6, shipped_quantity: 0 }]]);
assert.throws(() => diffPiAmendment([original], [{ ...original, quantity: 5 }], received), /不能低于已回货\/理货数量/);
assert.deepEqual(diffPiAmendment([original], [{ ...original, quantity: 6 }], received).map((change) => change.kind),
  ["QUANTITY"], "quantity may be reduced to exactly the physically received amount");
const tallied = new Map([[original.id, { received_quantity: 6, prepared_quantity: 6, shipped_quantity: 0 }]]);
assert.equal(diffPiAmendment([original], [{ ...original, quantity: 6 }], tallied)[0].kind, "QUANTITY",
  "quantity may equal the received and tallied physical quantity");
assert.equal(diffPiAmendment([original], [{ ...original, quantity: 8 }], received)[0].physical_reconciliation_required, false);
assert.throws(() => diffPiAmendment([original], [], received), /已有回货或理货数量/);
assert.throws(() => diffPiAmendment([original], [{ ...original, quality: "OEM" }], received), /已有回货，不能直接替换产品/);
assert.deepEqual(diffPiAmendment([original], [{ ...original, estimated_unit_cost_cny: 102 }], received)
  .map((change) => change.kind), ["PRICE"], "cost correction may be submitted for warehouse confirmation after receipt");
assert.deepEqual(diffPiAmendment([original], [{ ...original, description_zh: "改用黑色包装" }], received)
  .map((change) => change.kind), ["SPEC"], "non-identity description changes remain reviewable");
assert.throws(() => diffPiAmendment([original], [{ ...original, quality_en: "Refurbished" }], received), /已有回货，不能直接替换产品/);
assert.throws(() => diffPiAmendment([original], [{ ...original, quality_en: "Refurbished" }], tallied), /已有回货，不能直接替换产品/);
const shippedLine = { ...original, id: "shipped", line_number: 3 };
const editableLine = { ...original, id: "editable", line_number: 4 };
const mixedProgress = new Map([
  [shippedLine.id, { received_quantity: 5, prepared_quantity: 5, shipped_quantity: 5 }],
  [editableLine.id, { received_quantity: 0, prepared_quantity: 0, shipped_quantity: 0 }],
]);
assert.deepEqual(diffPiAmendment([shippedLine, editableLine], [shippedLine, { ...editableLine, quantity: 12 }], mixedProgress)
  .map((change) => change.kind), ["QUANTITY"], "a shipped line must not block quantity changes on a different untouched line");
const shippedEnglishLine = { ...shippedLine, quality_en: "Original Pulled", description_en: "Original display panel" };
assert.deepEqual(diffPiAmendment([shippedEnglishLine, editableLine], [shippedEnglishLine, { ...editableLine, quantity: 12 }], mixedProgress)
  .map((change) => change.kind), ["QUANTITY"], "unchanged English product fields must remain in the payload so a shipped row is not falsely treated as changed");
const sameProductNewLine = { ...original, id: "new-same-product", line_number: null };
assert.deepEqual(diffPiAmendment([shippedLine], [shippedLine, sameProductNewLine], new Map([[shippedLine.id,
  { received_quantity: 5, prepared_quantity: 5, shipped_quantity: 5 }]])).map((change) => change.kind), ["ADDED"],
"adding the same product identity creates a separate line and does not mutate the shipped line");
const shippedWithNullOptionalFields = { ...shippedLine, quality_en: null, description_en: null,
  preparation_requirement: null, internal_note: null };
assert.deepEqual(diffPiAmendment([shippedWithNullOptionalFields],
  [{ ...shippedWithNullOptionalFields, quality_en: "", description_en: "",
    preparation_requirement: "", internal_note: "" }], new Map([[shippedLine.id,
    { received_quantity: 5, prepared_quantity: 5, shipped_quantity: 5 }]])), [],
  "空字符串与数据库 NULL 的可选字段应视为相同，不得误判已交货代产品变更");
assert.throws(() => diffPiAmendment([shippedWithNullOptionalFields],
  [{ ...shippedWithNullOptionalFields, quality_en: "Original" }], new Map([[shippedLine.id,
    { received_quantity: 5, prepared_quantity: 5, shipped_quantity: 5 }]])), /已有交货代/,
  "真正修改已交货代产品英文质量仍须拦截");
assert.deepEqual(diffPiAmendment([shippedWithNullOptionalFields],
  [{ ...shippedWithNullOptionalFields }, sameProductNewLine], new Map([[shippedLine.id,
    { received_quantity: 5, prepared_quantity: 5, shipped_quantity: 5 }]])).map((change) => change.kind),
  ["ADDED"], "unchanged nullable database fields must remain null when adding a product");
assert.throws(() => diffPiAmendment([shippedWithNullOptionalFields],
  [{ ...shippedWithNullOptionalFields, internal_note: "changed" }, sameProductNewLine],
  new Map([[shippedLine.id, { received_quantity: 5, prepared_quantity: 5, shipped_quantity: 5 }]])),
  /已有交货代/, "a real edit to a shipped product must still be blocked");
const partiallyShipped = { ...shippedWithNullOptionalFields, quantity: 85 };
const twoAdditions = [sameProductNewLine, { ...sameProductNewLine, id: "second-added-line" }];
const partialProgress = new Map([[partiallyShipped.id,
  { received_quantity: 41, prepared_quantity: 41, shipped_quantity: 41 }]]);
assert.deepEqual(diffPiAmendment([partiallyShipped], [partiallyShipped, ...twoAdditions], partialProgress)
  .map((change) => change.kind), ["ADDED", "ADDED"],
  "two added rows must not touch a partially shipped existing row");
assert.throws(() => diffPiAmendment([partiallyShipped],
  [{ ...partiallyShipped, quantity: 86 }, ...twoAdditions], partialProgress), /已有交货代/,
  "the existing partially shipped row remains immutable even when additions are present");
assert.throws(() => diffPiAmendment([original], [], new Map([[original.id,
  { received_quantity: 6, shipped_quantity: 1 }]])), /已有交货代/);
assert.throws(() => diffPiAmendment([original, original], [], new Map()), /重复行/);
assert.throws(() => diffPiAmendment([original], [], new Map([[original.id,
  { received_quantity: 11, shipped_quantity: 0 }]])), /备货进度无效/);
console.log("PI amendment diff tests passed.");
