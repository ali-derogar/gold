"""FastAPI application composition, middleware, and lifecycle."""

import asyncio
from contextlib import asynccontextmanager
import logging
import secrets  # Kept for existing integrations that patch OTP generation.

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pymongo.errors import DuplicateKeyError
from starlette.concurrency import run_in_threadpool

from .account import router as account_router
from .admin_catalog import router as admin_catalog_router
from .admin_dashboard import router as admin_dashboard_router
from .admin_operations import router as admin_operations_router
from .admin_reports import router as admin_reports_router
from .auth import router as auth_router
from .catalog import router as catalog_router
from .commerce import expire_orders
from .config import get_settings
from .database import client, initialize
from .media import router as media_router
from .media_storage import storage
from .music import router as music_router
from .order_sms import dispatch_order_sms
from .orders import router as orders_router
from .payments import reconcile_payments, verify_gateway_payment
from .reviews import router as reviews_router
from .support import router as support_router
from .website import router as website_router

config = get_settings()
logger = logging.getLogger("zarrin")


async def housekeeping():
    while True:
        try:
            await run_in_threadpool(reconcile_payments)
            await run_in_threadpool(expire_orders)
        except Exception:
            logger.exception("Order expiry task failed")
        await asyncio.sleep(60)


async def order_sms_worker():
    while True:
        try:
            await run_in_threadpool(dispatch_order_sms)
        except Exception:
            logger.exception("Order SMS worker failed")
        await asyncio.sleep(10)


@asynccontextmanager
async def lifespan(app):
    await run_in_threadpool(initialize)
    tasks = [asyncio.create_task(housekeeping()), asyncio.create_task(order_sms_worker())]
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        client.close()


app = FastAPI(
    title="Zarrin Store API",
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/api/docs" if config.app_env != "production" else None,
    openapi_url="/api/openapi.json" if config.app_env != "production" else None,
    redoc_url=None,
)
# Preserve the order of the already separate routers before the extracted routes.
for router in (
    support_router,
    reviews_router,
    website_router,
    catalog_router,
    auth_router,
    account_router,
    orders_router,
    admin_operations_router,
    admin_dashboard_router,
    admin_reports_router,
    admin_catalog_router,
    media_router,
    music_router,
):
    app.include_router(router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "PATCH"],
    allow_headers=["Content-Type"],
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    length = request.headers.get("content-length", "0")
    if not length.isdigit() or int(length) > 21 * 1024 * 1024:
        return JSONResponse(
            {"detail": "حجم درخواست بیشتر از حد مجاز است"}, status_code=413
        )
    if request.method in ["POST", "PUT", "PATCH", "DELETE"]:
        origin = request.headers.get("origin")
        if origin and origin.rstrip("/") not in config.allowed_origins:
            return JSONResponse({"detail": "مبدأ درخواست مجاز نیست"}, status_code=403)
        if request.headers.get("sec-fetch-site") == "cross-site":
            return JSONResponse(
                {"detail": "درخواست بین‌سایتی مجاز نیست"}, status_code=403
            )
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    path = request.url.path
    if (
        "/auth/" in path
        or "/admin/" in path
        or any(path == route or path.startswith(route + "/") for route in (
            "/api/me", "/api/orders", "/api/shipment-reports"
        ))
    ):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(DuplicateKeyError)
async def duplicate_handler(request, exc):
    return JSONResponse(
        {"detail": "این شناسه، کد یا نامک قبلاً ثبت شده است"}, status_code=409
    )


@app.get("/api/health")
def health():
    client.admin.command("ping")
    try:
        storage.bucket_exists(config.minio_bucket)
        media = "ok"
    except Exception:
        media = "unavailable"
    return {
        "status": "ok" if media == "ok" else "degraded",
        "database": "ok",
        "storage": media,
        "environment": config.app_env,
    }
