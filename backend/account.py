"""Customer account, addresses, credentials, and wishlist."""

import secrets
from uuid import uuid4
from argon2 import PasswordHasher
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from .catalog import storefront_product
from .database import client, db, now, public, public_product_filter
from .schemas import CredentialsInput, PasswordResetInput, ProfileInput, Address
from .security import current_user, create_session, limit, otp_digest, password_matches

router = APIRouter()


@router.get("/api/me")
def me(user=Depends(current_user)):
    return user


@router.patch("/api/me")
def profile(data: ProfileInput, user=Depends(current_user)):
    db.users.update_one({"id": user["id"]}, {"$set": data.model_dump()})
    return {**user, **data.model_dump()}


@router.put("/api/me/credentials")
def save_credentials(
    data: CredentialsInput,
    request: Request,
    response: Response,
    user=Depends(current_user),
):
    limit("credentials:" + user["id"], 5, 300)
    stored = db.users.find_one({"id": user["id"]})
    if not stored or stored.get("disabled"):
        raise HTTPException(401, "ابتدا وارد حساب کاربری شوید")
    if stored.get("password_hash"):
        if not password_matches(stored, data.current_password):
            raise HTTPException(403, "رمز عبور فعلی نادرست است")
    elif not data.new_password:
        raise HTTPException(422, "برای فعال‌سازی ورود با رمز، رمز عبور جدید وارد کنید")
    changes = {
        key: value
        for key, value in {"username": data.username, "email": data.email}.items()
        if value
    }
    remove = {
        key: ""
        for key, value in {"username": data.username, "email": data.email}.items()
        if not value
    }
    if data.new_password:
        changes["password_hash"] = PasswordHasher().hash(data.new_password)
    previous = (
        {"password_hash": stored["password_hash"]}
        if stored.get("password_hash")
        else {"password_hash": {"$exists": False}}
    )
    previous.update(
        {
            "username": stored.get("username"),
            "email": stored.get("email"),
            "auth_version": stored.get("auth_version"),
        }
    )
    update = {"$set": changes, "$inc": {"auth_version": 1}}
    if remove:
        update["$unset"] = remove
    try:
        result = db.users.update_one(
            {
                "id": user["id"],
                "role": user["role"],
                "disabled": {"$ne": True},
                **previous,
            },
            update,
        )
    except DuplicateKeyError:
        raise HTTPException(409, "این نام کاربری یا ایمیل قبلاً ثبت شده است")
    if not result.matched_count:
        raise HTTPException(409, "اطلاعات ورود تغییر کرده است؛ صفحه را تازه کنید")
    updated = db.users.find_one({"id": user["id"]})
    db.sessions.delete_many({"user_id": user["id"]})
    return create_session(updated, response)


@router.put("/api/me/password/reset")
def reset_customer_password(
    data: PasswordResetInput,
    request: Request,
    response: Response,
    user=Depends(current_user),
):
    if user["role"] != "customer":
        raise HTTPException(403, "بازیابی پیامکی رمز فقط برای حساب مشتری در دسترس است")
    limit("password-reset-ip:" + request.client.host, 5, 600)
    limit("password-reset-user:" + user["id"], 3, 600)
    stored = db.users.find_one(
        {"id": user["id"], "role": "customer", "disabled": {"$ne": True}}
    )
    if not stored:
        raise HTTPException(401, "ابتدا وارد حساب کاربری شوید")
    row = db.otps.find_one_and_update(
        {
            "phone": stored["phone"],
            "expires_at": {"$gt": now()},
            "attempts": {"$lt": 5},
        },
        {"$inc": {"attempts": 1}},
        return_document=ReturnDocument.AFTER,
    )
    if not row or not secrets.compare_digest(
        row["hash"], otp_digest(stored["phone"], data.code)
    ):
        raise HTTPException(400, "کد ورود نادرست یا منقضی شده است")
    new_password_hash = PasswordHasher().hash(data.new_password)

    def commit(session):
        consumed = db.otps.delete_one(
            {"_id": row["_id"], "hash": row["hash"], "sent_at": row.get("sent_at")},
            session=session,
        )
        if not consumed.deleted_count:
            raise HTTPException(400, "این کد قبلاً استفاده شده است")
        updated = db.users.find_one_and_update(
            {
                "id": user["id"],
                "role": "customer",
                "phone": stored["phone"],
                "disabled": {"$ne": True},
                "password_hash": stored.get("password_hash"),
                "auth_version": stored.get("auth_version"),
            },
            {"$set": {"password_hash": new_password_hash}, "$inc": {"auth_version": 1}},
            return_document=ReturnDocument.AFTER,
            session=session,
        )
        if not updated:
            raise HTTPException(409, "اطلاعات حساب تغییر کرده است؛ دوباره تلاش کنید")
        return updated

    with client.start_session() as session:
        updated = session.with_transaction(commit)
    db.sessions.delete_many({"user_id": user["id"]})
    return create_session(updated, response)


