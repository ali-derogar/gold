from datetime import timedelta
import hashlib
import hmac
import secrets
import time
from uuid import uuid4
import jwt
from fastapi import Depends, HTTPException, Request, Response
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from pymongo import ReturnDocument
from .database import db, now, public
from .config import get_settings

config = get_settings()
SECURE_COOKIES = config.app_env == 'production'
_COOKIE_PREFIX = '__Host-' if SECURE_COOKIES else ''
ACCESS_COOKIE = _COOKIE_PREFIX + 'zarrin_access'
REFRESH_COOKIE = _COOKIE_PREFIX + 'zarrin_refresh'
REFRESH_HEADER = 'X-Zarrin-Refresh'
CSRF_HEADER = 'X-Zarrin-Request'
AUTH_REQUIRED = 'ابتدا وارد حساب کاربری شوید'
_ACCESS = 'at+jwt'
_REFRESH = 'zarrin-refresh+jwt'
_AUDIENCES = {_ACCESS: 'zarrin-api', _REFRESH: 'zarrin-auth-refresh'}
_CLAIMS = ['iss', 'aud', 'sub', 'sid', 'role', 'ver', 'iat', 'exp', 'jti']
_ALGORITHM = 'HS256'
_JWT_KEY = (
    bytes.fromhex(config.jwt_secret.get_secret_value())
    if config.jwt_secret is not None
    else hmac.digest(config.otp_secret.encode(), b'zarrin:development:jwt', 'sha256')
)
_ACCESS_SECONDS = 10 * 60
_REFRESH_LIFETIME = {'customer': timedelta(days=30), 'admin': timedelta(hours=12)}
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
        **{k: v for k, v in public(user).items() if k not in ('password_hash', 'auth_version', 'verified_phone')},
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


def _decode(token, token_type):
    decoded = jwt.decode_complete(
        token,
        _JWT_KEY,
        algorithms=[_ALGORITHM],
        issuer=config.app_origin,
        audience=_AUDIENCES[token_type],
        options={'require': _CLAIMS, 'strict_aud': True},
    )
    claims = decoded['payload']
    if (
        decoded['header'].get('typ') != token_type
        or type(claims['ver']) is not int
        or not isinstance(claims['sid'], str)
        or claims['role'] not in ('admin', 'customer')
    ):
        raise jwt.InvalidTokenError('Invalid token claims')
    return claims


def _active_user(claims):
    user = db.users.find_one({
        'id': claims['sub'], 'role': claims['role'], 'disabled': {'$ne': True},
    })
    if user and not user.get('disabled') and user.get('auth_version', 0) == claims['ver']:
        return user
    return None


def _auth_required(can_refresh=False):
    headers = {REFRESH_HEADER: '1'} if can_refresh else None
    return HTTPException(401, AUTH_REQUIRED, headers=headers)


def current_user(request: Request):
    token = request.cookies.get(ACCESS_COOKIE)
    can_refresh = REFRESH_COOKIE in request.cookies
    if not token:
        raise _auth_required(can_refresh)
    try:
        claims = _decode(token, _ACCESS)
    except jwt.ExpiredSignatureError:
        raise _auth_required(can_refresh) from None
    except (jwt.InvalidTokenError, ValueError, TypeError, OverflowError):
        raise _auth_required() from None
    user = _active_user(claims)
    # Access is valid only while its server-side session remains active.
    if not user or not db.refresh_tokens.find_one({
        '_id': claims['sid'], 'revoked': False, 'expires_at': {'$gt': now()},
    }, {'_id': 1}):
        raise _auth_required()
    return public_user(user)


def admin_user(user=Depends(current_user)):
    if user['role'] != 'admin': raise HTTPException(403,'دسترسی مدیر لازم است')
    return user


def _encode(claims, token_type):
    return jwt.encode(
        {**claims, 'iss': config.app_origin, 'aud': _AUDIENCES[token_type]},
        _JWT_KEY,
        algorithm=_ALGORITHM,
        headers={'typ': token_type},
    )


def _token_cookies(user, family_id, issued_at, expires_at):
    claims = {
        'sub': user['id'],
        'sid': family_id,
        'role': user['role'],
        'ver': user.get('auth_version', 0),
        'iat': int(issued_at.timestamp()),
        'exp': int(expires_at.timestamp()),
        'jti': uuid4().hex,
    }
    access_expiry = min(claims['iat'] + _ACCESS_SECONDS, claims['exp'])
    access_claims = {**claims, 'exp': access_expiry, 'jti': uuid4().hex}
    cookies = (
        (ACCESS_COOKIE, _encode(access_claims, _ACCESS), access_expiry - claims['iat']),
        (REFRESH_COOKIE, _encode(claims, _REFRESH), claims['exp'] - claims['iat']),
    )
    return cookies, digest(claims['jti'])


def _set_token_cookies(response, cookies):
    for name, token, lifetime in cookies:
        response.set_cookie(
            name, token, max_age=lifetime, httponly=True, secure=SECURE_COOKIES,
            samesite='lax', path='/',
        )


def issue_tokens(user, response: Response):
    issued_at = now().replace(microsecond=0)
    expires_at = issued_at + _REFRESH_LIFETIME[user['role']]
    family_id = uuid4().hex
    cookies, token_hash = _token_cookies(user, family_id, issued_at, expires_at)
    db.refresh_tokens.insert_one({
        '_id': family_id, 'token_hash': token_hash, 'expires_at': expires_at, 'revoked': False,
    })
    _set_token_cookies(response, cookies)
    return public_user(user)


def _cookie_claims(request, name, token_type):
    token = request.cookies.get(name)
    if token:
        try:
            return _decode(token, token_type)
        except (jwt.InvalidTokenError, ValueError, TypeError, OverflowError):
            pass
    return None


def rotate_tokens(request: Request, response: Response):
    claims = _cookie_claims(request, REFRESH_COOKIE, _REFRESH)
    user = _active_user(claims) if claims else None
    if not user:
        return False
    issued_at = now()
    active = {'_id': claims['sid'], 'revoked': False, 'expires_at': {'$gt': issued_at}}
    family = db.refresh_tokens.find_one(active, {'expires_at': 1})
    if not family:
        return False
    cookies, new_hash = _token_cookies(user, claims['sid'], issued_at, family['expires_at'])
    old_hash = digest(claims['jti'])
    rotated = db.refresh_tokens.update_one(
        {**active, 'token_hash': old_hash}, {'$set': {'token_hash': new_hash}},
    )
    if not rotated.modified_count:
        # A signed refresh JWT with a replaced ID was already consumed.
        db.refresh_tokens.update_one(active, {'$set': {'revoked': True}})
        return False
    _set_token_cookies(response, cookies)
    return True


def clear_token_cookies(response: Response):
    for name in (ACCESS_COOKIE, REFRESH_COOKIE):
        response.delete_cookie(name, path='/', httponly=True, secure=SECURE_COOKIES, samesite='lax')


def revoke_tokens(request: Request, response: Response):
    families = {
        claims['sid']
        for name, token_type in ((ACCESS_COOKIE, _ACCESS), (REFRESH_COOKIE, _REFRESH))
        if (claims := _cookie_claims(request, name, token_type))
    }
    if families:
        db.refresh_tokens.update_many({'_id': {'$in': list(families)}}, {'$set': {'revoked': True}})
    clear_token_cookies(response)
    response.delete_cookie('zarrin_session', path='/', httponly=True, secure=SECURE_COOKIES)
