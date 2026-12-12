"""Dashboard, orders, customers, coupons, and store settings."""

from datetime import datetime, timedelta
from uuid import uuid4
from fastapi import APIRouter, Depends, HTTPException, Query
from pymongo import ReturnDocument
from .admin_lists import (
    ListOptions,
    listing,
    search,
    choice,
    amount_range,
    coupon_stages,
    fill_daily_rows,
    low_stock_threshold,
    IRAN,
)
from .catalog import store
from .commerce import advance_order, cancel_order
from .config import get_settings
from .database import db, now, public
from .order_sms import (
    OrderSmsSettings,
    load_otp_pattern_code,
    load_settings,
    save_settings,
    settings_response,
)
from .orders import order_filters
from .readiness import integration_status
from .schemas import CouponInput, StoreInput, OrderUpdate
from .security import admin_user

config = get_settings()
router = APIRouter()


@router.get("/api/admin/stats")
def admin_stats(options: ListOptions = Depends(), user=Depends(admin_user)):
    today = now().astimezone(IRAN).replace(hour=0, minute=0, second=0, microsecond=0)
    start = options.start or today - timedelta(days=13)
    end = options.end or today + timedelta(days=1)
    if start >= end or (end - start).days > 366:
        raise HTTPException(422, "بازه پیشخوان باید بین ۱ تا ۳۶۶ روز باشد")
    period = {"created_at": {"$gte": start, "$lt": end}}
    paid = {"status": {"$in": ["paid", "processing", "shipped", "delivered"]}}
    revenue = list(
        db.orders.aggregate(
            [
                {"$match": {**paid, **period}},
                {"$group": {"_id": None, "total": {"$sum": "$total"}}},
            ]
        )
    )
    daily = list(
        db.orders.aggregate(
            [
                {"$match": {**paid, **period}},
                {
                    "$group": {
                        "_id": {
                            "$dateToString": {
                                "format": "%Y-%m-%d",
                                "date": "$created_at",
                                "timezone": "Asia/Tehran",
                            }
                        },
                        "revenue": {"$sum": "$total"},
                        "orders": {"$sum": 1},
                    }
                },
                {"$sort": {"_id": 1}},
            ]
        )
    )
    daily = fill_daily_rows(daily, start, end, revenue=0, orders=0)
    threshold = low_stock_threshold()
    return {
        "revenue": revenue[0]["total"] if revenue else 0,
        "orders": db.orders.count_documents(period),
        "products": db.products.count_documents({"active": True}),
        "customers": db.users.count_documents({"role": "customer"}),
        "pending": db.orders.count_documents(
            {**period, "status": {"$in": ["paid", "processing"]}}
        ),
        "low_stock_threshold": threshold,
        "low_stock": [
            public(p)
            for p in db.products.find(
                {"active": True, "stock": {"$lte": threshold}}
            ).sort([("name", 1), ("id", 1)]).limit(10)
        ],
        "daily": daily,
        "date_from": start.date().isoformat(),
        "date_to": (end - timedelta(days=1)).date().isoformat(),
        "recent_orders": [
            public(o)
            for o in db.orders.find(period)
            .sort([("created_at", -1), ("id", -1)])
            .limit(8)
        ],
    }


@router.get("/api/admin/integrations")
def integrations(user=Depends(admin_user)):
    return integration_status(config, load_otp_pattern_code())


@router.get("/api/admin/order-sms")
def get_order_sms_settings(user=Depends(admin_user)):
    return settings_response(load_settings())


@router.put("/api/admin/order-sms")
def update_order_sms_settings(data: OrderSmsSettings, user=Depends(admin_user)):
    return settings_response(save_settings(data))


