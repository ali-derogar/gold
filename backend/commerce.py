from collections import defaultdict
from datetime import datetime, timedelta, timezone
import secrets
from uuid import uuid4
from fastapi import HTTPException
from pydantic import ValidationError
from pymongo.errors import DuplicateKeyError
from .database import ADMIN_ACTIVITY, db, client, new_admin_activity, now, public, public_product_filter
from .order_sms import enqueue_order_sms
from .schemas import Address, CheckoutInput, MAX_VARIANT_STOCK, OrderUpdate, ProfileInput, QuoteInput


def quote(data: QuoteInput, session=None, *, include_availability=False):
    grouped = defaultdict(int)
    for line in data.items:
        grouped[(line.product_id, line.variant_id)] += line.quantity
    products = {
        product["id"]: product
        for product in db.products.find(
            {**public_product_filter(), "id": {"$in": list({pid for pid, _ in grouped})}},
            session=session,
        )
    }
    lines = []
    for (pid, variant_id), quantity in grouped.items():
        if quantity > MAX_VARIANT_STOCK:
            raise HTTPException(422, 'تعداد درخواستی بیش از حد مجاز است')
        product = products.get(pid)
        variant = next((item for item in (product or {}).get("variants", []) if item.get("id") == variant_id), None)
        if not product or not variant:
            raise HTTPException(409, 'یکی از گزینه‌های سبد دیگر در دسترس نیست. محصول را دوباره انتخاب کنید.')
        if variant.get("stock", 0) < quantity:
            raise HTTPException(409, {
                "message": f'از گزینهٔ «{product["name"]}» فقط {variant.get("stock", 0)} قطعه موجود است',
                "code": "variant_stock",
                "product_id": pid,
                "variant_id": variant_id,
                "available_quantity": variant.get("stock", 0),
            })
        line = {
            "product_id": pid,
            "variant_id": variant_id,
            "name": product["name"],
            "slug": product["slug"],
            "image": next(iter(product.get("images", [])), ""),
            "size": variant.get("size", ""),
            "weight_mg": variant["weight_mg"],
            "karat": variant["karat"],
            "quantity": quantity,
            "price": variant["price"],
            "compare_price": variant.get("compare_price", 0),
            "line_total": variant["price"] * quantity,
        }
        if include_availability:
            line["available_quantity"] = min(variant.get("stock", 0), MAX_VARIANT_STOCK)
        lines.append(line)
    subtotal = sum(l['line_total'] for l in lines)
    store = db.settings.find_one({'id':'store'},session=session)
    shipping = 0 if subtotal >= store['free_shipping_threshold'] and store['free_shipping_threshold'] else store['shipping_fee']
    discount = 0
    coupon = None
    if data.coupon:
        coupon = db.coupons.find_one({'code':data.coupon.strip().upper(),'active':True},session=session)
        if not coupon: raise HTTPException(422,'کد تخفیف معتبر نیست')
        expiry = coupon.get('expires_at')
        if expiry:
            try:
                expires_at = expiry if isinstance(expiry, datetime) else datetime.fromisoformat(expiry)
            except (TypeError, ValueError):
                raise HTTPException(422, 'تاریخ انقضای کد تخفیف معتبر نیست') from None
            if expires_at.tzinfo is None:
                expires_at = expires_at.replace(tzinfo=timezone.utc)
            if expires_at <= now():
                raise HTTPException(422, 'کد تخفیف منقضی شده است')
        if subtotal < coupon['min_total']: raise HTTPException(422,'حداقل مبلغ کد تخفیف رعایت نشده است')
        if coupon.get('used',0) >= coupon['usage_limit']: raise HTTPException(422,'ظرفیت کد تخفیف تمام شده است')
        discount = min(subtotal * coupon['percent'] // 100, coupon['max_discount'])
    return {'items':lines,'subtotal':subtotal,'shipping':shipping,'discount':discount,'total':subtotal+shipping-discount,'coupon':coupon['code'] if coupon else ''}


def require_checkout_profile(user):
    if user['role'] != 'customer' or not user.get('phone_verified'):
        raise HTTPException(403, 'برای پرداخت، شماره موبایل حساب مشتری را با کد پیامکی تأیید کنید')
    try:
        ProfileInput(name=user.get('name'))
    except ValidationError:
        raise HTTPException(422, 'قبل از پرداخت نام و نام خانوادگی حساب را تکمیل کنید') from None


def require_payable_order(order, user):
    require_checkout_profile(user)
    if order.get('phone') != user['phone']:
        raise HTTPException(409, 'شماره حساب با این سفارش مطابقت ندارد؛ سفارش را دوباره ثبت کنید')
    try:
        Address.model_validate(order.get('address'))
    except ValidationError:
        raise HTTPException(422, 'اطلاعات ارسال این سفارش کامل نیست؛ سفارش را با آدرس کامل دوباره ثبت کنید') from None


def checkout(data: CheckoutInput, user):
    require_checkout_profile(user)
    previous = db.orders.find_one({'user_id':user['id'],'idempotency_key':data.idempotency_key})
    if previous: return public(previous)
    def commit(session):
        previous = db.orders.find_one({'user_id':user['id'],'idempotency_key':data.idempotency_key},session=session)
        if previous: return public(previous)
        pricing = quote(data,session)
        if data.expected_total is not None and pricing["total"] != data.expected_total:
            raise HTTPException(409, 'مبلغ سفارش تغییر کرده است. مبلغ به‌روز را بررسی کنید و دوباره سفارش را ثبت کنید.')
        for line in pricing['items']:
            result = db.products.update_one(
                {"id": line["product_id"], "active": True,
                 "variants": {"$elemMatch": {"id": line["variant_id"], "stock": {"$gte": line["quantity"]}}}},
                {"$inc": {"variants.$.stock": -line["quantity"], "revision": 1}},
                session=session,
            )
            if not result.modified_count: raise HTTPException(409,'موجودی تغییر کرده؛ سبد را به‌روز کنید')
        if pricing['coupon']:
            result = db.coupons.update_one({'code':pricing['coupon'],'$expr':{'$lt':['$used','$usage_limit']}},{'$inc':{'used':1}},session=session)
            if not result.modified_count: raise HTTPException(409,'ظرفیت کد تخفیف تمام شده است')
        order = {'id':str(uuid4()),'number':'ZR'+now().strftime('%y%m%d')+secrets.token_hex(3).upper(),'user_id':user['id'],
          'phone':user['phone'],'address':data.address.model_dump(),'note':data.note,'idempotency_key':data.idempotency_key,
          **pricing,'status':'pending','created_at':now(),'expires_at':now()+timedelta(minutes=30),'tracking_code':'','payment':None,
          ADMIN_ACTIVITY: new_admin_activity()}
        db.orders.insert_one(order,session=session)
        if data.save_address:
            account = db.users.find_one({'id':user['id']}, session=session)
            addresses = account.get('addresses', [])
            value = data.address.model_dump()
            if not any(all(a.get(k) == v for k,v in value.items()) for a in addresses) and len(addresses) < 10:
                address = {'id':str(uuid4()), **value}
                changes = {'$push':{'addresses':address}}
                if not addresses: changes['$set'] = {'default_address_id':address['id']}
                db.users.update_one({'id':user['id']}, changes, session=session)
        return public(order)
    try:
        with client.start_session() as session: return session.with_transaction(commit)
    except DuplicateKeyError:
        previous = db.orders.find_one({'user_id':user['id'],'idempotency_key':data.idempotency_key})
        if previous:
            return public(previous)
        raise HTTPException(503, 'ثبت سفارش انجام نشد. دوباره تلاش کنید.') from None


def cancel_order(order_id, user_id=None, expired=False):
    def commit(session):
        query={'id':order_id,'status':{'$in':['pending','starting']},'$or':[{'payment.provider':{'$ne':'zarinpal'}},{'payment.retryable':True}]}
        if user_id:
            query['user_id']=user_id
            query['status']='pending'
        if expired: query['expires_at']={'$lte':now()}
        order=db.orders.find_one(query,session=session)
        if not order: return False
        for line in order['items']:
            if line.get("pack_id"):
                identity = {"pack.id": line["pack_id"]}
                stock_field = "pack.stock"
            elif line.get("variant_id"):
                identity = {"variants.id": line["variant_id"]}
                stock_field = "variants.$.stock"
            else:
                identity = {}
                stock_field = "stock"
            db.products.update_one(
                {"id": line["product_id"], **identity},
                {"$inc": {stock_field: line["quantity"], "revision": 1}},
                session=session,
            )
        if order['coupon']: db.coupons.update_one({'code':order['coupon']},{'$inc':{'used':-1}},session=session)
        db.orders.update_one({'id':order_id},{'$set':{'status':'expired' if expired else 'cancelled','updated_at':now()}},session=session)
        return True
    with client.start_session() as session: return session.with_transaction(commit)


def expire_orders():
    # A bank payment must be checked by the reconciler before releasing stock.
    for order in db.orders.find({'status':{'$in':['pending','starting']},'expires_at':{'$lte':now()},'$or':[{'payment.provider':{'$ne':'zarinpal'}},{'payment.retryable':True}]},{'id':1}):
        cancel_order(order['id'],expired=True)


def settle_payment(order_id, authority, ref_id, *, verification_started=None, gateway_code=None):
    def commit(session):
        order=db.orders.find_one({'id':order_id},session=session)
        if not order: raise HTTPException(404,'سفارش پیدا نشد')
        if order['status'] in ['paid','processing','shipped','delivered']: return public(order)
        if order['status'] not in ['pending','verifying'] or not order.get('payment') or order['payment']['authority']!=authority:
            raise HTTPException(409,'این پرداخت با سفارش تطابق ندارد')
        if verification_started is not None and (
            order['status'] != 'verifying' or order.get('verification_started') != verification_started
        ):
            raise HTTPException(409, 'بررسی پرداخت از درخواست دیگری در حال انجام است')
        changes = {'status': 'paid', 'paid_at': now(), 'payment.ref_id': str(ref_id), 'updated_at': now()}
        if gateway_code is not None:
            changes['payment.check'] = {'state': 'confirmed', 'code': gateway_code}
        db.orders.update_one({'id': order_id}, {'$set': changes}, session=session)
        enqueue_order_sms(order, 'paid', session)
        return public(db.orders.find_one({'id':order_id},session=session))
    with client.start_session() as session: return session.with_transaction(commit)


def advance_order(order_id, data: OrderUpdate, *, admin_id=None):
    previous_status = {'processing': 'paid', 'shipped': 'processing', 'delivered': 'shipped'}

    def commit(session):
        order = db.orders.find_one({'id': order_id}, session=session)
        if not order:
            raise HTTPException(404)
        if previous_status.get(data.status) != order['status']:
            raise HTTPException(409, 'تغییر وضعیت مجاز نیست')
        changes = {'status': data.status, 'updated_at': now()}
        if data.status == 'shipped':
            if not data.tracking_code:
                raise HTTPException(422, 'کد مرسوله را وارد کنید')
            changes['tracking_code'] = data.tracking_code
        db.orders.update_one({'id': order_id}, {'$set': changes}, session=session)
        updated = {**order, **changes}
        enqueue_order_sms(updated, data.status, session)
        return public(updated, admin_id=admin_id)

    with client.start_session() as session:
        return session.with_transaction(commit)
