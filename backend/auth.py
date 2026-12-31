"""OTP and password authentication endpoints."""

from datetime import timedelta
import secrets
import time
from uuid import uuid4
from fastapi import APIRouter, HTTPException, Request, Response
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from .config import get_settings
from .database import ADMIN_ACTIVITY, db, new_admin_activity, now
from .order_sms import load_otp_pattern_code
from .schemas import Phone, VerifyOTP, RegisterCustomer, AdminLogin, PasswordLogin
from .security import (
    AUTH_REQUIRED,
    clear_token_cookies,
    issue_tokens,
    limit,
    otp_digest,
    password_matches,
    revoke_tokens,
    rotate_tokens,
)
from .sms import send_pattern

config = get_settings()
router = APIRouter()
_PERSIAN_DIGITS = str.maketrans("0123456789", "۰۱۲۳۴۵۶۷۸۹")


def _persian_digits(value):
    return str(value).translate(_PERSIAN_DIGITS)


@router.post("/api/auth/otp")
def request_otp(data: Phone, request: Request):
    limit("otp-ip:" + request.client.host, 10, 600)
    limit("otp-phone:" + data.phone, 3, 600)
    pattern_code = None
    if config.sms_provider == "farazsms":
        pattern_code = load_otp_pattern_code()
        if not pattern_code:
            raise HTTPException(503, "ارسال پیامک ورود در حال حاضر در دسترس نیست")
    code = f"{secrets.randbelow(1000000):06d}"
    try:
        db.otps.update_one(
            {
                "phone": data.phone,
                "$or": [
                    {"sent_at": {"$lte": now() - timedelta(seconds=60)}},
                    {"sent_at": {"$exists": False}},
                ],
            },
            {
                "$set": {
                    "hash": otp_digest(data.phone, code),
                    "expires_at": now() + timedelta(minutes=2),
                    "attempts": 0,
                    "sent_at": now(),
                }
            },
            upsert=True,
        )
    except DuplicateKeyError:
        raise HTTPException(429, "برای ارسال مجدد یک دقیقه صبر کنید")
    if pattern_code:
        try:
            send_pattern(pattern_code, data.phone, {config.farazsms_otp_variable: code})
        except Exception:
            db.otps.delete_one(
                {"phone": data.phone, "hash": otp_digest(data.phone, code)}
            )
            raise HTTPException(502, "ارسال پیامک انجام نشد؛ دوباره تلاش کنید")
    result = {"message": "کد ورود ارسال شد", "retry_after": 60, "expires_in": 120}
    if config.app_env != "production" and config.sms_provider == "development":
        result["development_code"] = code
    return result


@router.post("/api/auth/verify")
def verify_otp(data: VerifyOTP, request: Request, response: Response):
    limit("verify:" + request.client.host, 20, 600)
    row = db.otps.find_one_and_update(
        {"phone": data.phone, "expires_at": {"$gt": now()}, "attempts": {"$lt": 5}},
        {"$inc": {"attempts": 1}},
        return_document=ReturnDocument.AFTER,
    )
    if not row or not secrets.compare_digest(
        row["hash"], otp_digest(data.phone, data.code)
    ):
        raise HTTPException(400, "کد ورود نادرست یا منقضی شده است")
    consumed = db.otps.delete_one({"_id": row["_id"], "hash": row["hash"]})
    if not consumed.deleted_count:
        raise HTTPException(400, "این کد قبلاً استفاده شده است")
    user = db.users.find_one({"phone": data.phone})
    if user and user["role"] == "admin":
        raise HTTPException(403, "مدیر باید از صفحه ورود مدیریت استفاده کند")
    if not user:
        user = {
            "id": str(uuid4()),
            "phone": data.phone,
            "verified_phone": data.phone,
            "name": "",
            "role": "customer",
            "created_at": now(),
            "addresses": [],
            ADMIN_ACTIVITY: new_admin_activity(),
        }
        try:
            db.users.insert_one(user)
        except DuplicateKeyError:
            user = db.users.find_one({"phone": data.phone})
    if not user or user["role"] != "customer" or user.get("disabled"):
        raise HTTPException(403, "حساب غیرفعال است")
    if user.get("verified_phone") != data.phone:
        user = db.users.find_one_and_update(
            {"id": user["id"], "phone": data.phone, "role": "customer", "disabled": {"$ne": True}},
            {"$set": {"verified_phone": data.phone}},
            return_document=ReturnDocument.AFTER,
        )
        if not user:
            raise HTTPException(403, "حساب غیرفعال است")
    return issue_tokens(user, response)


