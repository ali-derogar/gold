"""Dashboard, orders, customers, coupons, and store settings."""

from datetime import datetime, timedelta, timezone
from uuid import uuid4
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from .admin_lists import (
    ListOptions,
    listing,
    search,
    choice,
    amount_range,
    coupon_stages,
    daily_revenue,
    low_stock_threshold,
    IRAN,
)
from .catalog import store
from .commerce import advance_order
from .database import client, db, now, public
from .media import validate_uploaded_images
from .order_export import ORDER_EXPORT_FIELDS, XLSX_MIME, export_order_workbook
from .order_sms import (
    OrderSmsSettings,
    load_settings,
    save_settings,
    settings_response,
)
from .orders import cancel_order_after_payment_check, check_payment, order_filters
from .payments import OPEN_GATEWAY_PAYMENTS, payment_review
from .schemas import Address, AdminCustomerUpdate, CouponInput, StoreInput, OrderUpdate
from .security import admin_user, limit

router = APIRouter()
ORDER_SORTS = {
    "newest": ("created_at", -1),
    "oldest": ("created_at", 1),
    "total-asc": ("total", 1),
    "total-desc": ("total", -1),
}


@router.get("/api/admin/stats")
def admin_stats(options: ListOptions = Depends(), user=Depends(admin_user)):
    today = now().astimezone(IRAN).replace(hour=0, minute=0, second=0, microsecond=0)
    start = options.start or today - timedelta(days=13)
    end = options.end or today + timedelta(days=1)
    if start >= end or (end - start).days > 366:
        raise HTTPException(422, "بازه پیشخوان باید بین ۱ تا ۳۶۶ روز باشد")
    period = {"created_at": {"$gte": start, "$lt": end}}
    daily = daily_revenue(start, end)
    threshold = low_stock_threshold()
    return {
        "revenue": sum(day["revenue"] for day in daily),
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
                {"active": True, "variants": {"$elemMatch": {"stock": {"$gt": 0, "$lte": threshold}}}}
            ).sort([("name", 1), ("id", 1)]).limit(10)
        ],
        "daily": daily,
        "date_from": start.date().isoformat(),
        "date_to": (end - timedelta(days=1)).date().isoformat(),
        "recent_orders": [
            public(o, admin_id=user["id"])
            for o in db.orders.find(period)
            .sort([("created_at", -1), ("id", -1)])
            .limit(8)
        ],
    }


@router.get("/api/admin/order-sms")
def get_order_sms_settings(user=Depends(admin_user)):
    return settings_response(load_settings())


@router.put("/api/admin/order-sms")
def update_order_sms_settings(data: OrderSmsSettings, user=Depends(admin_user)):
    return settings_response(save_settings(data))


class AdminOrderFilters:
    def __init__(
        self,
        status: str = Query("", max_length=30),
        min_total: int | None = Query(None, ge=0),
        max_total: int | None = Query(None, ge=0),
        customer_id: str = Query("", max_length=100),
        options: ListOptions = Depends(),
    ):
        self.options = options
        self.query = {
            **order_filters(status, options.q, admin=True),
            **options.dates(),
            **amount_range(min_total, max_total, "total"),
        }
        if customer_id:
            self.query["user_id"] = customer_id


@router.get("/api/admin/orders")
def admin_orders(filters: AdminOrderFilters = Depends(), user=Depends(admin_user)):
    result = listing(
        db.orders, filters.query, filters.options, sorts=ORDER_SORTS,
        admin_id=user['id'],
    )
    if isinstance(result, dict):
        result["counts"] = {}
    return result


@router.get("/api/admin/orders/export", response_class=StreamingResponse,
            responses={200: {"content": {XLSX_MIME: {}}}})
