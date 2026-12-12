"""Cart, order, and payment HTTP endpoints."""

from datetime import timedelta
import re
import secrets
import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import RedirectResponse
from .admin_lists import search
from .commerce import quote, checkout, cancel_order, require_payable_order, settle_payment
from .config import get_settings
from .database import db, now, public
from .payments import verify_gateway_payment
from .schemas import QuoteInput, CheckoutInput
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


@router.get("/api/orders/{order_id}")
def get_order(order_id: str, user=Depends(current_user)):
    order = db.orders.find_one({"id": order_id, "user_id": user["id"]})
    if not order:
        raise HTTPException(404, "سفارش پیدا نشد")
    return public(order)


@router.post("/api/orders/{order_id}/cancel")
def cancel(order_id: str, user=Depends(current_user)):
    order = db.orders.find_one({"id": order_id, "user_id": user["id"]})
    if (
        order
        and order["status"] == "pending"
        and order.get("payment", {})
        and order["payment"]["provider"] == "zarinpal"
        and not order["payment"].get("retryable")
    ):
        check_payment(order)
    if not cancel_order(order_id, user["id"]):
        raise HTTPException(409, "این سفارش قابل لغو نیست")
    return {"ok": True}


@router.post("/api/orders/{order_id}/pay")
def pay(order_id: str, user=Depends(current_user)):
    order = db.orders.find_one({"id": order_id, "user_id": user["id"]})
    if not order:
        raise HTTPException(404, "سفارش پیدا نشد")
    if order["status"] != "pending" or order["expires_at"] <= now():
        raise HTTPException(409, "این سفارش قابل پرداخت نیست")
    require_payable_order(order, user)
    if order.get("payment") and not order["payment"].get("retryable"):
        return {"url": order["payment"]["url"]}
    claim = (
        {
            "id": order_id,
            "status": "pending",
            "payment.authority": order["payment"]["authority"],
        }
        if order.get("payment")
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
        if config.payment_provider == "development":
            authority = "DEV-" + secrets.token_hex(16)
            url = f"/payment/{order_id}"
        else:
            host = (
                "sandbox.zarinpal.com"
                if config.zarinpal_sandbox
                else "payment.zarinpal.com"
            )
            r = httpx.post(
                f"https://{host}/pg/v4/payment/request.json",
                json={
                    "merchant_id": config.zarinpal_merchant_id,
                    "amount": order["total"] * 10,
                    "currency": "IRR",
                    "callback_url": config.api_public_url
                    + f"/api/payments/callback/{order_id}",
                    "description": "سفارش " + order["number"],
                    "metadata": {"mobile": user["phone"]},
                },
                timeout=20,
            )
            r.raise_for_status()
            data = r.json().get("data") or {}
            if (
                data.get("code") != 100
                or not isinstance(data.get("authority"), str)
                or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", data["authority"])
            ):
                raise ValueError("Gateway rejected request")
            authority = data["authority"]
            payment_host = (
                "sandbox.zarinpal.com"
                if config.zarinpal_sandbox
                else "www.zarinpal.com"
            )
            url = f"https://{payment_host}/pg/StartPay/{authority}"
        saved = db.orders.update_one(
            owned_claim,
            {
                "$set": {
                    "status": "pending",
                    "payment": {
                        "authority": authority,
                        "url": url,
                        "provider": config.payment_provider,
                        "sandbox": config.zarinpal_sandbox,
                    },
                }
            },
        )
        if not saved.modified_count:
            raise ValueError("Order changed while payment was created")
        return {"url": url}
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
    result = check_payment(order)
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


def check_payment(order):
    payment = order["payment"]
    if order["status"] == "pending" and payment.get("retryable"):
        if order["expires_at"] <= now():
            cancel_order(order["id"], expired=True)
        return "failed"

    identity = {"id": order["id"], "payment.authority": payment["authority"]}
    claimed = db.orders.update_one(
        {
            **identity,
            "status": "pending",
            "payment.retryable": {"$ne": True},
        },
        {"$set": {"status": "verifying", "verification_started": now()}},
    )
    if not claimed.modified_count:
        # A crashed verifier can be retried while its inventory remains reserved.
        claimed = db.orders.update_one(
            {
                **identity,
                "status": "verifying",
                "verification_started": {"$lt": now() - timedelta(minutes=1)},
            },
            {"$set": {"verification_started": now()}},
        )
        if not claimed.modified_count:
            return "pending"
    try:
        successful = verify_gateway_payment(order)
        if not successful:
            if order["expires_at"] <= now():
                cancel_order(order["id"], expired=True)
            return "failed"
    except Exception:
        return "pending"
    return "paid"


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
