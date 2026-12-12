"""Admin business analytics and private infrastructure monitoring endpoints."""

from datetime import datetime, timedelta, timezone
from functools import lru_cache
import json
from threading import Lock
import time
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from minio import MinioAdmin
from minio.credentials import StaticProvider
from minio.error import MinioException
from pydantic import BaseModel, Field, model_validator
import pymongo
from pymongo.errors import PyMongoError
from urllib3 import PoolManager, Timeout
from urllib3.exceptions import HTTPError as PoolHTTPError

from .admin_lists import DEFAULT_LOW_STOCK, IRAN, ListOptions, coupon_stages, fill_daily_rows
from .config import get_settings
from .database import db, now, public
from .security import admin_user
from .support import SUPPORT_KIND_STAGE
from .system_sampler import HISTORY_KEYS, INTERVAL, RETENTION, SAMPLE_STALE_AFTER, latest_sample, read_samples

router = APIRouter()
config = get_settings()
PAID_STATUSES = ["paid", "processing", "shipped", "delivered"]
SOLD_PIECES = {"$multiply": ["$items.quantity", {"$ifNull": ["$items.piece_count", 1]}]}
DEFAULT_THRESHOLDS = {
    "cpu_warning": 85,
    "cpu_critical": 95,
    "memory_warning": 80,
    "memory_critical": 90,
    "disk_warning": 80,
    "disk_critical": 90,
    "low_stock": DEFAULT_LOW_STOCK,
}


class Thresholds(BaseModel):
    cpu_warning: int = Field(ge=1, le=99)
    cpu_critical: int = Field(ge=2, le=100)
    memory_warning: int = Field(ge=1, le=99)
    memory_critical: int = Field(ge=2, le=100)
    disk_warning: int = Field(ge=1, le=99)
    disk_critical: int = Field(ge=2, le=100)
    low_stock: int = Field(ge=0, le=1000)

    @model_validator(mode="after")
    def warning_before_critical(self):
        for resource, label in (("cpu", "پردازنده"), ("memory", "حافظهٔ رم"), ("disk", "دیسک")):
            if getattr(self, f"{resource}_warning") >= getattr(self, f"{resource}_critical"):
                raise ValueError(f"آستانهٔ هشدار {label} باید کمتر از آستانهٔ بحرانی باشد")
        return self


def _period(options: ListOptions):
    today = now().astimezone(IRAN).replace(hour=0, minute=0, second=0, microsecond=0)
    start = options.start or today - timedelta(days=13)
    end = options.end or today + timedelta(days=1)
    if start >= end or (end - start).days > 366:
        raise HTTPException(422, "بازه پیشخوان باید بین ۱ تا ۳۶۶ روز باشد")
    return start, end, {"created_at": {"$gte": start, "$lt": end}}


def _daily_revenue(start, end):
    rows = list(db.orders.aggregate([
        {"$match": {"status": {"$in": PAID_STATUSES}, "created_at": {"$gte": start, "$lt": end}}},
        {"$group": {
            "_id": {"$dateToString": {"format": "%Y-%m-%d", "date": "$created_at", "timezone": "Asia/Tehran"}},
            "revenue": {"$sum": "$total"}, "orders": {"$sum": 1},
        }},
        {"$sort": {"_id": 1}},
    ]))
    return fill_daily_rows(rows, start, end, revenue=0, orders=0)


def _top_products(period, limit=8):
    return list(db.orders.aggregate([
        {"$match": {"status": {"$in": PAID_STATUSES}, **period}},
        {"$unwind": "$items"},
        {"$group": {
            "_id": "$items.product_id", "name": {"$first": "$items.name"},
            "image": {"$first": "$items.image"}, "units": {"$sum": SOLD_PIECES},
            "revenue": {"$sum": {"$ifNull": ["$items.line_total", {"$multiply": ["$items.price", "$items.quantity"]}]}}
        }},
        {"$sort": {"revenue": -1}}, {"$limit": limit},
    ]))


