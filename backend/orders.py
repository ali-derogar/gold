"""Cart, order, and payment HTTP endpoints."""

import secrets

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import RedirectResponse

from .admin_lists import search
from .commerce import quote, checkout, cancel_order, require_payable_order, settle_payment
from .config import get_settings
from .database import db, now, public
from .payments import (
    claim_gateway_verification,
    gateway_payment_url,
    request_gateway_payment,
    run_gateway_check,
)
from .schemas import CheckoutInput, CheckoutKey, QuoteInput
from .security import current_user, limit

config = get_settings()
router = APIRouter()


@router.post("/api/cart/quote")
def cart_quote(data: QuoteInput):
    return quote(data, include_availability=True)


@router.post("/api/orders", status_code=201)
def create_order(data: CheckoutInput, user=Depends(current_user)):
    limit("orders:" + user["id"], 10, 600)
    return checkout(data, user)


@router.get("/api/orders")
def my_orders(
    page: int | None = Query(None, ge=1),
    limit_: int = Query(10, ge=1, le=100, alias="limit"),
    status: str = Query("", max_length=30),
    q: str = Query("", max_length=100),
    user=Depends(current_user),
):
    own = {"user_id": user["id"]}
    query = {**own, **order_filters(status, q)}
    if page is None:
        return [
            public(o)
            for o in db.orders.find(query)
            .sort([("created_at", -1), ("id", -1)])
            .limit(100)
        ]
    result = order_page(query, page, limit_)
    result["counts"] = {
        row["_id"]: row["count"]
        for row in db.orders.aggregate(
            [{"$match": own}, {"$group": {"_id": "$status", "count": {"$sum": 1}}}]
        )
    }
    return result


def order_filters(status, q, admin=False):
    query = {}
    statuses = [
        "pending",
        "starting",
        "verifying",
        "paid",
        "processing",
        "shipped",
        "delivered",
        "cancelled",
        "expired",
    ]
    groups = (
        {
            "pending": ["pending", "starting", "verifying"],
            "active": ["paid", "processing", "shipped"],
        }
        if not admin
        else {}
    )
    if status and status != "all":
        if status in groups:
            query["status"] = {"$in": groups[status]}
        elif status in statuses:
            query["status"] = status
        else:
            raise HTTPException(422, "وضعیت سفارش معتبر نیست")
    fields = ["number", "tracking_code"]
    if admin:
        fields.extend(["phone", "address.name"])
    return {**query, **search(q, fields)}


