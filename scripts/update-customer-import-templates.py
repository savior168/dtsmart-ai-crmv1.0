from copy import copy
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree.ElementTree import ParseError
from zipfile import ZipFile
from openpyxl.styles import Protection

from openpyxl import load_workbook

root = Path(__file__).resolve().parents[1]
template_dir = root / "assets" / "templates"
private_path = template_dir / "Customer_Import_Template.xlsx"
pool_path = template_dir / "Customer_Public_Pool_Import_Template.xlsx"

private_help = [
    ("必填项", "仅“客户名称”和“国家/地区”必填；公司名称及其余资料可留空。电话、邮箱、微信、WhatsApp 同一格填写多个时用英文分号 ; 分隔，分别保存到客户资料。"),
    ("客户阶段", "仅用于“我的客户”；可留空或填写“潜在客户”。批量导入不能设置“意向客户”或“已成交客户”；请导入后在客户详情提交阶段变更原因并上传真实凭证。来源文件中的原阶段仅作参考，不会直接改变系统阶段。意向及成交客户须至少填写电话、邮箱、微信或 WhatsApp 其中一项。"),
    ("客户等级", "仅用于“我的客户”；S ≥ $50,000；KA $30,000–$50,000；MA $10,000–$30,000；A $8,000–$10,000；B $5,000–$8,000；C $2,000–$5,000；D < $2,000。留空不影响导入；AI等级由系统流程维护。"),
    ("地址信息", "客户收货信息和货代收货信息均为选填，收货人、电话、地址可分别填写，未填写的字段留空；已填写的字段会分别保存到客户资料。电话填写时须为有效号码。其他地址单独填写。"),
    ("重复客户", "系统按电话、WhatsApp、同一联系人/公司的邮箱和主体网址等识别重复项；共享邮箱本身不会使不同联系人被合并。请核对预览结果。"),
    ("AI资料", "AI评分、AI等级和分析结论由系统流程维护；导入文件中的来源字段不会覆盖系统生成结果。"),
    ("导入前检查", "仅填写“客户导入模板”工作表；数据单元格可直接编辑。请勿更改、删除、合并或调换标准列名。上传前检查必填项、列对应关系及重复/异常提示。"),
]
pool_help = [
    ("必填项", "仅“客户名称”和“国家/地区”必填；公司名称及其余资料可留空。电话、邮箱、微信、WhatsApp 同一格填写多个时用英文分号 ; 分隔，分别保存到客户资料。"),
    ("公海状态", "本模板不提供客户阶段和客户等级列。新记录统一进入公海“待认领”状态；认领为意向或成交客户须有电话、邮箱、微信或 WhatsApp 其中一项，无联系方式可先认领为潜在客户。"),
    ("来源状态字段", "如使用其他文件导入了客户阶段或等级，系统仅保留为来源信息，不作为公海状态或系统客户等级，也不改变“待认领”状态。"),
    ("地址信息", "客户收货信息和货代收货信息均为选填，收货人、电话、地址可分别填写，未填写的字段留空；已填写的字段会分别保存到客户资料。电话填写时须为有效号码。其他地址单独填写。"),
    ("重复客户", "系统按电话、WhatsApp、同一联系人/公司的邮箱和主体网址等识别重复项；共享邮箱本身不会使不同联系人被合并。请核对预览结果。"),
    ("AI资料", "AI评分、AI等级和分析结论由系统流程维护；导入文件中的来源字段不会覆盖系统生成结果。"),
    ("导入前检查", "仅填写“客户导入模板”工作表；数据单元格可直接编辑。请勿更改、删除、合并或调换标准列名。上传前检查必填项、列对应关系及重复/异常提示。"),
]

def load_source_template(path):
    try:
        return load_workbook(path)
    except ParseError as error:
        if "duplicate attribute" not in str(error):
            raise
    # Repair the existing malformed instructions sheet before openpyxl reads it.
    # This is limited to the repeated inline-string type attribute; other XML
    # errors still fail rather than being silently dropped.
    with TemporaryDirectory() as temp_dir:
        repaired = Path(temp_dir) / path.name
        with ZipFile(path) as source, ZipFile(repaired, "w") as output:
            for entry in source.infolist():
                data = source.read(entry.filename)
                if entry.filename.startswith("xl/worksheets/") and entry.filename.endswith(".xml"):
                    data = data.replace(b't="inlineStr" t="inlineStr"', b't="inlineStr"')
                output.writestr(entry, data)
        return load_workbook(repaired)


