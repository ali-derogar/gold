"""SMS settings and the durable order notification queue."""

from datetime import timedelta
import logging
import re

import httpx
from pydantic import BaseModel, Field, StrictBool, field_validator, model_validator
from pymongo import ReturnDocument
from pymongo.errors import PyMongoError

from .config import get_settings
from .database import db, now
from .schemas import Phone
from .sms import PatternRejected, send_pattern

config = get_settings()
logger = logging.getLogger("zarrin")
SETTINGS_ID = "order-sms"
STAGES = {"paid": 1, "processing": 2, "shipped": 3, "delivered": 4}
RETRY_DELAYS = (timedelta(minutes=1), timedelta(minutes=5))


class OrderSmsRecipients(BaseModel):
    model_config = {"extra": "forbid"}

    customer: StrictBool
    admin: StrictBool


class OrderSmsEvents(BaseModel):
    model_config = {"extra": "forbid"}

    paid: OrderSmsRecipients
    processing: OrderSmsRecipients
    shipped: OrderSmsRecipients
    delivered: OrderSmsRecipients


class SmsPattern(BaseModel):
    model_config = {"extra": "forbid"}

    code: str | None

    @field_validator("code")
    @classmethod
    def normalize_code(cls, value):
        return (value.strip() or None) if value is not None else None


class OrderSmsPattern(SmsPattern):
    # Accept the old setting from clients without saving it.
    include_recipient_name: StrictBool = Field(default=True, exclude=True)
    admin_code: str | None = None

    @field_validator("admin_code")
    @classmethod
    def normalize_admin_code(cls, value):
        return cls.normalize_code(value)


class SmsPatterns(BaseModel):
    model_config = {"extra": "forbid"}

    otp: SmsPattern
    paid: OrderSmsPattern
    processing: OrderSmsPattern
    shipped: OrderSmsPattern
    delivered: OrderSmsPattern


class OrderSmsSettings(BaseModel):
    model_config = {"extra": "forbid"}

    admin_phones: list[str]
    events: OrderSmsEvents
    patterns: SmsPatterns | None = None

    @model_validator(mode="before")
    @classmethod
    def accept_legacy_phone(cls, data):
        if not isinstance(data, dict) or "admin_phone" not in data:
            return data
        data = dict(data)
        phone = data.pop("admin_phone")
        if "admin_phones" not in data:
            empty = phone is None or (isinstance(phone, str) and not phone.strip())
            data["admin_phones"] = [] if empty else [phone]
        return data

    @field_validator("admin_phones")
    @classmethod
    def normalize_phones(cls, phones):
        return list(dict.fromkeys(Phone(phone=phone).phone for phone in phones))


def _settings_with_defaults(settings):
    settings = settings or {}
    events = settings.get("events", {})
    patterns = settings.get("patterns", {})
    legacy_phone = settings.get("admin_phone")
    return {
        "admin_phones": settings.get("admin_phones", [legacy_phone] if legacy_phone else []),
        "events": {event: events.get(event, {"customer": True, "admin": True}) for event in STAGES},
        "patterns": {
            "otp": patterns.get("otp", {"code": None}),
            **{
                event: {
                    "code": None, "admin_code": None,
                    **patterns.get(event, {}),
                    "include_recipient_name": True,
                }
                for event in STAGES
            },
        },
    }


def load_settings(session=None):
    settings = db.settings.find_one({"id": SETTINGS_ID}, session=session)
    return _settings_with_defaults(settings)


def save_settings(data: OrderSmsSettings):
    changes = data.model_dump(exclude={"patterns"})
    if data.patterns is not None:
        for name, pattern in data.patterns.model_dump(exclude_unset=True).items():
            for field, value in pattern.items():
                changes[f"patterns.{name}.{field}"] = value
    saved = db.settings.find_one_and_update(
        {"id": SETTINGS_ID}, {"$set": changes, "$unset": {"admin_phone": ""}},
        upsert=True, return_document=ReturnDocument.AFTER,
    )
    return _settings_with_defaults(saved)


def load_otp_pattern_code():
    return load_settings()["patterns"]["otp"]["code"]


def settings_response(settings):
    phones = settings["admin_phones"]
    return {
        **settings,
        "admin_phone": phones[0] if phones else None,
        "provider": config.sms_provider,
        "otp_variable": config.farazsms_otp_variable,
        "pattern_configured": {name: bool(pattern["code"]) for name, pattern in settings["patterns"].items()},
    }


def enqueue_order_sms(order, event, session):
    if config.sms_provider != "farazsms":
        return
    settings = load_settings(session)
    pattern = settings["patterns"][event]
    if not (pattern["code"] or pattern["admin_code"]):
        return
    enabled = settings["events"][event]
    recipients = {}
    phone = order.get("phone")
    if (
        enabled["customer"]
        and pattern["code"]
        and isinstance(phone, str)
        and re.fullmatch(r"09[0-9]{9}", phone)
        and db.users.find_one(
            {"id": order["user_id"], "role": "customer", "phone": phone, "verified_phone": phone},
            {"_id": 1},
            session=session,
        )
    ):
        recipients[phone] = ["customer"]
    if enabled["admin"]:
        for admin_phone in settings["admin_phones"]:
            recipients.setdefault(admin_phone, []).append("admin")
    if not recipients:
        return

    attributes = {"order_number": order["number"]}
    if event == "paid":
        attributes["amount"] = str(order["total"])
    if event == "shipped":
        attributes["tracking_code"] = order["tracking_code"]
    stamp = now()
    db.order_sms.insert_many(
        [
            {
                "order_id": order["id"],
                "event": event,
                "stage": STAGES[event],
                "recipient": recipient,
                "audiences": audiences,
                "attributes": attributes,
                "state": "queued",
                "attempts": 0,
                "next_attempt_at": stamp,
                "created_at": stamp,
            }
            for recipient, audiences in recipients.items()
        ],
        session=session,
    )