def order_page(query, page, limit_):
    total = db.orders.count_documents(query)
    pages = max(1, (total + limit_ - 1) // limit_)
    page = min(page, pages)
    items = (
        db.orders.find(query)
        .sort([("created_at", -1), ("id", -1)])
        .skip((page - 1) * limit_)
        .limit(limit_)
    )
    return {
        "items": [public(o) for o in items],
        "total": total,
        "page": page,
        "pages": pages,
        "counts": {},
    }


@router.get("/api/orders/checkout/{key}")
def lookup_checkout(key: CheckoutKey, user=Depends(current_user)):
    return public(db.orders.find_one({"user_id": user["id"], "idempotency_key": key}))


@router.get("/api/orders/{order_id}")
def get_order(order_id: str, user=Depends(current_user)):
    order = db.orders.find_one({"id": order_id, "user_id": user["id"]})
    if not order:
        raise HTTPException(404, "سفارش پیدا نشد")
    return public(order)


@router.post("/api/orders/{order_id}/cancel")
def cancel(order_id: str, user=Depends(current_user)):
    order = db.orders.find_one({"id": order_id, "user_id": user["id"]})
    if not order or not cancel_order_after_payment_check(order, user_id=user["id"]):
        raise HTTPException(409, "این سفارش قابل لغو نیست")
    return {"ok": True}


def cancel_order_after_payment_check(order, *, user_id=None):
    payment = order.get("payment") or {}
    if (
        order["status"] == "pending"
        and payment.get("provider") == "zarinpal"
        and not payment.get("retryable")
    ):
        check_payment(order)
    return cancel_order(order["id"], user_id=user_id)


@router.post("/api/orders/{order_id}/pay")
def pay(order_id: str, user=Depends(current_user)):
    order = db.orders.find_one({"id": order_id, "user_id": user["id"]})
    if not order:
        raise HTTPException(404, "سفارش پیدا نشد")
    if order["status"] != "pending" or order["expires_at"] <= now():
        raise HTTPException(409, "این سفارش قابل پرداخت نیست")
    require_payable_order(order, user)
    provider = config.payment_provider
    previous = order.get("payment")
    if previous and not previous.get("retryable"):
        if previous["provider"] == "zarinpal":
            return {"url": gateway_payment_url(previous)}
        if provider == "development":
            return {"url": previous["url"]}
    claim = (
        {
            "id": order_id,
            "status": "pending",
            "payment.authority": previous["authority"],
        }
        if previous
        else {"id": order_id, "status": "pending", "payment": None}
    )
    started_at = now()
    if not db.orders.update_one(
        {**claim, "expires_at": {"$gt": started_at}},
        {"$set": {"status": "starting", "payment_started_at": started_at}},
    ).modified_count:
        raise HTTPException(409, "پرداخت در حال آماده‌سازی است")
    owned_claim = {"id": order_id, "status": "starting", "payment_started_at": started_at}
    try:
        payment = {"provider": provider, "sandbox": config.zarinpal_sandbox}
        if provider == "development":
            payment["authority"] = "DEV-" + secrets.token_hex(16)
            payment["url"] = f"/payment/{order_id}"
        else:
            payment["authority"] = request_gateway_payment(order, payment["sandbox"])
            payment["url"] = gateway_payment_url(payment)
        saved = db.orders.update_one(
            owned_claim,
            {"$set": {"status": "pending", "payment": payment},
             "$unset": {"verification_started": "", "verification_error": ""}},
        )
        if not saved.modified_count:
            raise ValueError("Order changed while payment was created")
        return {"url": payment["url"]}
    except Exception:
        db.orders.update_one(
            owned_claim, {"$set": {"status": "pending"}}
        )
        raise HTTPException(502, "اتصال به درگاه انجام نشد؛ مجدداً تلاش کنید")


@router.get("/api/payments/callback/{order_id}")
def payment_callback(order_id: str, Authority: str = "", Status: str = ""):
    order = db.orders.find_one(
        {"id": order_id, "payment.authority": Authority, "payment.provider": "zarinpal"}
    )
    if not order or config.payment_provider != "zarinpal":
        raise HTTPException(404, "پرداخت پیدا نشد")
    target = config.app_origin + f"/account/orders/{order_id}"
    if order["status"] in ["paid", "processing", "shipped", "delivered"]:
        return RedirectResponse(target, 303)
    if order["status"] in ["cancelled", "expired"]:
        return RedirectResponse(target, 303)
    result = check_payment(order, inquiry_only=Status != "OK")
    return RedirectResponse(
        target
        + "?payment="
        + (
            "success"
            if result == "paid"
            else "cancelled" if result == "failed" and Status != "OK" else result
        ),
        303,
    )


def check_payment(order, *, inquiry_only=False):
    payment = order["payment"]
    if order["status"] == "pending" and payment.get("retryable"):
        if order["expires_at"] <= now():
            cancel_order(order["id"], expired=True)
        return "failed"

    claimed = claim_gateway_verification(order)
    if not claimed:
        return "pending"
    try:
        if run_gateway_check(claimed, inquiry_only=inquiry_only):
            return "paid"
        if claimed["expires_at"] <= now():
            cancel_order(claimed["id"], expired=True)
        return "failed"
    except Exception:
        return "pending"


@router.post("/api/orders/{order_id}/verify-payment")
def recheck_payment(order_id: str, user=Depends(current_user)):
    limit("payment-check:" + user["id"], 10, 60)
    order = db.orders.find_one({"id": order_id, "user_id": user["id"]})
    if not order:
        raise HTTPException(404, "سفارش پیدا نشد")
    if (
        order["status"] in ["pending", "verifying"]
        and order.get("payment")
        and order["payment"]["provider"] == "zarinpal"
    ):
        check_payment(order)
    return public(db.orders.find_one({"id": order_id, "user_id": user["id"]}))


@router.post("/api/payments/development/{order_id}")
def development_payment(order_id: str, user=Depends(current_user)):
    if config.app_env == "production" or config.payment_provider != "development":
        raise HTTPException(404)
    order = db.orders.find_one(
        {"id": order_id, "user_id": user["id"], "payment.provider": "development"}
    )
    if not order:
        raise HTTPException(404, "پرداخت پیدا نشد")
    if order["expires_at"] <= now() and order["status"] == "pending":
        raise HTTPException(409, "مهلت پرداخت تمام شده است")
    if order["status"] in ["pending", "verifying"]:
        require_payable_order(order, user)
    return settle_payment(
        order_id, order["payment"]["authority"], "TEST-" + secrets.token_hex(6)
    )