@router.get("/api/admin/orders")
def admin_orders(
    status: str = Query("", max_length=30),
    min_total: int | None = Query(None, ge=0),
    max_total: int | None = Query(None, ge=0),
    options: ListOptions = Depends(),
    user=Depends(admin_user),
):
    query = {
        **order_filters(status, options.q, admin=True),
        **options.dates(),
        **amount_range(min_total, max_total, "total"),
    }
    result = listing(
        db.orders,
        query,
        options,
        sorts={
            "newest": ("created_at", -1),
            "oldest": ("created_at", 1),
            "total-asc": ("total", 1),
            "total-desc": ("total", -1),
        },
    )
    if isinstance(result, dict):
        result["counts"] = {}
    return result


@router.patch("/api/admin/orders/{oid}")
def update_order(oid: str, data: OrderUpdate, user=Depends(admin_user)):
    if data.status != "cancelled":
        return advance_order(oid, data)
    if not db.orders.find_one({"id": oid}, {"_id": 1}):
        raise HTTPException(404)
    if not cancel_order(oid):
        raise HTTPException(
            409,
            "فقط سفارش پرداخت‌نشده قابل لغو است؛ بازپرداخت از درگاه انجام می‌شود",
        )
    return public(db.orders.find_one({"id": oid}))


@router.get("/api/admin/orders/{oid}")
def admin_order(oid: str, user=Depends(admin_user)):
    order = db.orders.find_one({"id": oid})
    if not order:
        raise HTTPException(404, "سفارش پیدا نشد")
    return public(order)


@router.get("/api/admin/customers")
def customers(
    has_address: str = "", options: ListOptions = Depends(), user=Depends(admin_user)
):
    choice(has_address, ["true", "false"], "آدرس")
    query = {
        "role": "customer",
        **search(options.q, ["name", "phone", "email", "username"]),
        **options.dates(),
    }
    if has_address:
        query["addresses.0"] = {"$exists": has_address == "true"}
    return listing(
        db.users,
        query,
        options,
        sorts={
            "newest": ("created_at", -1),
            "oldest": ("created_at", 1),
            "name": ("name", 1),
        },
        projection={"password_hash": 0, "verified_phone": 0},
    )


@router.get("/api/admin/coupons")
def coupons(
    status: str = "", options: ListOptions = Depends(), user=Depends(admin_user)
):
    choice(status, ["usable", "inactive", "expired", "exhausted"], "وضعیت تخفیف")
    query = search(options.q, ["code"])
    if status:
        query["effective_status"] = status
    return listing(
        db.coupons,
        query,
        options,
        sorts={
            "code": ("code", 1),
            "percent-desc": ("percent", -1),
            "usage-desc": ("used", -1),
        },
        default="code",
        stages=coupon_stages(),
        legacy_limit=None,
    )


def validate_coupon(data):
    if data.expires_at:
        try:
            value = datetime.fromisoformat(data.expires_at.replace("Z", "+00:00"))
            if not value.tzinfo:
                raise ValueError()
        except ValueError:
            raise HTTPException(422, "تاریخ انقضا باید دارای منطقه زمانی باشد")


@router.post("/api/admin/coupons", status_code=201)
def create_coupon(data: CouponInput, user=Depends(admin_user)):
    validate_coupon(data)
    row = {"id": str(uuid4()), **data.model_dump(), "used": 0}
    db.coupons.insert_one(row)
    return public(row)


@router.put("/api/admin/coupons/{cid}")
def update_coupon(cid: str, data: CouponInput, user=Depends(admin_user)):
    validate_coupon(data)
    current = db.coupons.find_one({"id": cid})
    if not current:
        raise HTTPException(404)
    query = {"id": cid, "code": current["code"]}
    if current["code"] != data.code:
        query["used"] = {"$in": [0, None]}
    updated = db.coupons.find_one_and_update(
        query, {"$set": data.model_dump()}, return_document=ReturnDocument.AFTER
    )
    if not updated:
        raise HTTPException(409, "کد تخفیف استفاده شده یا هم‌زمان تغییر کرده است. اطلاعات را تازه کنید")
    return public(updated)


@router.put("/api/admin/settings")
def update_settings(data: StoreInput, user=Depends(admin_user)):
    db.settings.update_one({"id": "store"}, {"$set": data.model_dump()})
    return store()