def admin_orders_export(filters: AdminOrderFilters = Depends(), user=Depends(admin_user)):
    ordering = choice(filters.options.sort or "newest", ORDER_SORTS, "مرتب‌سازی")
    field, direction = ORDER_SORTS[ordering]
    orders = db.orders.find(filters.query, ORDER_EXPORT_FIELDS).sort([(field, direction), ("id", direction)]).allow_disk_use(True)
    return export_order_workbook(orders)


@router.get("/api/admin/orders/payment-queue")
def admin_payment_queue(options: ListOptions = Depends(), user=Depends(admin_user)):
    query = {**OPEN_GATEWAY_PAYMENTS, **order_filters("", options.q, admin=True), **options.dates()}
    options.page = options.page or 1
    result = listing(
        db.orders, query, options, sorts={key: ORDER_SORTS[key] for key in ("oldest", "newest")},
        default="oldest",
        projection={"id": 1, "number": 1, "total": 1, "status": 1, "created_at": 1,
                    "verification_started": 1, "verification_error": 1, "payment": 1},
    )
    for row in result["items"]:
        row["payment_review"] = payment_review(row)
        row.pop("payment")
        row.pop("verification_started", None)
        row.pop("verification_error", None)
    return result


@router.post("/api/admin/orders/{oid}/verify-payment")
def admin_recheck_payment(oid: str, user=Depends(admin_user)):
    order = db.orders.find_one({"id": oid, "payment.provider": "zarinpal"})
    if not order:
        raise HTTPException(404, "پرداخت پیدا نشد")
    review = payment_review(order)
    if not review["can_recheck"] or review["retry_at"]:
        return review
    limit("admin-payment-check:" + user["id"], 10, 60)
    check_payment(order)
    result = payment_review(db.orders.find_one({"id": oid}))
    if not result:
        raise HTTPException(409, "اطلاعات پرداخت تغییر کرده است. صفحه را تازه کنید")
    return result


def admin_order_with_payment_review(order):
    review = payment_review(order)
    return {**order, "payment_review": review} if review else order


@router.patch("/api/admin/orders/{oid}")
def update_order(oid: str, data: OrderUpdate, user=Depends(admin_user)):
    if data.status != "cancelled":
        return admin_order_with_payment_review(advance_order(oid, data, admin_id=user['id']))
    order = db.orders.find_one({"id": oid})
    if not order:
        raise HTTPException(404)
    if not cancel_order_after_payment_check(order):
        raise HTTPException(
            409,
            "فقط سفارش پرداخت‌نشده قابل لغو است؛ بازپرداخت از درگاه انجام می‌شود",
        )
    return admin_order_with_payment_review(public(db.orders.find_one({"id": oid}), admin_id=user['id']))


@router.get("/api/admin/orders/{oid}")
def admin_order(oid: str, user=Depends(admin_user)):
    order = db.orders.find_one({"id": oid})
    if not order:
        raise HTTPException(404, "سفارش پیدا نشد")
    return admin_order_with_payment_review(public(order, admin_id=user['id']))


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
        admin_id=user['id'],
    )


@router.patch("/api/admin/customers/{customer_id}")
def update_customer(customer_id: str, data: AdminCustomerUpdate, user=Depends(admin_user)):
    query = {"id": customer_id, "role": "customer"}
    current = db.users.find_one(query)
    if not current:
        raise HTTPException(404, "مشتری پیدا نشد")

    changes = {
        field: value for field, value in data.model_dump(exclude_none=True).items()
        if value != (current.get(field) or "")
    }
    if changes:
        next_fields = {**current, **changes}
        if current.get("password_hash") and ({"email", "username"} & changes.keys()):
            if not (next_fields.get("email") or next_fields.get("username")):
                raise HTTPException(422, "حداقل نام کاربری یا ایمیل را وارد کنید")

        update = {}
        set_fields = {field: value for field, value in changes.items() if value}
        unset_fields = {field: "" for field, value in changes.items() if not value}
        if "phone" in changes:
            set_fields["verified_phone"] = None
        if set_fields:
            update["$set"] = set_fields
        if unset_fields:
            update["$unset"] = unset_fields

        query.update({field: current.get(field) for field in changes})
        if changes.keys() - {"name"}:
            query["auth_version"] = current.get("auth_version")
            update["$inc"] = {"auth_version": 1}

        try:
            current = db.users.find_one_and_update(query, update, return_document=ReturnDocument.AFTER)
        except DuplicateKeyError as error:
            raise HTTPException(409, "این شماره موبایل، نام کاربری یا ایمیل قبلاً ثبت شده است") from error
        if not current:
            raise HTTPException(409, "اطلاعات مشتری هم‌زمان تغییر کرد. فرم را دوباره باز کنید")

    result = public(current, admin_id=user["id"])
    for field in ("password_hash", "verified_phone", "auth_version"):
        result.pop(field, None)
    return result