def _recipient_name(order):
    address = (order or {}).get("address") or {}
    name = address.get("name")
    name = " ".join(name.split()) if isinstance(name, str) else ""
    return name or "مشتری زرین"


def _admin_attributes(order, event):
    attributes = {
        "order_number": order["number"],
        "recipient_name": _recipient_name(order),
        "customer_phone": order.get("phone") or "ثبت‌نشده",
        "amount": str(order["total"]),
        "item_count": str(sum(item["quantity"] * (item.get("piece_count") or 1) for item in order["items"])),
    }
    if event in ("shipped", "delivered"):
        attributes["tracking_code"] = order.get("tracking_code") or "ثبت‌نشده"
    return attributes


def _prepare_delivery(job):
    event = job["event"]
    settings = load_settings()
    enabled = settings["events"][event]
    audiences = job["audiences"]
    customer = "customer" in audiences and enabled["customer"]
    admin = "admin" in audiences and enabled["admin"] and job["recipient"] in settings["admin_phones"]
    pattern = settings["patterns"][event]
    admin_code = pattern["admin_code"] if admin else None
    code = admin_code or pattern["code"]
    if not (customer or admin) or config.sms_provider != "farazsms" or not code:
        return None

    if admin_code:
        order = db.orders.find_one(
            {"id": job["order_id"]},
            {"_id": 0, "number": 1, "address.name": 1, "phone": 1, "total": 1, "items.quantity": 1, "items.piece_count": 1, "tracking_code": 1},
        )
        if not order:
            return None
        attributes = _admin_attributes(order, event)
    else:
        order = db.orders.find_one({"id": job["order_id"]}, {"_id": 0, "address.name": 1})
        attributes = {**job["attributes"], "recipient_name": _recipient_name(order)}
    return code, attributes


def _retry_delivery(job):
    attempts = job["attempts"]
    if attempts <= len(RETRY_DELAYS):
        return {"state": "queued", "next_attempt_at": now() + RETRY_DELAYS[attempts - 1]}
    return {"state": "failed"}


def delivery_result(job):
    try:
        delivery = _prepare_delivery(job)
    except PyMongoError:
        # Settings and order reads happen before any request to the provider.
        return _retry_delivery(job)
    if delivery is None:
        return {"state": "skipped"}

    code, attributes = delivery
    try:
        provider_id = send_pattern(code, job["recipient"], attributes)
        result = {"state": "accepted"}
        if isinstance(provider_id, (int, str)):
            result["provider_id"] = provider_id
        return result
    except (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout):
        pass
    except httpx.HTTPStatusError as error:
        status = error.response.status_code
        if 400 <= status < 500 and status not in (408, 429):
            return {"state": "failed"}
        if status != 429:
            return {"state": "unknown"}
    except PatternRejected:
        return {"state": "failed"}
    except (httpx.RequestError, ValueError):
        return {"state": "unknown"}

    return _retry_delivery(job)


def dispatch_order_sms():
    stamp = now()
    # A worker may have submitted a message just before stopping. The provider
    # does not offer a request idempotency key, so an expired claim is terminal.
    stale = db.order_sms.update_many(
        {"state": "sending", "claim_until": {"$lte": stamp}},
        {"$set": {"state": "unknown", "updated_at": stamp}, "$unset": {"claim_until": ""}},
    )
    if stale.modified_count:
        logger.warning("%s order SMS claims expired with unknown delivery", stale.modified_count)

    due = {"state": "queued", "next_attempt_at": {"$lte": stamp}}
    projection = {"order_id": 1, "recipient": 1, "stage": 1}
    processed = 0
    with db.order_sms.find(due, projection).sort("next_attempt_at", 1) as candidates:
        for candidate in candidates:
            claim = {"_id": candidate["_id"], **due}
            earlier = db.order_sms.find_one(
                {
                    "order_id": candidate["order_id"],
                    "recipient": candidate["recipient"],
                    "stage": {"$lt": candidate["stage"]},
                    "state": {"$in": ["queued", "sending"]},
                },
                {"_id": 1},
            )
            if earlier:
                db.order_sms.update_one(claim, {"$set": {"next_attempt_at": stamp + timedelta(seconds=10)}})
                continue
            job = db.order_sms.find_one_and_update(
                claim,
                {
                    "$set": {"state": "sending", "claim_until": now() + timedelta(minutes=2)},
                    "$inc": {"attempts": 1},
                },
                return_document=ReturnDocument.AFTER,
            )
            if not job:
                continue
            result = delivery_result(job)
            db.order_sms.update_one(
                {"_id": job["_id"], "state": "sending", "attempts": job["attempts"]},
                {"$set": {**result, "updated_at": now()}, "$unset": {"claim_until": ""}},
            )
            if result["state"] in ("failed", "unknown"):
                logger.warning("Order SMS %s for %s (%s)", result["state"], job["attributes"]["order_number"], job["event"])
            processed += 1
            if processed == 10:
                break