@router.get("/api/admin/dashboard/{section}")
def business_dashboard(
    section: Literal["sales", "orders", "catalog", "customers", "support", "promotions"],
    options: ListOptions = Depends(), user=Depends(admin_user),
):
    start, end, period = _period(options)
    paid_query = {"status": {"$in": PAID_STATUSES}, **period}
    if section == "sales":
        totals = list(db.orders.aggregate([
            {"$match": paid_query},
            {"$group": {"_id": None, "revenue": {"$sum": "$total"}, "orders": {"$sum": 1}}},
        ]))
        totals = totals[0] if totals else {"revenue": 0, "orders": 0}
        units = list(db.orders.aggregate([
            {"$match": paid_query}, {"$unwind": "$items"},
            {"$group": {"_id": None, "total": {"$sum": SOLD_PIECES}}},
        ]))
        return {
            "revenue": totals["revenue"], "orders": totals["orders"],
            "average_order_value": round(totals["revenue"] / totals["orders"]) if totals["orders"] else 0,
            "units": units[0]["total"] if units else 0, "daily": _daily_revenue(start, end),
            "top_products": _top_products(period), "date_from": start.date().isoformat(),
            "date_to": (end - timedelta(days=1)).date().isoformat(),
        }
    if section == "orders":
        statuses = list(db.orders.aggregate([
            {"$match": period}, {"$group": {"_id": "$status", "count": {"$sum": 1}}}, {"$sort": {"count": -1}},
        ]))
        total = sum(row["count"] for row in statuses)
        abandoned = sum(row["count"] for row in statuses if row["_id"] in ["cancelled", "expired"])
        return {
            "total": total, "by_status": statuses,
            "cancellation_rate": round(100 * abandoned / total, 1) if total else 0,
            "awaiting_payment": db.orders.count_documents({**period, "status": {"$in": ["pending", "starting", "verifying"]}}),
            "awaiting_fulfillment": db.orders.count_documents({**period, "status": {"$in": ["paid", "processing"]}}),
            "recent": [public(order) for order in db.orders.find(period).sort([("created_at", -1), ("id", -1)]).limit(10)],
        }
    if section == "catalog":
        totals = list(db.products.aggregate([
            {"$match": {"active": True, "catalog_kind": "jewelry"}},
            {"$group": {"_id": None, "stock": {"$sum": "$stock"}}},
        ]))
        totals = totals[0] if totals else {"stock": 0}
        thresholds = _read_thresholds()
        low_stock_query = {"active": True, "stock": {"$lte": thresholds["low_stock"]}}
        low_stock = list(db.products.find(low_stock_query).sort("name", 1).limit(20))
        return {
            "active_products": db.products.count_documents({"active": True}), "stock_units": totals["stock"],
            "low_stock_count": db.products.count_documents(low_stock_query),
            "low_stock": [public(product) for product in low_stock], "top_products": _top_products(period),
            "period": {"date_from": start.date().isoformat(), "date_to": (end - timedelta(days=1)).date().isoformat()},
        }
    if section == "customers":
        created = db.users.count_documents({"role": "customer", **period})
        repeat = list(db.orders.aggregate([
            {"$match": paid_query}, {"$group": {"_id": "$user_id", "orders": {"$sum": 1}}},
            {"$match": {"orders": {"$gte": 2}}}, {"$count": "count"},
        ]))
        spend = list(db.orders.aggregate([
            {"$match": paid_query}, {"$group": {"_id": "$user_id", "spend": {"$sum": "$total"}, "orders": {"$sum": 1}}},
            {"$lookup": {"from": "users", "localField": "_id", "foreignField": "id", "as": "customer"}},
            {"$set": {"name": {"$ifNull": [{"$first": "$customer.name"}, "مشتری"]}}},
            {"$project": {"customer": 0}},
            {"$sort": {"spend": -1}}, {"$limit": 8},
        ]))
        daily_signups = db.users.aggregate([
            {"$match": {"role": "customer", **period}},
            {"$group": {"_id": {"$dateToString": {"format": "%Y-%m-%d", "date": "$created_at", "timezone": "Asia/Tehran"}}, "count": {"$sum": 1}}},
        ])
        return {
            "new_customers": created, "repeat_customers": repeat[0]["count"] if repeat else 0,
            "paid_customers": len(db.orders.distinct("user_id", paid_query)),
            "top_customers": spend, "daily_signups": fill_daily_rows(daily_signups, start, end, count=0),
        }
    if section == "support":
        return {
            "tickets_by_status": list(db.tickets.aggregate([{ "$match": period }, {"$group": {"_id": "$status", "count": {"$sum": 1}}}, {"$sort": {"count": -1}}])),
            "tickets_by_kind": list(db.tickets.aggregate([
                {"$match": period}, SUPPORT_KIND_STAGE,
                {"$group": {"_id": "$kind", "count": {"$sum": 1}}}, {"$sort": {"count": -1}},
            ])),
            "unread_contacts": db.contact_messages.count_documents({"status": "new"}),
            "contacts_by_status": list(db.contact_messages.aggregate([{ "$match": period }, {"$group": {"_id": "$status", "count": {"$sum": 1}}}, {"$sort": {"count": -1}}])),
            "reviews_by_status": list(db.reviews.aggregate([{ "$match": period }, {"$group": {"_id": "$status", "count": {"$sum": 1}}}, {"$sort": {"count": -1}}])),
            "pending_reviews": db.reviews.count_documents({"status": "pending"}),
        }
    # Coupon records carry cumulative usage only, so this view reports current
    # campaign state instead of implying a date-filtered redemption history.
    coupons = list(db.coupons.find({}, {"_id": 0, "code": 1, "percent": 1, "used": 1, "usage_limit": 1, "active": 1, "expires_at": 1}).sort("used", -1).limit(12))
    usable_coupons = list(db.coupons.aggregate(coupon_stages() + [{"$match": {"effective_status": "usable"}}, {"$count": "count"}]))
    return {
        "coupon_count": db.coupons.count_documents({}),
        "active_count": usable_coupons[0]["count"] if usable_coupons else 0,
        "total_redemptions": sum(row.get("used", 0) for row in db.coupons.find({}, {"used": 1})),
        "pending_reviews": db.reviews.count_documents({"status": "pending"}),
        "campaigns": coupons, "date_filter_applies": False,
    }