@router.put("/api/admin/customers/{customer_id}/addresses/{address_id}")
def update_customer_address(customer_id: str, address_id: str, data: Address, user=Depends(admin_user)):
    address = {"id": address_id, **data.model_dump()}
    result = db.users.update_one(
        {"id": customer_id, "role": "customer", "addresses.id": address_id},
        {"$set": {"addresses.$": address}},
    )
    if not result.matched_count:
        raise HTTPException(404, "آدرس مشتری پیدا نشد")
    return address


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


def coupon_fields(data: CouponInput):
    fields = data.model_dump()
    if data.expires_at:
        try:
            value = datetime.fromisoformat(data.expires_at)
            if not value.tzinfo:
                raise ValueError()
            fields["expires_at"] = value.astimezone(timezone.utc).isoformat()
        except (ValueError, OverflowError):
            raise HTTPException(422, "تاریخ انقضا باید دارای منطقه زمانی باشد") from None
    return fields


@router.post("/api/admin/coupons", status_code=201)
def create_coupon(data: CouponInput, user=Depends(admin_user)):
    row = {"id": str(uuid4()), **coupon_fields(data), "used": 0}
    db.coupons.insert_one(row)
    return public(row)


@router.put("/api/admin/coupons/{cid}")
def update_coupon(cid: str, data: CouponInput, user=Depends(admin_user)):
    fields = coupon_fields(data)
    current = db.coupons.find_one({"id": cid})
    if not current:
        raise HTTPException(404)
    query = {"id": cid, "code": current["code"]}
    if current["code"] != data.code:
        query["used"] = {"$in": [0, None]}
    updated = db.coupons.find_one_and_update(
        query, {"$set": fields}, return_document=ReturnDocument.AFTER
    )
    if not updated:
        raise HTTPException(409, "کد تخفیف استفاده شده یا هم‌زمان تغییر کرده است. اطلاعات را تازه کنید")
    return public(updated)


@router.put("/api/admin/settings")
def update_settings(data: StoreInput, user=Depends(admin_user)):
    def image_urls(settings):
        return {settings.get("logo"), settings.get("hero_image"), *(settings.get("editorial_images") or [])}

    def commit(session):
        updates = data.model_dump()
        current = db.settings.find_one({"id": "store"}, session=session) or {}
        if "home_category_ids" in data.model_fields_set:
            added_ids = set(data.home_category_ids or []) - set(current.get("home_category_ids") or [])
            if added_ids and db.categories.count_documents({"id": {"$in": list(added_ids)}}, session=session) != len(added_ids):
                raise HTTPException(422, "یکی از دسته‌بندی‌های انتخاب‌شدهٔ صفحهٔ اصلی پیدا نشد")
        else:
            updates.pop("home_category_ids")
        validate_uploaded_images(image_urls(updates) - image_urls(current), "تصویر عمومی فروشگاه در کتابخانه رسانه پیدا نشد", session=session)
        db.settings.update_one({"id": "store"}, {"$set": updates}, session=session)

    with client.start_session() as session:
        session.with_transaction(commit)
    return store()
