"""ZarinPal payment requests, verification, and background reconciliation."""

import logging
import re
from datetime import timedelta

import httpx
from pymongo import ReturnDocument

from .commerce import settle_payment
from .config import get_settings
from .database import db, now

config = get_settings()
logger = logging.getLogger("zarrin")
VERIFICATION_LEASE = timedelta(minutes=1)
OPEN_GATEWAY_PAYMENTS = {
    "status": {"$in": ["pending", "verifying"]},
    "payment.provider": "zarinpal",
    "payment.authority": {"$type": "string", "$ne": ""},
    "payment.retryable": {"$ne": True},
}
GATEWAY_STATUSES = ("VERIFIED", "PAID", "IN_BANK", "FAILED", "REVERSED")


def payment_review(order):
    payment = (order or {}).get("payment") or {}
    if payment.get("provider") != "zarinpal":
        return None
    last_checked_at = order.get("verification_started")
    check = payment.get("check") or {}
    state = check.get("state", "waiting")
    retry_at = None
    if order["status"] == "verifying" and last_checked_at:
        deadline = last_checked_at + VERIFICATION_LEASE
        if deadline > now():
            retry_at = deadline
    if order["status"] in ("paid", "processing", "shipped", "delivered"):
        state = "confirmed"
    elif payment.get("retryable"):
        state = "failed"
    elif order["status"] == "verifying" and state in ("waiting", "checking"):
        state = "checking" if retry_at else "unconfirmed"
    return {
        "state": state,
        "last_checked_at": last_checked_at,
        "retry_at": retry_at,
        "gateway_code": check.get("code", order.get("verification_error")),
        "gateway_status": check.get("gateway_status"),
        "ref_id": payment.get("ref_id"),
        "sandbox": bool(payment.get("sandbox")),
        "can_recheck": config.payment_provider == "zarinpal"
        and order["status"] in ("pending", "verifying")
        and bool(payment.get("authority")) and not payment.get("retryable"),
    }


def _gateway_origin(sandbox):
    return "https://sandbox.zarinpal.com" if sandbox else "https://payment.zarinpal.com"


def _gateway_request(operation, sandbox, **payload):
    return httpx.post(
        f"{_gateway_origin(sandbox)}/pg/v4/payment/{operation}.json",
        json={"merchant_id": config.zarinpal_merchant_id, **payload},
        headers={"Accept": "application/json"},
        timeout=20,
    )


def gateway_payment_url(payment):
    sandbox = payment.get("sandbox", config.zarinpal_sandbox)
    return f"{_gateway_origin(sandbox)}/pg/StartPay/{payment['authority']}"


def request_gateway_payment(order, sandbox):
    try:
        response = _gateway_request(
            "request",
            sandbox,
            amount=order["total"] * 10,
            currency="IRR",
            callback_url=config.api_public_url + f"/api/payments/callback/{order['id']}",
            description="سفارش " + order["number"],
            metadata={"mobile": order["phone"]},
        )
    except httpx.RequestError as error:
        logger.warning("ZarinPal payment request connection failed (%s)", type(error).__name__)
        raise

    try:
        body = response.json()
    except ValueError:
        logger.warning("ZarinPal payment response was not JSON (HTTP %s)", response.status_code)
        response.raise_for_status()
        raise

    body = body if isinstance(body, dict) else {}
    data = body.get("data")
    data = data if isinstance(data, dict) else {}
    authority = data.get("authority")
    if (
        not response.is_success
        or data.get("code") != 100
        or not isinstance(authority, str)
        or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", authority)
    ):
        errors = body.get("errors")
        code = errors.get("code") if isinstance(errors, dict) else data.get("code")
        logger.warning(
            "ZarinPal payment request failed (HTTP %s, code %s)",
            response.status_code,
            code if type(code) is int and -9999 <= code <= 9999 else "unknown",
        )
        response.raise_for_status()
        raise ValueError("Gateway rejected request")
    return authority


def claim_gateway_verification(order):
    started_at = now()
    status = order["status"]
    claim = {
        "id": order["id"],
        "status": status,
        "payment.authority": order["payment"]["authority"],
    }
    if status == "verifying":
        claim["$or"] = [
            {"verification_started": {"$lte": started_at - VERIFICATION_LEASE}},
            {"verification_started": None},
        ]
    elif status == "pending":
        claim["payment.retryable"] = {"$ne": True}
    else:
        return None
    return db.orders.find_one_and_update(
        claim,
        {"$set": {"status": "verifying", "verification_started": started_at,
                  "payment.check": {"state": "checking"}}},
        return_document=ReturnDocument.AFTER,
    )