@router.post("/api/me/addresses")
def save_address(data: Address, user=Depends(current_user)):
    address = {"id": str(uuid4()), **data.model_dump()}
    has_default = {
        "$in": [{"$ifNull": ["$default_address_id", None]}, {"$ifNull": ["$addresses.id", []]}]
    }
    result = db.users.update_one(
        {"id": user["id"], "addresses.9": {"$exists": False}},
        [{"$set": {
            "addresses": {"$concatArrays": [{"$ifNull": ["$addresses", []]}, {"$literal": [address]}]},
            "default_address_id": {"$cond": [has_default, "$default_address_id", address["id"]]},
        }}],
    )
    if not result.modified_count:
        raise HTTPException(422, "حداکثر ۱۰ آدرس می‌توانید ذخیره کنید")
    return address


@router.put("/api/me/addresses/{address_id}")
def edit_address(address_id: str, data: Address, user=Depends(current_user)):
    address = {"id": address_id, **data.model_dump()}
    result = db.users.update_one(
        {"id": user["id"], "addresses.id": address_id},
        {"$set": {"addresses.$": address}},
    )
    if not result.matched_count:
        raise HTTPException(404, "آدرس پیدا نشد")
    return address


@router.put("/api/me/addresses/{address_id}/default")
def default_address(address_id: str, user=Depends(current_user)):
    result = db.users.update_one(
        {"id": user["id"], "addresses.id": address_id},
        {"$set": {"default_address_id": address_id}},
    )
    if not result.matched_count:
        raise HTTPException(404, "آدرس پیدا نشد")
    return {"ok": True}


@router.delete("/api/me/addresses/{address_id}")
def delete_address(address_id: str, user=Depends(current_user)):
    removed_id = {"$literal": address_id}
    result = db.users.update_one(
        {"id": user["id"], "addresses.id": address_id},
        [{"$set": {
            "addresses": {"$filter": {"input": "$addresses", "cond": {"$ne": ["$$this.id", removed_id]}}},
            "default_address_id": {"$cond": [
                {"$eq": ["$default_address_id", removed_id]}, "$$REMOVE", "$default_address_id",
            ]},
        }}],
    )
    if not result.modified_count:
        raise HTTPException(404, "آدرس پیدا نشد")
    return {"ok": True}


@router.get("/api/me/wishlist")
def wishlist(user=Depends(current_user)):
    row = db.wishlists.find_one({"user_id": user["id"]})
    return [
        storefront_product(p)
        for p in db.products.find(
            {**public_product_filter(), "id": {"$in": row.get("items", []) if row else []}}
        )
    ]


@router.put("/api/me/wishlist/{product_id}")
def wishlist_add(product_id: str, user=Depends(current_user)):
    if not db.products.find_one({**public_product_filter(), "id": product_id}):
        raise HTTPException(404, "محصول یافت نشد")
    db.wishlists.update_one(
        {"user_id": user["id"]}, {"$addToSet": {"items": product_id}}, upsert=True
    )
    return {"ok": True}


@router.delete("/api/me/wishlist/{product_id}")
def wishlist_remove(product_id: str, user=Depends(current_user)):
    db.wishlists.update_one({"user_id": user["id"]}, {"$pull": {"items": product_id}})
    return {"ok": True}
