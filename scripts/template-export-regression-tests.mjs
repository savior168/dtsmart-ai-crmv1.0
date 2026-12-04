import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import XLSX from "xlsx";
import sharp from "sharp";
import { unzipSync } from "fflate";
import { buildQuoteWorkbook, buildStockWorkbook } from "../lib/template-xlsx.ts";
import { buildWorkbookZip, mapExportBatches, streamZipBytes } from "../lib/batch-xlsx-zip.ts";

const quoteTemplateRoute = readFileSync("app/api/quotes/template/route.ts", "utf8");
const quoteForm = readFileSync("components/quote-form.tsx", "utf8");
assert.match(quoteTemplateRoute, /item_name: "示例产品（请替换）"/, "报价导入模板必须含一条填写示例");
assert.match(quoteForm, /!== "示例产品（请替换）"/, "报价示例不得作为真实明细导入");

const items = Array.from({ length: 12 }, (_, index) => ({
  item_name: `Screen ${index + 1}`,
  product_type_snapshot: "屏幕",
  product_specifications_snapshot: { assembly: "单片屏", panel_subtype: "软 OLED" },
  product_color_snapshot: "深蓝色",
  brand: "Brand",
  model: `M${index + 1}`,
  quality: "Original",
  description: "OLED display",
  description_zh: "屏幕",
  quantity: index + 1,
  unit_price: 10.5,
  procurement_cost: 6.25,
  procurement_cost_confirmed: index !== 0,
  estimated_unit_cost_cny: 8.5,
  received_quantity: 3,
  warehouse_supplier_code: "SUPPLIER-PRIVATE",
  preparation_requirement: "Label",
  internal_note: "Keep dry",
}));

const quoteBuffer = await buildQuoteWorkbook({
  quote_number: "PI-TEST-001",
  currency: "USD",
  valid_until: "2026-09-30",
  payment_method: "T/T",
  delivery_date: "2026-10-05",
  customer_short_name: "Demo",
  destination_country: "DE",
  stocking_requirements: "Pack",
  shipping_cost: 25,
  subtotal: 819,
  total_amount: 844,
  created_at: new Date().toISOString(),
  owner: { name: "Eva", email: "eva@example.com", phone: "8613800000000" },
  customer: { company_name: "Demo GmbH", contact_name: "Tom", phone: "491234567" },
}, items);

const stockData = {
  stock_number: "BH-TEST-001",
  order_number: "ORDER-TEST-001",
  quote_number: "PI-TEST-001",
  customer_short_name: "Demo",
  customer_name: "Jo",
  destination_country: "DE",
  stocking_requirements: "Pack",
  shipping_mark: "MARK-TEST-001",
  order_change_note: "1. Add 2 items\n2. Update delivery date\n3. New label",
  status_note: "",
  status_label: "部分已交货代",
  shipped_at: "2026-10-13T09:00:00Z",
  delivery_recipient: "Tom",
  delivery_phone: "+49 123",
  delivery_email: "tom@example.com",
  delivery_address: "Berlin",
  forwarder_recipient: "Zhang Dan",
  forwarder_phone: "+86 13600000000",
  forwarder_address: "Shenzhen Logistics Park 1",
  created_at: new Date().toISOString(),
  salesperson: { name: "Eva", email: "eva@example.com" },
};
const stockBuffer = await buildStockWorkbook(stockData, items);
const testThumbnail = new Uint8Array(await sharp({ create: { width: 4, height: 3, channels: 3, background: "white" } }).jpeg().toBuffer());
const stockWithRequirementImagesBuffer = await buildStockWorkbook(stockData, items, { requirementAttachments: [
  { id: "attachment-line-1", filename: "line-1.png", lineNumber: 1, url: "https://crm.example/api/attachments/attachment-line-1?preview=1", thumbnail: testThumbnail },
  { id: "attachment-line-2", filename: "line-2.png", lineNumber: 1, url: "https://crm.example/api/attachments/attachment-line-2?preview=1", thumbnail: testThumbnail },
  { id: "attachment-order-1", filename: "order.png", lineNumber: null, url: "https://crm.example/api/attachments/attachment-order-1?preview=1", thumbnail: testThumbnail },
] });
const warehouseStockBuffer = await buildStockWorkbook(stockData,
  items.map((item) => ({ ...item, procurement_cost_confirmed: true, warehouse_note: "SUPPLIER-INTERNAL-NOTE" })),
  { includeProcurement: true });