@router.post("/api/auth/register")
def register_customer(data: RegisterCustomer, request: Request, response: Response):
    limit("verify:" + request.client.host, 20, 600)
    row = db.otps.find_one_and_update(
        {"phone": data.phone, "expires_at": {"$gt": now()}, "attempts": {"$lt": 5}},
        {"$inc": {"attempts": 1}},
        return_document=ReturnDocument.AFTER,
    )
    if not row or not secrets.compare_digest(
        row["hash"], otp_digest(data.phone, data.code)
    ):
        raise HTTPException(400, "کد ورود نادرست یا منقضی شده است")
    if db.users.find_one({"phone": data.phone}):
        raise HTTPException(
            409,
            "برای این شماره قبلاً حساب ساخته شده است؛ از روش ورود همان حساب استفاده کنید",
        )
    consumed = db.otps.delete_one({"_id": row["_id"], "hash": row["hash"]})
    if not consumed.deleted_count:
        raise HTTPException(400, "این کد قبلاً استفاده شده است")
    user = {
        "id": str(uuid4()),
        "phone": data.phone,
        "verified_phone": data.phone,
        "name": data.name,
        "role": "customer",
        "created_at": now(),
        "addresses": [],
        ADMIN_ACTIVITY: new_admin_activity(),
    }
    try:
        db.users.insert_one(user)
    except DuplicateKeyError:
        raise HTTPException(
            409,
            "برای این شماره قبلاً حساب ساخته شده است؛ از روش ورود همان حساب استفاده کنید",
        )
    return issue_tokens(user, response)


@router.post("/api/auth/admin")
def admin_login(data: AdminLogin, request: Request, response: Response):
    return password_login(data, request, response, "admin")


def password_login(
    data: PasswordLogin, request: Request, response: Response, role: str
):
    retry_after = 3600 - int(time.time()) % 3600
    retry_minutes = max(1, (retry_after + 59) // 60)
    retry_minutes_text = _persian_digits(retry_minutes)
    attempts_remaining = limit(
        "password-ip:" + request.client.host,
        5,
        3600,
        f"سقف ۵ تلاش ورود از این IP در ساعت جاری تکمیل شده است؛ {retry_minutes_text} دقیقهٔ دیگر دوباره امتحان کنید.",
    )
    identifier = data.identifier
    if "@" in identifier:
        query = {"email": identifier}
    elif (
        identifier.startswith(("+98", "09"))
        or identifier[0].isdigit()
        or identifier[0] in "۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩"
    ):
        try:
            query = {"phone": Phone(phone=identifier).phone}
        except ValueError:
            query = {"phone": "__invalid__"}
    else:
        query = {"username": identifier}
    user = db.users.find_one({**query, "role": role})
    limit(
        "password-account:" + role + ":" + (user["id"] if user else identifier), 10, 900
    )
    valid = password_matches(user, data.password)
    if not valid or user.get("disabled"):
        detail = "نام کاربری، ایمیل یا رمز عبور نادرست است."
        if attempts_remaining:
            remaining_text = _persian_digits(attempts_remaining)
            detail += f" در این ساعت {remaining_text} تلاش دیگر از این IP باقی مانده است."
        else:
            detail += " این آخرین تلاش مجاز این IP در ساعت جاری بود."
        raise HTTPException(401, detail)
    return issue_tokens(user, response)


@router.post("/api/auth/login")
def customer_password_login(data: PasswordLogin, request: Request, response: Response):
    return password_login(data, request, response, "customer")


@router.post("/api/auth/logout")
def logout(request: Request, response: Response):
    revoke_tokens(request, response)
    return {"ok": True}


@router.post("/api/auth/refresh", responses={401: {"description": "Invalid refresh token"}})
def refresh(request: Request, response: Response):
    if not rotate_tokens(request, response):
        clear_token_cookies(response)
        response.status_code = 401
        return {"detail": AUTH_REQUIRED}
    return {"ok": True}
