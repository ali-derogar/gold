"""Write filtered order reports as Excel workbooks."""

from datetime import datetime, timezone
from functools import partial
from tempfile import TemporaryFile

from fastapi.responses import StreamingResponse
from starlette.background import BackgroundTask
from xlsxwriter import Workbook

from .admin_lists import IRAN

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
MAX_SHEET_ROWS = 1_048_576
EXCEL_EXACT_INTEGER_LIMIT = 10**15
ORDER_STATUSES = {
    "pending": "در انتظار پرداخت", "starting": "اتصال به درگاه",
    "verifying": "در حال تأیید پرداخت", "paid": "پرداخت شده",
    "processing": "در حال آماده‌سازی", "shipped": "ارسال شده",
    "delivered": "تحویل شده", "cancelled": "لغو شده", "expired": "منقضی شده",
}
COLS = (
    "شماره سفارش", "تاریخ ثبت (تهران)", "وضعیت", "تعداد قطعه", "وزن کل (گرم)",
    "مبلغ کالا (تومان)", "تخفیف (تومان)", "هزینه ارسال (تومان)",
    "مبلغ سفارش (تومان)", "مبلغ پرداخت‌شده (تومان)", "تاریخ پرداخت (تهران)",
    "شماره پیگیری پرداخت", "کد مرسوله", "نوع پرداخت",
)
ORDER_EXPORT_FIELDS = {
    field: 1 for field in (
        "number", "created_at", "status", "items.quantity", "items.weight_mg", "items.pack_id", "items.piece_count", "subtotal",
        "discount", "shipping", "total", "paid_at", "payment.ref_id", "payment.provider",
        "payment.sandbox", "tracking_code",
    )
}


def _tehran_time(value):
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value)
        except ValueError:
            return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(IRAN).replace(tzinfo=None)
    return None


def _order_row(order):
    lines = order.get("items") or []
    payment = order.get("payment") or {}
    status = order.get("status", "")
    total = order.get("total", 0)
    paid = status in ("paid", "processing", "shipped", "delivered")
    provider = payment.get("provider")
    payment_type = None
    if provider == "development" or payment.get("sandbox"):
        payment_type = "آزمایشی"
    elif provider == "zarinpal":
        payment_type = "زرین‌پال"
    return (
        str(order.get("number") or ""),
        _tehran_time(order.get("created_at")),
        ORDER_STATUSES.get(status, status),
        sum(line["quantity"] * (line.get("piece_count") or 1) for line in lines),
        sum(line.get("weight_mg", 0) * line["quantity"] for line in lines) / 1000,
        order.get("subtotal", 0), order.get("discount", 0), order.get("shipping", 0),
        total, total if paid else 0, _tehran_time(order.get("paid_at")),
        str(payment.get("ref_id") or ""), str(order.get("tracking_code") or ""), payment_type,
    )


def _write_orders(file, orders):
    with Workbook(file, {
        "constant_memory": True,
        "default_date_format": "yyyy-mm-dd hh:mm",
    }) as workbook:
        header = workbook.add_format({"bold": True, "bg_color": "#DFE8FC"})

        def sheet(number):
            worksheet = workbook.add_worksheet(f"سفارش‌ها {number}")
            worksheet.right_to_left()
            worksheet.freeze_panes(1, 0)
            worksheet.set_column(0, len(COLS) - 1, 24)
            worksheet.write_row(0, 0, COLS, header)
            return worksheet

        number, row = 1, 1
        worksheet = sheet(number)
        for order in orders:
            if row == MAX_SHEET_ROWS:
                worksheet.autofilter(0, 0, row - 1, len(COLS) - 1)
                number += 1
                row = 1
                worksheet = sheet(number)
            for column, value in enumerate(_order_row(order)):
                # Excel only keeps 15 significant digits in numeric cells.
                if isinstance(value, str) or (isinstance(value, int) and abs(value) >= EXCEL_EXACT_INTEGER_LIMIT):
                    worksheet.write_string(row, column, str(value))
                else:
                    worksheet.write(row, column, value)
            row += 1
        worksheet.autofilter(0, 0, row - 1, len(COLS) - 1)


def export_order_workbook(orders):
    file = TemporaryFile()
    try:
        with orders:
            _write_orders(file, orders)
        length = file.tell()
        file.seek(0)
    except Exception:
        file.close()
        raise
    return StreamingResponse(
        iter(partial(file.read, 64 * 1024), b""), media_type=XLSX_MIME,
        headers={"Content-Disposition": 'attachment; filename="orders.xlsx"', "Content-Length": str(length)},
        background=BackgroundTask(file.close),
    )
