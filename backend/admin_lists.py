"""Shared, bounded admin searches. Dates are calendar days in Iran, stored in UTC."""
from datetime import date, datetime, time, timedelta, timezone
import re
from zoneinfo import ZoneInfo

from fastapi import HTTPException, Query
from .database import db, now, public
from .schemas import MAX_STORED_INTEGER

IRAN = ZoneInfo('Asia/Tehran')
DEFAULT_LOW_STOCK = 2
SEARCH_CHARACTER_EQUIVALENTS = {
    'ی': '[یي]',
    'ک': '[کك]',
    **{latin: f'[{latin}{persian}{arabic}]' for latin, persian, arabic in zip(
        '0123456789', '۰۱۲۳۴۵۶۷۸۹', '٠١٢٣٤٥٦٧٨٩'
    )},
}


class ListOptions:
    def __init__(self, q: str = Query('', max_length=100), page: int | None = Query(None, ge=1),
                 limit: int = Query(20, ge=1, le=100), sort: str = Query('', max_length=30),
                 date_from: str = Query('', max_length=10), date_to: str = Query('', max_length=10)):
        self.q, self.page, self.limit, self.sort = q, page, limit, sort
        self.start, self.end = parse_days(date_from, date_to)

    def dates(self, field='created_at', strings=False):
        bounds = {}
        if self.start:
            bounds['$gte'] = self.start.date().isoformat() if strings else self.start.astimezone(timezone.utc)
        if self.end:
            bounds['$lt'] = self.end.date().isoformat() if strings else self.end.astimezone(timezone.utc)
        return {field: bounds} if bounds else {}


def parse_days(start, end):
    try:
        a = datetime.combine(date.fromisoformat(start), time.min, IRAN) if start else None
        b = datetime.combine(date.fromisoformat(end), time.min, IRAN) if end else None
        if a and b and a > b: raise ValueError()
        return a, b + timedelta(days=1) if b else None
    except (ValueError, OverflowError):
        raise HTTPException(422, 'بازه تاریخ معتبر نیست؛ تاریخ شروع باید قبل از پایان باشد')


def low_stock_threshold():
    settings = db.admin_dashboard_settings.find_one(
        {"id": "system-thresholds"}, {"thresholds.low_stock": 1}
    ) or {}
    return settings.get("thresholds", {}).get("low_stock", DEFAULT_LOW_STOCK)


def fill_daily_rows(rows, start, end, **defaults):
    by_day = {row["_id"]: row for row in rows}
    days = (
        (start.date() + timedelta(days=offset)).isoformat()
        for offset in range((end.date() - start.date()).days)
    )
    return [by_day.get(day, {"_id": day, **defaults}) for day in days]


def paid_orders_between(start, end):
    window = {"$gte": start, "$lt": end}
    return {
        "status": {"$in": ["paid", "processing", "shipped", "delivered"]},
        "$or": [{"paid_at": window}, {"paid_at": None, "created_at": window}],
    }


def daily_revenue(start, end):
    rows = db.orders.aggregate([
        {"$match": paid_orders_between(start, end)},
        {"$group": {
            "_id": {"$dateToString": {
                "format": "%Y-%m-%d",
                "date": {"$ifNull": ["$paid_at", "$created_at"]},
                "timezone": IRAN.key,
            }},
            "revenue": {"$sum": "$total"},
            "orders": {"$sum": 1},
        }},
    ])
    return fill_daily_rows(rows, start, end, revenue=0, orders=0)


def search(term, fields):
    term = term.strip().translate(str.maketrans('۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩يك', '01234567890123456789یک'))
    if not term: return {}
    pattern = ''.join(SEARCH_CHARACTER_EQUIVALENTS.get(char, re.escape(char)) for char in term)
    return {'$or': [{key: {'$regex': pattern, '$options': 'i'}} for key in fields]}


def choice(value, allowed, label):
    if value and value not in allowed: raise HTTPException(422, f'{label} معتبر نیست')
    return value


def amount_range(low, high, field):
    if any(value is not None and value > MAX_STORED_INTEGER for value in (low, high)):
        raise HTTPException(422, 'مبلغ واردشده بیش از حد مجاز است')
    if low is not None and high is not None and low > high:
        raise HTTPException(422, 'حداقل مبلغ نباید بیشتر از حداکثر باشد')
    bounds = {}
    if low is not None: bounds['$gte'] = low
    if high is not None: bounds['$lte'] = high
    return {field: bounds} if bounds else {}


def listing(collection, query, options, sorts=None, default='newest', projection=None, stages=None, legacy_limit=500, *, admin_id=None):
    sorts = sorts or {'newest': ('created_at', -1), 'oldest': ('created_at', 1)}
    ordering = options.sort or default
    choice(ordering, sorts, 'مرتب‌سازی')
    field, direction = sorts[ordering]
    pipeline = (stages or []) + [{'$match': query}]
    if options.page is None:
        tail = [{'$sort': {field: direction, 'id': direction}}]
        if legacy_limit: tail.append({'$limit': legacy_limit})
        if projection: tail.append({'$project': projection})
        return [public(row, admin_id=admin_id) for row in collection.aggregate(pipeline + tail)]
    count = list(collection.aggregate(pipeline + [{'$count': 'total'}]))
    total = count[0]['total'] if count else 0
    pages = max(1, (total + options.limit - 1) // options.limit)
    page = min(options.page, pages)
    tail = [{'$sort': {field: direction, 'id': direction}}, {'$skip': (page - 1) * options.limit}, {'$limit': options.limit}]
    if projection: tail.append({'$project': projection})
    return {'items': [public(row, admin_id=admin_id) for row in collection.aggregate(pipeline + tail)], 'total': total, 'page': page, 'pages': pages}


def coupon_stages():
    return [{'$set': {'effective_status': {'$switch': {'branches': [
        {'case': {'$eq': ['$active', False]}, 'then': 'inactive'},
        {'case': {'$and': [{'$ne': [{'$ifNull': ['$expires_at', None]}, None]}, {'$ne': ['$expires_at', '']},
                         {'$lte': [{'$convert': {'input': '$expires_at', 'to': 'date', 'onError': None, 'onNull': None}}, now()]}]}, 'then': 'expired'},
        {'case': {'$gte': [{'$ifNull': ['$used', 0]}, '$usage_limit']}, 'then': 'exhausted'},
    ], 'default': 'usable'}}}}]