def _verification_claim(order):
    return {
        "id": order["id"],
        "status": "verifying",
        "payment.authority": order["payment"]["authority"],
        "verification_started": order["verification_started"],
    }


def _gateway_check(state, code=None, gateway_status=None):
    result = {"state": state}
    if type(code) is int and -9999 <= code <= 9999:
        result["code"] = code
    if gateway_status in GATEWAY_STATUSES:
        result["gateway_status"] = gateway_status
    return result


def _record_unconfirmed_check(order, code=None, gateway_status=None):
    db.orders.update_one(
        _verification_claim(order),
        {"$set": {"payment.check": _gateway_check("unconfirmed", code, gateway_status)}},
    )


def confirm_gateway_failure(order, *, verification_error=None):
    payment = order["payment"]
    response = _gateway_request(
        "inquiry",
        payment.get("sandbox", config.zarinpal_sandbox),
        authority=payment["authority"],
    )
    response.raise_for_status()
    data = response.json().get("data") or {}
    if data.get("code") != 100 or data.get("status") != "FAILED":
        _record_unconfirmed_check(order, data.get("code"), data.get("status"))
        raise ValueError("Gateway verification remains uncertain")
    changes = {"status": "pending", "payment.retryable": True,
               "payment.check": _gateway_check("failed", data["code"], data["status"])}
    if verification_error is not None:
        changes["verification_error"] = verification_error
    failed = db.orders.update_one(
        _verification_claim(order),
        {"$set": changes},
    )
    if not failed.modified_count:
        raise ValueError("Payment verification claim changed")


def verify_gateway_payment(order):
    """Keep inventory reserved if the gateway's verification result is uncertain."""
    payment = order["payment"]
    response = _gateway_request(
        "verify",
        payment.get("sandbox", config.zarinpal_sandbox),
        amount=order["total"] * 10,
        authority=payment["authority"],
    )
    if not response.is_client_error:
        response.raise_for_status()
    result = response.json()
    errors = result.get("errors")
    # A -51 result can precede the final bank outcome. Confirm it by inquiry.
    if isinstance(errors, dict) and errors.get("code") == -51:
        confirm_gateway_failure(order, verification_error=-51)
        return False
    if response.is_client_error:
        _record_unconfirmed_check(order, errors.get("code") if isinstance(errors, dict) else None)
        response.raise_for_status()

    data = result.get("data") or {}
    ref_id = data.get("ref_id")
    if data.get("code") in (100, 101) and type(ref_id) is int and ref_id > 0:
        settle_payment(
            order["id"], payment["authority"], ref_id,
            verification_started=order["verification_started"],
            gateway_code=data["code"],
        )
        return True
    _record_unconfirmed_check(
        order, data.get("code", errors.get("code") if isinstance(errors, dict) else None),
    )
    raise ValueError("Gateway verification remains uncertain")


def run_gateway_check(order, *, inquiry_only=False):
    try:
        if inquiry_only:
            confirm_gateway_failure(order)
            return False
        return verify_gateway_payment(order)
    except Exception:
        db.orders.update_one(
            {**_verification_claim(order), "payment.check.state": "checking"},
            {"$set": {"payment.check": {"state": "unavailable"}}},
        )
        raise


def reconcile_payments():
    # A worker can stop between claiming an order and receiving an authority.
    db.orders.update_many(
        {
            "status": "starting",
            "$or": [
                {"payment_started_at": {"$lt": now() - timedelta(minutes=1)}},
                {
                    "payment_started_at": {"$exists": False},
                    "created_at": {"$lt": now() - timedelta(minutes=1)},
                },
            ],
        },
        {"$set": {"status": "pending"}},
    )
    if config.payment_provider != "zarinpal":
        return
    cutoff = now() - VERIFICATION_LEASE
    query = {
        **OPEN_GATEWAY_PAYMENTS,
        "$or": [
            {"status": "verifying", "verification_started": {"$lte": cutoff}},
            {"status": "verifying", "verification_started": None},
            {
                "status": "pending",
                "expires_at": {"$lte": now()},
            },
        ],
    }
    # Visit orders that have waited longest between verification attempts first.
    for order in db.orders.find(query).sort([("verification_started", 1), ("_id", 1)]).limit(50):
        claimed = claim_gateway_verification(order)
        if not claimed:
            continue
        try:
            run_gateway_check(claimed)
        except Exception:
            logger.warning("Payment verification pending for order %s", order["number"])
