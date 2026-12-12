"""Gateway verification and background reconciliation."""

import logging
from datetime import timedelta
import httpx
from .commerce import settle_payment
from .config import get_settings
from .database import db, now

config = get_settings()
logger = logging.getLogger("zarrin")


def verify_gateway_payment(order):
    """Keep inventory reserved if the gateway's verification result is uncertain."""
    sandbox = order["payment"].get("sandbox", config.zarinpal_sandbox)
    host = "sandbox.zarinpal.com" if sandbox else "payment.zarinpal.com"
    response = httpx.post(
        f"https://{host}/pg/v4/payment/verify.json",
        json={
            "merchant_id": config.zarinpal_merchant_id,
            "amount": order["total"] * 10,
            "authority": order["payment"]["authority"],
        },
        timeout=20,
    )
    response.raise_for_status()
    result = response.json()
    data = result.get("data") or {}
    if data.get("code") in [100, 101] and data.get("ref_id"):
        settle_payment(order["id"], order["payment"]["authority"], data["ref_id"])
        return True
    errors = result.get("errors") or {}
    # Verification can return -51 while the buyer is still at the bank. Only
    # the provider's terminal inquiry result permits a new payment or release.
    # The callback's Status parameter is browser-controlled and is not proof.
    if isinstance(errors, dict) and errors.get("code") == -51:
        inquiry = httpx.post(
            f"https://{host}/pg/v4/payment/inquiry.json",
            json={
                "merchant_id": config.zarinpal_merchant_id,
                "authority": order["payment"]["authority"],
            },
            timeout=20,
        )
        inquiry.raise_for_status()
        state = inquiry.json().get("data") or {}
        if state.get("code") == 100 and state.get("status") == "FAILED":
            db.orders.update_one(
                {
                    "id": order["id"],
                    "status": "verifying",
                    "payment.authority": order["payment"]["authority"],
                },
                {
                    "$set": {
                        "status": "pending",
                        "verification_error": -51,
                        "payment.retryable": True,
                    }
                },
            )
            return False
    raise ValueError("Gateway verification remains uncertain")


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
    cutoff = now() - timedelta(minutes=1)
    query = {
        "payment.provider": "zarinpal",
        "$or": [
            {"status": "verifying", "verification_started": {"$lt": cutoff}},
            {
                "status": "pending",
                "expires_at": {"$lte": now()},
                "payment.retryable": {"$ne": True},
            },
        ],
    }
    for order in db.orders.find(query).limit(50):
        claim = {
            "id": order["id"],
            "status": order["status"],
            "payment.authority": order["payment"]["authority"],
        }
        if order["status"] == "verifying":
            claim["verification_started"] = {"$lt": cutoff}
        else:
            claim["payment.retryable"] = {"$ne": True}
        claimed = db.orders.update_one(
            claim, {"$set": {"status": "verifying", "verification_started": now()}}
        )
        if not claimed.modified_count:
            continue
        try:
            verify_gateway_payment(order)
        except Exception:
            logger.warning("Payment verification pending for order %s", order["number"])