wb = load_source_template(private_path)
headers_sheet = wb["客户导入模板"]
headers = [
    "客户名称*", "公司名称", "国家*", "电话号码", "邮箱号", "whatsapp号码", "wechat号码",
    "客户税号", "客户阶段", "客户等级", "客户官网", "公司地址", "收货人（客户）", "收货电话（客户）",
    "收货地址（客户）", "理货要求", "备注", "收货人（货代）", "收货电话（货代）", "收货地址（货代）", "其他地址",
    "谷歌商家链接", "FB主页链接", "INS主页链接", "Tiktok主页链接", "Linked主页链接",
]
for column, header in enumerate(headers, start=1):
    headers_sheet.cell(1, column).value = header
example_sheet = wb["填写示例"]
for column, header in enumerate(headers, start=1):
    example_sheet.cell(4, column).value = header
example_values = [
    "示例联系人", "示例科技有限公司", "爱尔兰", "+353 1 234 5678", "contact@example.com", "", "", "", "", "",
    "https://example.com", "Dublin, Ireland", "Alex Example", "+353 87 123 4567", "10 Sample Road, Dublin",
    "", "优先邮件联系", "Warehouse Contact", "+353 87 765 4321", "Unit 8, Dublin Logistics Park", "备用提货点",
    "", "", "", "", "",
]
for column, value in enumerate(example_values, start=1):
    example_sheet.cell(5, column).value = value
help_sheet = wb["填写说明"]
help_sheet.cell(1, 1).value = "填写说明｜我的客户导入模板"
for row, (title, body) in enumerate(private_help, start=4):
    help_sheet.cell(row, 1).value = title
    help_sheet.cell(row, 2).value = body
help_sheet.column_dimensions["A"].width = max(help_sheet.column_dimensions["A"].width or 0, 20)
help_sheet.column_dimensions["B"].width = max(help_sheet.column_dimensions["B"].width or 0, 92)
for row in range(4, 11):
    help_sheet.row_dimensions[row].height = max(help_sheet.row_dimensions[row].height or 0, 34)
wb.save(private_path)

def protect_template(path, data_sheet_name="客户导入模板", header_row=1, first_data_row=2, last_data_row=1001):
    book = load_workbook(path)
    sheet = book[data_sheet_name]
    # Keep the data-entry worksheets unprotected. Some spreadsheet apps open
    # downloaded protected workbooks read-only even when data cells are unlocked.
    sheet.protection.sheet = False
    for cell in sheet[header_row]:
        cell.protection = Protection(locked=True)
    for row in sheet.iter_rows(min_row=first_data_row, max_row=last_data_row, min_col=1, max_col=sheet.max_column):
        for cell in row:
            cell.protection = Protection(locked=False)
    for name in ("填写说明", "填写示例"):
        book[name].protection.sheet = True
        book[name].protection.selectLockedCells = False
        book[name].protection.selectUnlockedCells = False
    book.save(path)
    verified = load_workbook(path)
    assert not verified[data_sheet_name].protection.sheet
    assert all(not cell.protection.locked for cell in verified[data_sheet_name][first_data_row])
    assert verified["填写说明"].protection.sheet and verified["填写示例"].protection.sheet

# Build the pool template from the same source so its workbook styling stays aligned.
pool_wb = load_workbook(private_path)
pool_headers = pool_wb["客户导入模板"]
pool_headers.delete_cols(9, 2)  # stage and grade are not public-pool workflow inputs
pool_example = pool_wb["填写示例"]
pool_example.delete_cols(9, 2)
pool_help_sheet = pool_wb["填写说明"]
pool_help_sheet.cell(1, 1).value = "填写说明｜客户公海导入模板"
for row, (title, body) in enumerate(pool_help, start=4):
    pool_help_sheet.cell(row, 1).value = title
    pool_help_sheet.cell(row, 2).value = body
pool_help_sheet.column_dimensions["A"].width = max(pool_help_sheet.column_dimensions["A"].width or 0, 20)
pool_help_sheet.column_dimensions["B"].width = max(pool_help_sheet.column_dimensions["B"].width or 0, 92)
for row in range(4, 11):
    pool_help_sheet.row_dimensions[row].height = max(pool_help_sheet.row_dimensions[row].height or 0, 34)
for validation in list(pool_headers.data_validations.dataValidation):
    if any(ref.startswith("I") or ref.startswith("J") for ref in str(validation.sqref).split()):
        pool_headers.data_validations.dataValidation.remove(validation)
pool_wb.save(pool_path)
protect_template(private_path)
protect_template(pool_path)