def _read_thresholds():
    row = db.admin_dashboard_settings.find_one({"id": "system-thresholds"}) or {}
    return {**DEFAULT_THRESHOLDS, **row.get("thresholds", {})}


@router.get("/api/admin/system/thresholds")
def get_thresholds(user=Depends(admin_user)):
    return _read_thresholds()


@router.patch("/api/admin/system/thresholds")
def update_thresholds(data: Thresholds, user=Depends(admin_user)):
    values = data.model_dump()
    db.admin_dashboard_settings.update_one(
        {"id": "system-thresholds"}, {"$set": {"thresholds": values, "updated_at": now()}}, upsert=True
    )
    return values


CHECK_INTERVAL = 60
HOST_FIELDS = (*HISTORY_KEYS, "memory_used_bytes", "memory_total_bytes", "disk_used_bytes", "disk_total_bytes")
RANGE_SECONDS = {"1h": 3600, "24h": RETENTION}
RANGE_STEP = {"1h": INTERVAL, "24h": 120}
_check_lock = Lock()
_checks = None
_checks_expire_at = 0.0


def _probe(http, url):
    try:
        with http.stream("GET", url) as response:
            return "up" if response.is_success else "down"
    except (httpx.RequestError, httpx.InvalidURL):
        return "down"


@lru_cache(maxsize=1)
def _minio_admin():
    return MinioAdmin(
        endpoint=config.minio_endpoint, secure=config.minio_secure,
        credentials=StaticProvider(config.minio_access_key, config.minio_secret_key),
        http_client=PoolManager(maxsize=1, timeout=Timeout(connect=1, read=2), retries=False),
    )


def _storage_usage():
    try:
        usage = json.loads(_minio_admin().get_data_usage_info())
        size = usage.get("objectsTotalSize")
        count = usage.get("objectsCount")
        if size is not None and count is not None:
            return {"status": "ok", "bytes": size, "objects": count}
    except (MinioException, PoolHTTPError, OSError, ValueError):
        pass
    return {"status": "unavailable", "bytes": None, "objects": None}


def _database_usage():
    try:
        with pymongo.timeout(2):
            stats = db.command("dbStats")
        return {"status": "ok", "data_size_bytes": stats.get("dataSize"), "storage_size_bytes": stats.get("storageSize"), "collections": stats.get("collections"), "objects": stats.get("objects")}, "up"
    except PyMongoError:
        # The database may still be reachable with a role that cannot run dbStats.
        try:
            with pymongo.timeout(2):
                db.command("ping")
            service = "up"
        except PyMongoError:
            service = "down"
        return {"status": "unavailable", "data_size_bytes": None, "storage_size_bytes": None, "collections": None, "objects": None}, service