function firstSheet(buffer) {
  const workbook = XLSX.read(buffer, { type: "buffer", cellFormula: true, cellStyles: true });
  return workbook.Sheets[workbook.SheetNames[0]];
}

function containsMedia(buffer) {
  const archive = XLSX.CFB.read(buffer, { type: "buffer" });
  return archive.FullPaths.some((entry) => entry.includes("/xl/media/"));
}

const manyFiles = Array.from({ length: 60 }, (_, index) => ({ name: `D${index + 1}-备货单.xlsx`, data: stockBuffer }));
const archiveBytes = buildWorkbookZip(manyFiles);
const streamedChunks = [];
for await (const chunk of streamZipBytes(archiveBytes)) streamedChunks.push(chunk);
const streamedArchive = Buffer.concat(streamedChunks.map((chunk) => Buffer.from(chunk)));
assert.deepEqual(streamedArchive, archiveBytes, "分块响应不得截断ZIP内容");
const archivedNames = [];
for (let offset = 0; offset < streamedArchive.length && streamedArchive.readUInt32LE(offset) === 0x04034b50;) {
  assert.equal(streamedArchive.readUInt16LE(offset + 6) & 0x0800, 0x0800, "ZIP文件名必须标记UTF-8编码");
  const nameLength = streamedArchive.readUInt16LE(offset + 26);
  const extraLength = streamedArchive.readUInt16LE(offset + 28);
  archivedNames.push(streamedArchive.subarray(offset + 30, offset + 30 + nameLength).toString("utf8"));
  offset += 30 + nameLength + extraLength + streamedArchive.readUInt32LE(offset + 18);
}
assert.deepEqual(archivedNames, manyFiles.map((file) => file.name), "批量导出必须完整包含超过一页的筛选结果且中文文件名正确");
const attachmentWorkbook = XLSX.read(stockWithRequirementImagesBuffer, { type: "buffer" });
const originalStockWorkbook = XLSX.read(stockBuffer, { type: "buffer" });
const stockSheetName = originalStockWorkbook.SheetNames[0];
assert.deepEqual(attachmentWorkbook.SheetNames, originalStockWorkbook.SheetNames, "添加图片不得重排或新增工作表，必须保留原备货单布局");
const attachmentParts = unzipSync(new Uint8Array(stockWithRequirementImagesBuffer));
const originalParts = unzipSync(new Uint8Array(stockBuffer));
assert.equal(Buffer.from(attachmentParts["xl/workbook.xml"]).toString(), Buffer.from(originalParts["xl/workbook.xml"]).toString(), "加图前后工作簿结构应完全一致");
assert.equal(attachmentWorkbook.Sheets[stockSheetName].N13.v, "理货要求：Label\n销售备注：Keep dry\n理货图片：2 张，点击缩略图查看原图", "产品行图片提示应留在原理货要求单元格");
assert.match(attachmentWorkbook.Sheets[stockSheetName].K4.v, /理货图片：1 张，点击缩略图查看原图/, "整单图片提示应留在原整单理货要求单元格");
const drawingXml = Buffer.from(attachmentParts["xl/drawings/drawing1.xml"]).toString();
const drawingRels = Buffer.from(attachmentParts["xl/drawings/_rels/drawing1.xml.rels"]).toString();
assert.equal((drawingXml.match(/<xdr:pic>/g) || []).length, 3, "单项与整单缩略图均应嵌入原工作表");
assert.match(drawingXml, /第 1 项理货要求：line-1\.png/);
assert.match(drawingXml, /整单理货要求：order\.png/);
assert.match(drawingRels, /Target="https:\/\/crm\.example\/api\/attachments\/attachment-line-1\?preview=1" TargetMode="External"/, "缩略图应链接回受权限保护的原图预览");
assert.ok(Object.keys(attachmentParts).filter((path) => path.startsWith("xl/media/")).length === 3, "导出应真实嵌入缩略图图片文件");
const bounded = await mapExportBatches(Array.from({ length: 12 }, (_, index) => index), 4, async (index) => index * 2);
assert.deepEqual(bounded, Array.from({ length: 12 }, (_, index) => index * 2));
for (const routePath of ["app/api/orders/route.ts", "app/api/stock-orders/route.ts"]) {
  const route = readFileSync(routePath, "utf8");
  assert.match(route, /for \(let offset = rows\.length; offset < count; offset \+= 500\)/, "筛选导出必须读取全部分页结果");
  assert.match(route, /streamZipBytes\(zip\)/, "批量ZIP响应必须分块传输");
  assert.match(route, /\[10, 20, 50, 100, 300, 500\]\.includes\(requestedPageSize\)/, "PI与备货列表必须统一每页选项");
  assert.doesNotMatch(route, /count > 50\)|exporting \? 49\b/, "不得把批量导出固定限制为50张");
}

