"""FastAPI application composition, middleware, and lifecycle."""

import asyncio
from contextlib import asynccontextmanager
import logging
import secrets  # Kept for existing integrations that patch OTP generation.

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from minio.error import MinioException
from pymongo import timeout
from pymongo.errors import DuplicateKeyError, PyMongoError
from starlette.concurrency import run_in_threadpool
from starlette.types import ASGIApp, Message, Receive, Scope, Send
from urllib3.exceptions import HTTPError as PoolHTTPError

from .account import router as account_router
from .admin_activity import router as admin_activity_router
from .admin_catalog import router as admin_catalog_router
from .admin_dashboard import router as admin_dashboard_router
from .admin_operations import router as admin_operations_router
from .admin_reports import router as admin_reports_router
from .auth import router as auth_router
from .catalog import router as catalog_router
from .category_artworks import router as category_artworks_router
from .commerce import expire_orders
from .config import get_settings
from .database import client, initialize
from .gold_price import router as gold_price_router
from .media import purge_deleted_images, router as media_router
from .media_storage import ensure_media_bucket, health_storage, storage
from .music import router as music_router
from .order_sms import dispatch_order_sms
from .orders import router as orders_router
from .payments import reconcile_payments, verify_gateway_payment
from .reviews import router as reviews_router
from .security import ACCESS_COOKIE, REFRESH_COOKIE, CSRF_HEADER, REFRESH_HEADER
from .support import router as support_router
from .website import router as website_router

config = get_settings()
logger = logging.getLogger("zarrin")
MAX_REQUEST_BYTES = 21 * 1024 * 1024
REQUEST_TOO_LARGE = "حجم درخواست بیشتر از حد مجاز است"


class RequestBodyLimitMiddleware:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        size = 0

        async def receive_with_limit() -> Message:
            nonlocal size
            message = await receive()
            if message["type"] == "http.request":
                size += len(message.get("body", b""))
                if size > MAX_REQUEST_BYTES:
                    raise HTTPException(413, REQUEST_TOO_LARGE)
            return message

        await self.app(scope, receive_with_limit, send)


async def housekeeping(job, error_message):
    while True:
        try:
            await run_in_threadpool(job)
        except Exception:
            logger.exception(error_message)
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
    await run_in_threadpool(ensure_media_bucket, health_storage)
    tasks = [
        asyncio.create_task(housekeeping(reconcile_payments, "Payment reconciliation task failed")),
        asyncio.create_task(housekeeping(expire_orders, "Order expiry task failed")),
        asyncio.create_task(housekeeping(purge_deleted_images, "Media cleanup task failed")),
        asyncio.create_task(order_sms_worker()),
    ]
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
    category_artworks_router,
    website_router,
    catalog_router,
    auth_router,
    account_router,
    orders_router,
    admin_activity_router,
    admin_operations_router,
    admin_dashboard_router,
    admin_reports_router,
    admin_catalog_router,
    gold_price_router,
    media_router,
    music_router,
):
    app.include_router(router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "PATCH"],
    allow_headers=["Content-Type", CSRF_HEADER],
    expose_headers=[REFRESH_HEADER],
)
app.add_middleware(RequestBodyLimitMiddleware)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    length = request.headers.get("content-length", "0")
    if (
        not length.isascii() or not length.isdecimal()
        or len(length) > 20 or int(length) > MAX_REQUEST_BYTES
    ):
        return JSONResponse({"detail": REQUEST_TOO_LARGE}, status_code=413)
    path = request.scope["path"]
    if request.method in ["POST", "PUT", "PATCH", "DELETE"]:
        origin = request.headers.get("origin")
        cookie_auth = (
            path.startswith("/api/auth/")
            or ACCESS_COOKIE in request.cookies or REFRESH_COOKIE in request.cookies
        )
        if (
            (origin is not None and origin not in config.allowed_origins)
            or (origin is None and cookie_auth and request.headers.get(CSRF_HEADER) != "1")
        ):
            return JSONResponse({"detail": "مبدأ درخواست مجاز نیست"}, status_code=403)
        if request.headers.get("sec-fetch-site") == "cross-site":
            return JSONResponse(
                {"detail": "درخواست بین‌سایتی مجاز نیست"}, status_code=403
            )
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    if (
        response.status_code == 401
        or "/auth/" in path
        or "/admin/" in path
        or any(path == route or path.startswith(route + "/") for route in (
            "/api/me", "/api/orders", "/api/payments", "/api/shipment-reports"
        ))
    ):
        response.headers["Cache-Control"] = "no-store"
    if path.startswith("/api/payments/callback/"):
        response.headers["Referrer-Policy"] = "no-referrer"
    return response


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError):
    # Validation errors can otherwise echo passwords, OTPs, and submitted personal data.
    return JSONResponse({
        "detail": [{key: error[key] for key in ("type", "loc", "msg")} for error in exc.errors()],
    }, status_code=422, headers={"Cache-Control": "no-store"})


@app.exception_handler(DuplicateKeyError)
async def duplicate_handler(request, exc):
    return JSONResponse(
        {"detail": "این شناسه، کد یا نامک قبلاً ثبت شده است"}, status_code=409
    )


@app.get("/api/health", responses={503: {"description": "A required service is unavailable"}})
def health(response: Response):
    try:
        with timeout(1):
            client.admin.command("ping")
        database = "ok"
    except PyMongoError:
        database = "unavailable"
    try:
        media = "ok" if health_storage.bucket_exists(config.minio_bucket) else "unavailable"
    except (MinioException, PoolHTTPError, OSError, ValueError):
        media = "unavailable"
    healthy = database == media == "ok"
    response.status_code = 200 if healthy else 503
    response.headers["Cache-Control"] = "no-store"
    return {
        "status": "ok" if healthy else "degraded",
        "database": database,
        "storage": media,
        "environment": config.app_env,
    }