def _diagnostics():
    global _checks, _checks_expire_at
    with _check_lock:
        if _checks is not None and time.monotonic() < _checks_expire_at:
            return _checks
        database, mongo_status = _database_usage()
        web = config.monitor_web_url.rstrip("/") + "/icon.svg"
        scheme = "https" if config.minio_secure else "http"
        minio = f"{scheme}://{config.minio_endpoint}/minio/health/ready"
        with httpx.Client(timeout=1.5, trust_env=False) as http:
            services = [
                {"name": "وب‌سایت", "status": _probe(http, web), "target": web},
                {"name": "API", "status": "up", "target": "/api/admin/system/metrics"},
                {"name": "ذخیره‌سازی فایل", "status": _probe(http, minio), "target": minio},
                {"name": "پایگاه داده", "status": mongo_status, "target": "MongoDB"},
            ]
        storage = _storage_usage() if services[2]["status"] == "up" else {"status": "unavailable", "bytes": None, "objects": None}
        _checks = {"database": database, "storage": storage, "services": services}
        _checks_expire_at = time.monotonic() + CHECK_INTERVAL
        return _checks


@router.get("/api/admin/system/metrics")
def system_metrics(user=Depends(admin_user)):
    timestamp = int(time.time())
    stamp, sample = latest_sample(config.monitor_db, timestamp)
    sample_status = "unavailable" if stamp is None else "stale" if timestamp - stamp > SAMPLE_STALE_AFTER else "ok"
    host = {}
    for key in HOST_FIELDS:
        value = sample.get("host", {}).get(key)
        host[key] = {"value": value, "sampled_at": stamp if value is not None else None, "status": sample_status if value is not None else "unavailable"}
    host["status"] = sample_status if any(host[key]["value"] is not None for key in HISTORY_KEYS) else "unavailable"
    container_status = sample.get("container_status", "unavailable")
    if sample_status == "stale" and container_status != "unavailable":
        container_status = "stale"
    diagnostics = _diagnostics()
    database, storage, services = (diagnostics[key] for key in ("database", "storage", "services"))

    thresholds, low_stock_count = None, None
    try:
        with pymongo.timeout(2):
            thresholds = _read_thresholds()
            low_stock_count = db.products.count_documents(
                {"active": True, "stock": {"$lte": thresholds["low_stock"]}}
            )
    except PyMongoError:
        pass
    alerts = []
    for key, title in [("cpu", "پردازنده"), ("memory", "حافظهٔ رم"), ("disk", "فضای دیسک")]:
        value = host[key]["value"]
        if thresholds is None or host[key]["status"] != "ok" or value is None:
            continue
        if value >= thresholds[f"{key}_critical"]:
            alerts.append({"level": "critical", "title": f"{title} بالاتر از حد بحرانی", "value": value})
        elif value >= thresholds[f"{key}_warning"]:
            alerts.append({"level": "warning", "title": f"{title} از حد هشدار گذشته", "value": value})
    if storage["status"] == "unavailable":
        alerts.append({"level": "warning", "title": "آمار حجم فایل‌ها در دسترس نیست"})
    alerts.extend({"level": "critical", "title": f"سرویس {service['name']} پاسخ نمی‌دهد"} for service in services if service["status"] == "down")
    if low_stock_count:
        alerts.append({"level": "warning", "title": f"{low_stock_count} محصول در آستانهٔ کمبود موجودی است"})
    return {
        "sampled_at": datetime.fromtimestamp(stamp, timezone.utc).isoformat() if stamp is not None else None,
        "host": host, "containers": sample.get("containers", []), **diagnostics,
        "sources": {
            "sampler": {"status": sample_status}, "host": {"status": host["status"]},
            "containers": {"status": container_status}, "database": {"status": database["status"]},
            "storage": {"status": storage["status"]},
        },
        "thresholds": thresholds, "alerts": alerts, "low_stock_count": low_stock_count,
    }


@router.get("/api/admin/system/history")
def system_history(range: Literal["1h", "24h"] = Query("1h"), user=Depends(admin_user)):
    end = int(time.time())
    start = end - RANGE_SECONDS[range]
    step = RANGE_STEP[range]
    if range == "1h":
        rows = read_samples(config.monitor_db, """
            SELECT time, cpu, memory, disk, network_rx, network_tx FROM host
            WHERE time > ? AND time <= ? ORDER BY time
        """, (start, end))
    else:
        rows = read_samples(config.monitor_db, """
            SELECT MAX(time), AVG(cpu), AVG(memory), AVG(disk), AVG(network_rx), AVG(network_tx) FROM host
            WHERE time > ? AND time <= ? GROUP BY time / ? ORDER BY MAX(time)
        """, (start, end, step))
    series = {}
    for index, name in enumerate(HISTORY_KEYS, start=1):
        points = [{"time": row[0], "value": row[index]} for row in rows if row[index] is not None]
        series[name] = {"status": "ok" if points else "unavailable", "points": points}
    return {"range": range, "sampled_at": now().isoformat(), "start": start, "end": end, "step": step, "series": series}