const quote = firstSheet(quoteBuffer);
assert.equal(quote.J2.v, "PI-TEST-001");
assert.equal(quote.B19.v, "Screen 1");
assert.match(quote.G19.v, /Color: 深蓝色/, "PI 应显示报价保存时的颜色快照");
assert.equal(quote.B30.v, "Screen 12");
assert.equal(quote.K19.f, 'IF(OR(I19="",J19=""),"",ROUND(I19*J19,2))');
assert.equal(quote.K30.f, 'IF(OR(I30="",J30=""),"",ROUND(I30*J30,2))');
assert.equal(quote.J31.f, "SUM(J19:J30)");
assert.equal(quote.K31.f, "SUM(K19:K30)");
assert.equal(quote.K33.f, "K31+K32");
assert.ok(quote.B19.s, "报价产品行样式必须保留");
assert.ok(containsMedia(quoteBuffer), "报价单必须保留企业 Logo");

const stock = firstSheet(stockBuffer);
const warehouseStock = firstSheet(warehouseStockBuffer);
assert.equal(stock.G3.v, "ORDER-TEST-001");
assert.equal(stock.K3.v, "德国", "目的国家须显示中文名称而非代码");
assert.equal(stock.N3.v, "2026-10-13", "实际发货日须来自已发货事件");
assert.equal(stock.B10.v, "备货状态：部分已交货代", "备货 Excel 状态须与详情和预览共用同一口径");
assert.equal(stock.D9.v, "货代收货信息：\n收货人：Zhang Dan\n电话：+86 13600000000\n地址：Shenzhen Logistics Park 1", "备货单仅显示本单货代收货信息，不显示客户收货信息");
assert.doesNotMatch(stock.D9.v, /Tom|tom@example.com|Berlin/, "备货导出不得暴露或混淆客户收货信息");
assert.match(stock.B9.v, /货代收货信息：.*收货人.*详细收货地址/s, "备货模板固定标签须明确标注货代收货信息");
assert.match(stock.B4.v, /订单变更说明/, "不得用仓库状态备注覆盖订单变更说明栏");
assert.equal(stock.C5.v, "Add 2 items");
assert.equal(stock.C6.v, "Update delivery date");
assert.equal(stock.C7.v, "New label");
assert.match(stock.H4.v, /【理货要求】/, "理货要求须保留模板固定说明");
assert.equal(stock.K4.v, "Pack", "实际理货要求须写入模板右侧内容区");
assert.equal(stock.N13.v, "理货要求：Label\n销售备注：Keep dry", "销售备注与逐项理货要求须分行显示");
assert.equal(stock.P12?.v, undefined, "销售导出不得出现采购字段列头");
assert.equal(stock.P13?.v, undefined, "销售导出不得包含采购单价");
assert.equal(stock.R13?.v, undefined, "销售导出不得包含仓库备注");
assert.equal(stock.P11?.v, undefined, "销售导出不得包含仓库采购总金额或差价汇总");
assert.equal(stock.Q11?.v, undefined, "销售导出不得包含仓库采购总金额或差价汇总");
assert.equal(warehouseStock.J11.v, 487.5, "仓库采购总金额必须按采购单价乘数量计算，而非PI预估成本");
assert.equal(warehouseStock.J11.f, 'IF(COUNT(P13:P999)<COUNT(K13:K999),"",SUMPRODUCT(P13:P999,K13:K999))', "采购总金额公式必须按采购价和数量计算且未录齐时留空");
assert.equal(warehouseStock.P11.v, "成本差价总额（CNY）", "仓库导出应清晰标明成本差价总额");
assert.equal(warehouseStock.Q11.v, 175.5, "成本差价总额应按PI成本价总额减采购价总额计算");
assert.equal(warehouseStock.Q11.f, 'IF(OR(COUNT(J13:J999)<COUNT(K13:K999),COUNT(P13:P999)<COUNT(K13:K999)),"",SUMPRODUCT(J13:J999,K13:K999)-SUMPRODUCT(P13:P999,K13:K999))', "差价总额须在两类单价都完整时计算");
assert.equal(warehouseStock.P12.v, "采购单价（CNY）");
assert.equal(warehouseStock.Q12.v, "成本差价（CNY/件）");
assert.equal(warehouseStock.P13.v, 6.25, "仓库导出应显示采购单价");
assert.equal(warehouseStock.Q13.v, 2.25, "成本差价应为PI成本单价减采购单价");
assert.equal(warehouseStock.R13.v, "SUPPLIER-INTERNAL-NOTE", "仓库导出应包含仓库员填写的独立备注");
assert.doesNotMatch(stock.N13.v, /已回货|供应商编码|SUPPLIER-PRIVATE/, "标准备货单不应混入动态回货进度或供应商编码");
assert.equal(stock.B8.v, "外箱唛头：", "不得清空模板固定标签");
assert.equal(stock.D8.v, "MARK-TEST-001", "备货导出应在模板预留位置显示唛头");
assert.equal(stock.C13.v, "屏幕");
assert.equal(stock.L13.v, "屏幕", "备货模板的后端中文描述只能使用 PI 独立输入值，不得拼接颜色或规格");
assert.equal(stock.C24.v, "屏幕");
assert.equal(stock.B11.f, "SUM(K13:K999)");
assert.equal(stock.J11.f, 'IF(COUNT(J13:J999)<COUNT(K13:K999),"",SUMPRODUCT(J13:J999,K13:K999))');
assert.equal(stock.J11.v, 663, "普通销售导出只能展示PI预估成本总额");
assert.match(stock.J11.z, /^"PI预估成本 ∑= "/, "销售导出汇总应标注PI预估成本，不能误称采购总金额");
assert.match(warehouseStock.J11.z, /^"采购总金额 ∑= "/, "仓库采购汇总应明确标注真实采购总金额");
assert.equal(stock.J13.v, 8.5, "成本单价必须来自PI预估成本，与采购确认价无关");
assert.equal(stock.J14.v, 8.5, "每行预估成本均须带入备货单");
for (const [cell, label] of Object.entries({ C12: "产品类型", E12: "产品品牌", F12: "产品型号", G12: "产品质量（展示给客户）", H12: "产品描述（展示给客户）", J12: "成本单价", K12: "订单数量", L12: "产品质量/描述补充（展示给后端）", N12: "注意事项及理货要求（展示给后端）" })) {
  assert.equal(stock[cell].v, label, `备货 Excel 的 ${cell} 列名称须与指定模板一致`);
}
const stockPreviewSource = readFileSync("components/order-print-preview.tsx", "utf8").split("{stock?<>")[1]?.split("</>:null}")[0] || "";
for (const label of ["产品质量", "产品描述", "成本单价", "订单数量", "产品质量/描述补充", "注意事项及理货要求"]) assert.ok(stockPreviewSource.includes(label), `备货预览须显示模板列头 ${label}`);
assert.match(stockPreviewSource, /\[4,5,stock\.can_view_procurement\?10:8,stock\.can_view_procurement\?11:9\]\.includes\(index\)/, "备货预览的质量、描述和仓库列说明须按角色显示且索引准确");
assert.doesNotMatch(stockPreviewSource, /成本单价（人民币）|仓库备注：\$\{item\.internal_note/, "备货预览列头和销售备注内容必须区分准确");
assert.match(stockPreviewSource, /采购总金额/, "仓库备货预览须显示实际采购总金额");
assert.match(stockPreviewSource, /text-\[\#986C47\]/, "整单和单项理货提醒须使用一致的柔和字体颜色");
assert.ok(stock.C13.s, "备货产品行样式必须保留");
assert.equal(stock.H3.v, "Jo", "备货 Excel 的客户名称应是PI关联的具体对接人，不得用公司或收件人代替");
const stockTemplate = XLSX.readFile("assets/templates/Warehouse_Stock_Template.xlsx", { cellStyles: true }).Sheets["工作表1"];
assert.deepEqual(stock["!merges"], stockTemplate["!merges"], "备货单须保留模板合并单元格");
assert.deepEqual(stock["!cols"], stockTemplate["!cols"], "备货单须保留模板列宽");
assert.ok(stock["!rows"][8].hpt > stockTemplate["!rows"][8].hpt, "收件资料分项显示时须加高行距");
assert.ok(stock["!rows"][12].hpt > stockTemplate["!rows"][12].hpt, "有逐项理货要求时须加高行距避免截断");
assert.ok(stock["!rows"][12].hpt <= 45, "短理货备注与相邻描述应保持适中的行高");
const stockPackage = XLSX.CFB.read(stockBuffer, { type: "buffer" });
const stockStylesXml = Buffer.from(XLSX.CFB.find(stockPackage, "/xl/styles.xml").content).toString("utf8");
assert.doesNotMatch(stockStylesXml, /<fill\s*\/>/, "备货 Excel 不得包含其他 OOXML 阅读器无法解析的空填充样式");
assert.match(stock.J11.z, /^"PI预估成本 ∑= "/, "销售导出应将PI预估成本总额与仓库实际采购总额明确区分");
const stockSheetXml = Buffer.from(XLSX.CFB.find(stockPackage, "/xl/worksheets/sheet1.xml").content).toString("utf8");
const noteFontId = Number(stockStylesXml.match(/<fonts count="(\d+)"/)[1]) - 1;
assert.match(stockStylesXml, /<font><sz val="9"\/><color rgb="FF986C47"\/><name val="微软雅黑"\/><\/font>/, "逐项备注应使用较小的柔和色字体而非深色粗体");
const noteStyleId = Number(stockSheetXml.match(/<(?:x:)?c r="N13" s="(\d+)"/)[1]);

const xfs = [...stockStylesXml.match(/<cellXfs count="\d+">([\s\S]*?)<\/cellXfs>/)[1].matchAll(/<xf\b[^>]*(?:\/>|>[\s\S]*?<\/xf>)/g)].map((match) => match[0]);
assert.match(xfs[noteStyleId], new RegExp(`fontId="${noteFontId}"`), "含内容的逐项备注应实际应用柔和字体样式");
const totalRequirementStyleId = Number(stockSheetXml.match(/<(?:x:)?c r="K4" s="(\d+)"/)[1]);
assert.equal(totalRequirementStyleId, noteStyleId, "整单理货要求须与单项注意事项使用完全一致的柔和字体样式");
const warehouseSheetXml = Buffer.from(XLSX.CFB.find(XLSX.CFB.read(warehouseStockBuffer, { type: "buffer" }), "/xl/worksheets/sheet1.xml").content).toString("utf8");
const warehouseStyleIds = ["P12", "Q12", "R12", "P13", "Q13", "R13"].map((cell) => Number(warehouseSheetXml.match(new RegExp(`<(?:x:)?c r="${cell}" s="(\\d+)"`))[1]));
const warehouseBorderIds = warehouseStyleIds.map((styleId) => Number(xfs[styleId]?.match(/borderId="(\d+)"/)?.[1]));
assert.ok(warehouseBorderIds.every((id) => Number.isInteger(id) && id > 0 && id === warehouseBorderIds[0]), "采购价、成本差价和仓库备注必须使用统一边框分组样式");
assert.match(stockStylesXml, /<border><left style="thin">[\s\S]*?<right style="thin">[\s\S]*?<top style="thin">[\s\S]*?<bottom style="thin">[\s\S]*?<\/border>/, "仓库专属采购信息列应有完整细边框");

console.log("报价单与备货单模板导出回归测试通过。");

