from datetime import timedelta
import hashlib
import hmac
import secrets
import time
from fastapi import Depends, HTTPException, Request, Response
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from pymongo import ReturnDocument
from .database import db, now
from .config import get_settings

config = get_settings()
COOKIE = 'zarrin_session'
PASSWORD_HASHER = PasswordHasher()
DUMMY_PASSWORD_HASH = PASSWORD_HASHER.hash(secrets.token_urlsafe(32))


def password_matches(user, password):
    try:
        valid = PASSWORD_HASHER.verify((user or {}).get('password_hash') or DUMMY_PASSWORD_HASH, password)
    except (InvalidHashError, VerificationError):
        valid = False
    return bool(user and user.get('password_hash') and valid)


def public_user(user):
    phone = user.get('phone')
    return {
        **{k: v for k, v in user.items() if k not in ['_id', 'password_hash', 'auth_version', 'verified_phone']},
        'has_password': bool(user.get('password_hash')),
        'phone_verified': user['role'] == 'customer' and bool(phone) and user.get('verified_phone') == phone,
    }


def digest(value): return hashlib.sha256(value.encode()).hexdigest()


def otp_digest(phone, code):
    return hmac.new(config.otp_secret.encode(), (phone + ':' + code).encode(), hashlib.sha256).hexdigest()


def limit(key, maximum, seconds=60, message=None):
    bucket = int(time.time()) // seconds
    row = db.limits.find_one_and_update({'_id':digest(key + ':' + str(bucket))},
        {'$inc':{'count':1},'$setOnInsert':{'expires_at':now()+timedelta(seconds=seconds*2)}},upsert=True,return_document=ReturnDocument.AFTER)
    if row['count'] > maximum:
        retry_after = seconds - int(time.time()) % seconds
        raise HTTPException(
            429,
            message or 'تعداد درخواست زیاد است؛ کمی بعد دوباره تلاش کنید',
            headers={'Retry-After': str(retry_after)},
        )
    return max(0, maximum - row['count'])


def session_user(request: Request):
    token = request.cookies.get(COOKIE)
    if not token: return None
    session = db.sessions.find_one({'token_hash':digest(token),'expires_at':{'$gt':now()}})
    if not session: return None
    user = db.users.find_one({'id':session['user_id']})
    if not user or user.get('disabled') or session.get('auth_version', 0) != user.get('auth_version', 0): return None
    return public_user(user)


def current_user(request: Request):
    user = session_user(request)
    if not user: raise HTTPException(401,'ابتدا وارد حساب کاربری شوید')
    return user


def admin_user(user=Depends(current_user)):
    if user['role'] != 'admin': raise HTTPException(403,'دسترسی مدیر لازم است')
    return user


def create_session(user, response: Response):
    token = secrets.token_urlsafe(48)
    db.sessions.insert_one({'token_hash':digest(token),'user_id':user['id'],'auth_version':user.get('auth_version',0),'created_at':now(),'expires_at':now()+timedelta(days=30)})
    response.set_cookie(COOKIE,token,max_age=30*86400,httponly=True,secure=config.app_env=='production',samesite='lax',path='/')
    return public_user(user)
