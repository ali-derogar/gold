"""Integration tests against a real, isolated MongoDB replica set and MinIO bucket.

The uniquely named test database and bucket are deleted after the session.
No production/development catalogue or objects are modified.
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
import io
import json
import os
from pathlib import Path
from uuid import uuid4

os.environ['APP_ENV']='test'
os.environ['MONGO_DB']='zarrin_test_'+uuid4().hex
os.environ['MINIO_BUCKET']='zarrin-test-'+uuid4().hex
os.environ['SMS_PROVIDER']='development'
os.environ['PAYMENT_PROVIDER']='development'
os.environ['SEED_DEMO']='true'
os.environ['ADMIN_PHONE']='09120000000'
os.environ['ADMIN_PASSWORD']='isolated-test-admin-password-123'

from fastapi.testclient import TestClient
from PIL import Image
import pytest
from backend.main import app, config, storage
from backend.database import db, client as mongo, now
from backend.commerce import checkout, expire_orders
from backend.schemas import CheckoutInput


def test_api_route_contract_and_static_route_order():
    """Keep the pre-refactor HTTP contract and static routes ahead of catchalls."""
    expected = json.loads(Path(__file__).with_name('api_contract.json').read_text())
    paths = app.openapi()['paths']
    actual = {
        f'{method.upper()} {path}': {
            'status': next(iter(operation.get('responses', {})), None),
            'operationId': operation.get('operationId'),
            'parameters': [
                [parameter['name'], parameter['in'], parameter.get('required')]
                for parameter in operation.get('parameters', [])
            ],
        }
        for path, methods in paths.items()
        for method, operation in methods.items()
        if method in {'get', 'post', 'put', 'patch', 'delete'}
    }
    assert actual == expected
    route_order = list(paths)
    assert route_order.index('/api/admin/categories/tree') < route_order.index('/api/admin/categories/{cid}')
    assert route_order.index('/api/admin/about/sections/reorder') < route_order.index('/api/admin/about/sections/{section_id}')


ADDRESS={'name':'مشتری آزمایشی','phone':'09121112222','province':'تهران','city':'تهران','address':'خیابان آزمایشی، کوچه اول، پلاک ۱۰','postal_code':'1234567890'}
PRODUCT = {
    'id': 'test-product', 'name': 'انگشتر آزمایشی', 'slug': 'test-product',
    'sku': 'TEST-1', 'category_id': 'test-category', 'price': 100000, 'compare_price': 120000,
    'images': ['/media/zarrin-ring.webp'], 'description': 'test', 'weight_mg': 2345,
    'karat': 18, 'size': '۵۴', 'stock': 3, 'catalog_kind': 'jewelry',
    'active': True, 'featured': False, 'revision': 0, 'created_at': now().isoformat(),
}


@pytest.fixture(scope='session')
def web():
    with TestClient(app) as web:
        yield web
        # Cleanup is restricted to generated test resources.
        assert config.mongo_db.startswith('zarrin_test_')
        assert config.minio_bucket.startswith('zarrin-test-')
        mongo.drop_database(config.mongo_db)
        if storage.bucket_exists(config.minio_bucket):
            for obj in storage.list_objects(config.minio_bucket,recursive=True):storage.remove_object(config.minio_bucket,obj.object_name)
            storage.remove_bucket(config.minio_bucket)


@pytest.fixture(autouse=True)
def reset(web):
    web.cookies.clear()
    for collection in ['products','orders','order_sms','coupons','limits','otps','sessions','wishlists','shipment_reports','tickets','reviews','music_tracks']:
        db[collection].delete_many({})
    db.settings.delete_one({'id': 'order-sms'})
    db.users.delete_many({'role':'customer'})
    db.products.insert_one(dict(PRODUCT))
    db.categories.update_one({'id':'test-category'},{'$set':{'name':'تست','image':'','is_active':True,'catalog_kind':'jewelry'}},upsert=True)
    db.settings.update_one({'id':'store'},{'$set':{'shipping_fee':85000,'free_shipping_threshold':10000000}})
    db.coupons.insert_one({'id':'test-coupon','code':'TEST10','percent':10,'min_total':0,'max_discount':50000,'usage_limit':2,'used':0,'active':True,'expires_at':None})


def login(web, phone='09121112222'):
    response=web.post('/api/auth/otp',json={'phone':phone})
    assert response.status_code==200,response.text
    code=response.json()['development_code']
    response=web.post('/api/auth/verify',json={'phone':phone,'code':code})
    assert response.status_code==200,response.text
    return response.json()


def checkout_customer(web):
    login(web)
    response = web.patch('/api/me', json={'name': 'مشتری آزمایشی'})
    assert response.status_code == 200, response.text
    return response.json()


def admin(web):
    response=web.post('/api/auth/admin',json={'phone':config.admin_phone,'password':config.admin_password})
    assert response.status_code==200,response.text
    return response.json()


def set_sms_patterns(manager, **codes):
    path = '/api/admin/order-sms'
    settings = manager.get(path).json()
    patterns = settings['patterns']
    for name, code in codes.items():
        patterns[name]['code'] = code
    response = manager.put(path, json={
        'admin_phones': settings['admin_phones'], 'events': settings['events'], 'patterns': patterns,
    })
    assert response.status_code == 200, response.text
    return response.json()


def payload(quantity=1, coupon='', *, price=100000, shipping=85000):
    subtotal = quantity * price
    discount = min(subtotal // 10, 50000) if coupon == 'TEST10' else 0
    return {
        'items': [{'product_id': PRODUCT['id'], 'quantity': quantity}],
        'coupon': coupon, 'address': ADDRESS, 'note': 'test',
        'idempotency_key': str(uuid4()), 'expected_total': shipping + subtotal - discount,
    }


def test_checkout_and_payment_require_verified_account_and_complete_details(web):
    user = login(web)
    assert user['phone_verified'] is True
    assert 'verified_phone' not in user
    request = payload()
    request['address'] = {**ADDRESS, 'phone': '09351112222'}
    assert web.post('/api/orders', json=request).status_code == 422
    assert web.patch('/api/me', json={'name': '   '}).status_code == 422
    assert web.patch('/api/me', json={'name': '  مشتری آزمایشی  '}).json()['name'] == 'مشتری آزمایشی'

    db.users.update_one({'id': user['id']}, {'$unset': {'verified_phone': ''}})
    assert web.get('/api/me').json()['phone_verified'] is False
    assert web.post('/api/orders', json=request).status_code == 403
    assert db.orders.count_documents({}) == 0
    assert db.products.find_one({'id': 'test-product'})['stock'] == 3

    assert login(web)['phone_verified'] is True
    response = web.post('/api/orders', json=request)
    assert response.status_code == 201, response.text
    order = response.json()
    assert order['phone'] == user['phone'] and order['address']['phone'] != user['phone']
    pay_url = f"/api/orders/{order['id']}/pay"

    db.users.update_one({'id': user['id']}, {'$set': {'name': ''}})
    assert web.post(pay_url).status_code == 422
    db.users.update_one({'id': user['id']}, {'$set': {'name': 'مشتری آزمایشی', 'verified_phone': ''}})
    assert web.post(pay_url).status_code == 403
    db.users.update_one({'id': user['id']}, {'$set': {'verified_phone': user['phone']}})
    db.orders.update_one({'id': order['id']}, {'$set': {'address.postal_code': ''}})
    assert web.post(pay_url).status_code == 422
    db.orders.update_one({'id': order['id']}, {'$set': {'address': request['address']}})
    assert web.post(pay_url).status_code == 200
    db.users.update_one({'id': user['id']}, {'$set': {'verified_phone': ''}})
    assert web.post(pay_url).status_code == 403
    assert web.post(f"/api/payments/development/{order['id']}").status_code == 403


def test_verified_phone_migration_backfills_existing_customers_once(web):
    from backend.database import migrate_verified_customer_phones

    db.settings.delete_one({'id': 'customer-phone-verification-v1'})
    db.users.insert_one({'id': 'legacy-customer', 'role': 'customer', 'phone': '09125550100'})
    migrate_verified_customer_phones()
    assert db.users.find_one({'id': 'legacy-customer'})['verified_phone'] == '09125550100'
    assert 'verified_phone' not in db.users.find_one({'id': 'admin'})
    db.users.insert_one({'id': 'later-customer', 'role': 'customer', 'phone': '09125550101'})
    migrate_verified_customer_phones()
    assert 'verified_phone' not in db.users.find_one({'id': 'later-customer'})


def test_order_sms_settings_are_admin_only_and_persist_independent_switches(web, monkeypatch):
    path = '/api/admin/order-sms'
    assert web.get(path).status_code == 401
    login(web)
    assert web.get(path).status_code == 403
    assert web.put(path, json={}).status_code == 403
    admin(web)

    monkeypatch.setattr(config, 'farazsms_otp_variable', 'verification_code')
    initial = web.get(path).json()
    assert initial['otp_variable'] == 'verification_code'
    assert initial['admin_phone'] is None
    assert initial['admin_phones'] == []
    assert len(initial['events']) == 4
    assert all(value == {'customer': True, 'admin': True} for value in initial['events'].values())
    assert not any(initial['pattern_configured'].values())
    assert initial['patterns'] == {
        'otp': {'code': None},
        **{
            event: {'code': None, 'include_recipient_name': True, 'admin_code': None}
            for event in ('paid', 'processing', 'shipped', 'delivered')
        },
    }
    monkeypatch.setattr(config, 'farazsms_api_key', 'private-sms-api-key')
    events = initial['events']
    events['paid']['admin'] = False
    events['shipped']['customer'] = False
    request = {'admin_phones': ['+۹۸۹۱۲۱۲۳۴۵۶۷', '۰۹۳۵۱۱۱۲۲۲۳', '0912-1234567'], 'events': events}
    db.settings.insert_one({
        'id': 'order-sms', 'admin_phone': '09120000001', 'events': events,
        'patterns': {'shipped': {'include_recipient_name': False}},
    })
    legacy = web.get(path).json()
    assert legacy['admin_phone'] == '09120000001'
    assert legacy['admin_phones'] == ['09120000001']
    assert legacy['events'] == events and legacy['patterns'] == initial['patterns']

    patterns = {
        **initial['patterns'],
        'shipped': {
            'code': ' approved-shipping-pattern ',
            'include_recipient_name': False,
            'admin_code': ' approved-manager-pattern ',
        },
        'otp': {'code': 'otp-pattern'},
    }
    response = web.put(path, json={**request, 'patterns': patterns})
    assert response.status_code == 200, response.text
    stored = web.get(path).json()
    assert stored['admin_phone'] == '09121234567' and stored['events'] == events
    assert stored['admin_phones'] == ['09121234567', '09351112223']
    assert stored['patterns']['shipped'] == {
        'code': 'approved-shipping-pattern', 'include_recipient_name': True, 'admin_code': 'approved-manager-pattern',
    }
    assert stored['patterns']['otp']['code'] == 'otp-pattern'
    assert stored['pattern_configured'] == {
        'otp': True, 'paid': False, 'processing': False, 'shipped': True, 'delivered': False,
    }
    assert response.json()['patterns'] == stored['patterns']
    assert response.json()['otp_variable'] == 'verification_code'
    assert 'private-sms-api-key' not in response.text
    public_store = web.get('/api/store').text
    assert all(value not in public_store for value in (
        '09121234567', '09351112223', 'approved-shipping-pattern', 'approved-manager-pattern', 'otp-pattern',
    ))
    assert web.put(path, json={**request, 'patterns': {**patterns, 'shipped': {'code': 123}}}).status_code == 422
    assert web.put(path, json={**request, 'admin_phones': ['09121234567', '123']}).status_code == 422
    assert web.get(path).json()['admin_phones'] == stored['admin_phones']
    assert web.put(path, json={**request, 'events': {**events, 'paid': {'admin': 'false', 'customer': True}}}).status_code == 422
    updated = web.put(path, json={'admin_phones': [], 'events': events}).json()
    assert updated['admin_phone'] is None and updated['admin_phones'] == []
    assert updated['patterns'] == stored['patterns']
    legacy_patterns = {**stored['patterns'], 'shipped': {'code': 'approved-shipping-pattern'}}
    updated = web.put(path, json={**request, 'patterns': legacy_patterns}).json()
    assert updated['patterns']['shipped'] == stored['patterns']['shipped']
    cleared = set_sms_patterns(web, shipped='  ')
    assert cleared['patterns']['shipped']['code'] is None and not cleared['pattern_configured']['shipped']
    assert cleared['patterns']['shipped']['admin_code'] == 'approved-manager-pattern'
    assert cleared['patterns']['otp']['code'] == 'otp-pattern'


def test_order_sms_milestones_use_verified_phones_and_are_idempotent(web, monkeypatch):
    import httpx
    import backend.main as main
    from backend.order_sms import STAGES, dispatch_order_sms

    user = checkout_customer(web)
    request = payload(quantity=2)
    request['address'] = {**ADDRESS, 'phone': '09351112222', 'name': 'نیلوفر  محمدی'}
    order = web.post('/api/orders', json=request).json()
    oid = order['id']
    assert web.post(f'/api/orders/{oid}/pay').status_code == 200
    assert db.order_sms.count_documents({}) == 0

    manager = TestClient(app)
    admin(manager)
    path = '/api/admin/order-sms'
    events = manager.get(path).json()['events']
    events['processing']['customer'] = False
    manager_phones = ['09125550105', '09125550106']
    patterns = {
        'otp': {'code': None},
        **{
            event: {
                'code': None if event == 'processing' else f'pattern-{event}',
                'admin_code': f'admin-pattern-{event}',
            }
            for event in STAGES
        },
    }
    assert manager.put(path, json={'admin_phones': manager_phones, 'events': events, 'patterns': patterns}).status_code == 200

    monkeypatch.setattr(main, 'dispatch_order_sms', lambda: None)
    monkeypatch.setattr(config, 'sms_provider', 'farazsms')
    monkeypatch.setattr(config, 'farazsms_api_key', 'mock-order-sms-key')
    calls = []

    def fake_sms(url, **options):
        assert url == 'https://api.iranpayamak.com/ws/v1/sms/pattern'
        assert options['headers']['Api-Key'] == 'mock-order-sms-key'
        calls.append(options['json'])
        return httpx.Response(201, json={'status': 'success', 'data': len(calls)}, request=httpx.Request('POST', url))

    monkeypatch.setattr(httpx, 'post', fake_sms)
    with ThreadPoolExecutor(max_workers=2) as pool:
        payment_statuses = list(pool.map(lambda _: web.post(f'/api/payments/development/{oid}').status_code, range(2)))
    assert payment_statuses == [200, 200]
    with ThreadPoolExecutor(max_workers=2) as pool:
        update_statuses = list(pool.map(lambda _: manager.patch(f'/api/admin/orders/{oid}', json={'status': 'processing'}).status_code, range(2)))
    assert sorted(update_statuses) == [200, 409]
    assert manager.patch(f'/api/admin/orders/{oid}', json={'status': 'shipped'}).status_code == 422
    assert manager.patch(f'/api/admin/orders/{oid}', json={'status': 'shipped', 'tracking_code': ' POST-123 '}).status_code == 200
    assert manager.patch(f'/api/admin/orders/{oid}', json={'status': 'delivered'}).json()['tracking_code'] == 'POST-123'
    assert calls == []
    set_sms_patterns(manager, shipped='updated-shipping-pattern')

    for _ in STAGES:
        db.order_sms.update_many({'state': 'queued'}, {'$set': {'next_attempt_at': now()}})
        with ThreadPoolExecutor(max_workers=2) as pool:
            first_dispatch = pool.submit(dispatch_order_sms)
            second_dispatch = pool.submit(dispatch_order_sms)
            first_dispatch.result()
            second_dispatch.result()
    dispatch_order_sms()
    customer_sms = [call for call in calls if call['recipient'] == user['phone']]
    assert {call['recipient'] for call in calls} == {user['phone'], *manager_phones}
    assert len(calls) == 11
    assert [call['code'] for call in customer_sms] == ['pattern-paid', 'updated-shipping-pattern', 'pattern-delivered']
    shared_attributes = {'order_number': order['number'], 'recipient_name': 'نیلوفر محمدی'}
    assert all(call['attributes']['recipient_name'] == shared_attributes['recipient_name'] for call in calls)
    assert customer_sms[0]['attributes'] == {**shared_attributes, 'amount': str(order['total'])}
    assert customer_sms[1]['attributes'] == {**shared_attributes, 'tracking_code': 'POST-123'}
    assert customer_sms[2]['attributes'] == shared_attributes
    admin_attributes = {
        **shared_attributes, 'customer_phone': user['phone'], 'amount': str(order['total']), 'item_count': '2',
    }
    for phone in manager_phones:
        manager_sms = [call for call in calls if call['recipient'] == phone]
        assert [call['code'] for call in manager_sms] == [
            'admin-pattern-paid', 'admin-pattern-processing', 'admin-pattern-shipped', 'admin-pattern-delivered',
        ]
        assert [call['attributes'] for call in manager_sms] == [
            admin_attributes, admin_attributes,
            {**admin_attributes, 'tracking_code': 'POST-123'}, {**admin_attributes, 'tracking_code': 'POST-123'},
        ]
    assert db.order_sms.count_documents({'state': 'accepted'}) == 11


@pytest.mark.parametrize('clear_pattern', [False, True])
def test_order_sms_shared_recipient_retry_and_disable_queued_messages(web, monkeypatch, clear_pattern):
    import httpx
    import backend.main as main
    from backend.order_sms import dispatch_order_sms

    user = checkout_customer(web)
    first = web.post('/api/orders', json=payload()).json()
    second = web.post('/api/orders', json=payload()).json()
    for order in (first, second):
        assert web.post(f"/api/orders/{order['id']}/pay").status_code == 200
    manager = TestClient(app)
    admin(manager)
    path = '/api/admin/order-sms'
    events = manager.get(path).json()['events']
    settings = {'admin_phone': user['phone'], 'events': events}
    response = manager.put(path, json=settings)
    assert response.status_code == 200
    assert response.json()['admin_phones'] == [user['phone']]
    set_sms_patterns(manager, paid='pattern-paid')
    db.settings.update_one({'id': 'order-sms'}, {'$set': {'patterns.paid.include_recipient_name': False}})

    monkeypatch.setattr(main, 'dispatch_order_sms', lambda: None)
    monkeypatch.setattr(config, 'sms_provider', 'farazsms')
    attempts = []

    def fake_sms(url, **options):
        assert options['json']['attributes']['recipient_name'] == ADDRESS['name']
        attempts.append(options['json']['attributes']['order_number'])
        if len(attempts) < 3:
            raise httpx.ConnectTimeout('test connection timeout')
        raise httpx.ReadTimeout('test unknown provider result')

    monkeypatch.setattr(httpx, 'post', fake_sms)
    assert web.post(f"/api/payments/development/{first['id']}").json()['status'] == 'paid'
    job = db.order_sms.find_one({'order_id': first['id']})
    assert job['audiences'] == ['customer', 'admin']
    assert db.order_sms.count_documents({'order_id': first['id']}) == 1
    for count in range(1, 4):
        db.order_sms.update_one({'_id': job['_id']}, {'$set': {'next_attempt_at': now()}})
        dispatch_order_sms()
        job = db.order_sms.find_one({'_id': job['_id']})
        assert job['attempts'] == count
    assert job['state'] == 'unknown'
    dispatch_order_sms()
    assert attempts == [first['number']] * 3

    assert web.post(f"/api/payments/development/{second['id']}").json()['status'] == 'paid'
    if clear_pattern:
        set_sms_patterns(manager, paid=None)
        monkeypatch.setenv('FARAZSMS_ORDER_PAID_PATTERN_CODE', 'ignored-legacy-code')
        third = web.post('/api/orders', json=payload()).json()
        assert web.post(f"/api/orders/{third['id']}/pay").status_code == 200
        assert web.post(f"/api/payments/development/{third['id']}").json()['status'] == 'paid'
        assert not db.order_sms.find_one({'order_id': third['id']})
    else:
        events['paid']['customer'] = False
        assert manager.put(path, json={'admin_phones': [], 'events': events}).status_code == 200
        third = web.post('/api/orders', json=payload()).json()
        assert web.post(f"/api/orders/{third['id']}/pay").status_code == 200
        assert web.post(f"/api/payments/development/{third['id']}").json()['status'] == 'paid'
        assert not db.order_sms.find_one({'order_id': third['id']})
    dispatch_order_sms()
    assert db.order_sms.find_one({'order_id': second['id']})['state'] == 'skipped'
    assert len(attempts) == 3


def test_order_sms_waiting_for_previous_stage_does_not_use_dispatch_slots(web, monkeypatch):
    import backend.main as main
    import backend.order_sms as order_sms

    monkeypatch.setattr(main, 'dispatch_order_sms', lambda: None)
    monkeypatch.setattr(config, 'sms_provider', 'farazsms')
    admin(web)
    set_sms_patterns(web, paid='pattern-paid', processing='pattern-processing')

    stamp = now() - timedelta(seconds=1)
    recipient = '09123334444'
    waiting = [f'waiting-{index}' for index in range(10)]
    ready = [f'ready-{index}' for index in range(11)]
    db.orders.insert_many(
        {'id': number, 'number': number, 'idempotency_key': number} for number in waiting + ready
    )

    def job(number, event, next_attempt_at):
        return {
            'order_id': number, 'event': event, 'stage': order_sms.STAGES[event],
            'recipient': recipient, 'audiences': ['customer'], 'attributes': {'order_number': number},
            'state': 'queued', 'attempts': 0, 'created_at': stamp, 'next_attempt_at': next_attempt_at,
        }

    db.order_sms.insert_many([
        *(job(number, 'paid', stamp + timedelta(minutes=1)) for number in waiting),
        *(job(number, 'processing', stamp) for number in waiting),
        *(job(number, 'paid', stamp + timedelta(milliseconds=index + 1)) for index, number in enumerate(ready)),
    ])
    sent = []
    monkeypatch.setattr(order_sms, 'send_pattern', lambda code, phone, attributes: sent.append(attributes['order_number']))

    order_sms.dispatch_order_sms()
    assert sent == ready[:10]
    assert db.order_sms.count_documents({'order_id': {'$in': waiting}, 'state': 'queued', 'attempts': 0}) == 20

    order_sms.dispatch_order_sms()
    assert sent == ready


def test_complete_purchase_and_admin_fulfillment(web):
    user=checkout_customer(web)
    assert user['role']=='customer' and 'password_hash' not in user
    q=web.post('/api/cart/quote',json=payload(coupon='TEST10')).json()
    assert (q['subtotal'],q['discount'],q['shipping'],q['total'])==(100000,10000,85000,175000)
    body=payload(coupon='TEST10');response=web.post('/api/orders',json=body)
    assert response.status_code==201,response.text
    order=response.json();oid=order['id']
    assert db.products.find_one({'id':'test-product'})['stock']==2
    assert db.coupons.find_one({'code':'TEST10'})['used']==1
    # An uncertain response can be retried without charging stock/coupon twice.
    assert web.post('/api/orders',json=body).json()['id']==oid
    assert db.products.find_one({'id':'test-product'})['stock']==2
    result=web.post(f'/api/orders/{oid}/pay')
    assert result.status_code==200 and result.json()['url']==f'/payment/{oid}'
    first=web.post(f'/api/payments/development/{oid}')
    second=web.post(f'/api/payments/development/{oid}')
    assert first.json()['status']=='paid'
    assert first.json()['payment']['ref_id']==second.json()['payment']['ref_id']
    assert web.post(f'/api/orders/{oid}/cancel').status_code==409
    admin(web)
    assert web.patch(f'/api/admin/orders/{oid}',json={'status':'delivered'}).status_code==409
    assert web.patch(f'/api/admin/orders/{oid}',json={'status':'processing'}).status_code==200
    assert web.patch(f'/api/admin/orders/{oid}',json={'status':'shipped'}).status_code==422
    shipped = web.patch(f'/api/admin/orders/{oid}', json={'status': 'shipped', 'tracking_code': ' POST۱۲٣۴۵۶ '})
    assert shipped.status_code == 200 and shipped.json()['tracking_code'] == 'POST123456'
    assert web.patch(f'/api/admin/orders/{oid}',json={'status':'delivered','tracking_code':''}).status_code==200
    assert web.get(f'/api/admin/orders/{oid}').json()['tracking_code']=='POST123456'
    stats=web.get('/api/admin/stats').json()
    assert stats['revenue']==175000 and stats['orders']==1


def test_auth_permissions_csrf_and_otp_replay(web):
    assert web.get('/api/admin/products').status_code==401
    assert web.get('/api/me').status_code==401
    assert web.post('/api/auth/otp',json={'phone':'not-a-phone'}).status_code==422
    otp=web.post('/api/auth/otp',json={'phone':'09123334444'}).json()
    assert web.post('/api/auth/verify',json={'phone':'09123334444','code':otp['development_code']}).status_code==200
    assert web.post('/api/auth/verify',json={'phone':'09123334444','code':otp['development_code']}).status_code==400
    assert web.get('/api/admin/products').status_code==403
    assert web.post('/api/orders',json=payload(),headers={'origin':'https://evil.example'}).status_code==403
    assert web.post('/api/auth/logout',headers={'sec-fetch-site':'cross-site'}).status_code==403
    assert web.post('/api/auth/logout').status_code==200
    assert web.get('/api/me').status_code==401


def test_otp_attempt_limit_and_expiry(web):
    phone='09123334444';response=web.post('/api/auth/otp',json={'phone':phone}).json()
    wrong='000000' if response['development_code']!='000000' else '111111'
    for _ in range(5):assert web.post('/api/auth/verify',json={'phone':phone,'code':wrong}).status_code==400
    assert web.post('/api/auth/verify',json={'phone':phone,'code':response['development_code']}).status_code==400


def test_order_ownership_cancel_and_expiry_restore_stock_once(web):
    checkout_customer(web)
    order=web.post('/api/orders',json=payload(coupon='TEST10')).json();oid=order['id']
    other=TestClient(app);login(other,'09123334444')
    assert other.get('/api/orders/'+oid).status_code==404
    assert other.post(f'/api/orders/{oid}/pay').status_code==404
    assert other.post(f'/api/orders/{oid}/cancel').status_code==409
    assert web.post(f'/api/orders/{oid}/cancel').status_code==200
    assert web.post(f'/api/orders/{oid}/cancel').status_code==409
    assert db.products.find_one({'id':'test-product'})['stock']==3
    assert db.coupons.find_one({'code':'TEST10'})['used']==0
    order=web.post('/api/orders',json=payload(coupon='TEST10')).json()
    db.orders.update_one({'id':order['id']},{'$set':{'expires_at':now()-timedelta(minutes=1)}})
    expire_orders();expire_orders()
    assert db.orders.find_one({'id':order['id']})['status']=='expired'
    assert db.products.find_one({'id':'test-product'})['stock']==3
    assert db.coupons.find_one({'code':'TEST10'})['used']==0


def test_price_tampering_duplicate_lines_and_inventory_rollback(web):
    checkout_customer(web)
    body=payload();body['price']=1;body['total']=1;body['items'][0]['price']=1
    assert web.post('/api/orders', json=body).status_code == 422
    body['items'][0].pop('price')
    order=web.post('/api/orders',json=body).json()
    assert order['total']==185000
    db.products.insert_one({**PRODUCT, 'id': 'second-product', 'slug': 'second-product', 'sku': 'SECOND', 'stock': 1})
    invalid=payload(1);invalid['items'].append({'product_id':'second-product','quantity':2})
    assert web.post('/api/orders',json=invalid).status_code==409
    assert db.products.find_one({'id':'test-product'})['stock']==2
    duplicate=payload();duplicate['items'].append(dict(duplicate['items'][0]))
    q=web.post('/api/cart/quote',json=duplicate).json()
    assert len(q['items'])==1 and q['items'][0]['quantity']==2
    duplicate['items'][0]['quantity']=100000
    assert web.post('/api/cart/quote',json=duplicate).status_code==422


def test_price_change_requires_confirmation_before_reserving_units(web):
    checkout_customer(web)
    body = payload(quantity=2, coupon='TEST10')
    preview = web.post('/api/cart/quote', json=body).json()
    db.products.update_one({'id': PRODUCT['id']}, {'$set': {'price': 150000}})

    rejected = web.post('/api/orders', json={**body, 'expected_total': preview['total']})
    assert rejected.status_code == 409
    assert db.orders.count_documents({}) == 0
    assert db.products.find_one({'id': PRODUCT['id']})['stock'] == PRODUCT['stock']
    assert db.coupons.find_one({'code': 'TEST10'})['used'] == 0

    updated = web.post('/api/cart/quote', json=body).json()
    assert updated['total'] > preview['total']
    accepted = web.post('/api/orders', json={**body, 'expected_total': updated['total']})
    assert accepted.status_code == 201
    assert accepted.json()['total'] == updated['total']
    assert db.products.find_one({'id': PRODUCT['id']})['stock'] == PRODUCT['stock'] - 2
    assert db.coupons.find_one({'code': 'TEST10'})['used'] == 1


def test_cancel_restores_stock_of_an_archived_model(web):
    checkout_customer(web)
    cancelled = web.post('/api/orders', json=payload(2)).json()
    payable = web.post('/api/orders', json=payload()).json()
    manager = TestClient(app)
    admin(manager)
    assert manager.delete('/api/admin/products/test-product').status_code == 200
    assert web.post(f"/api/orders/{cancelled['id']}/cancel").status_code == 200
    product = manager.get('/api/admin/products/test-product').json()
    assert product['stock'] == 2 and not product['active']
    assert web.get('/api/products/test-product').status_code == 404
    assert web.post('/api/cart/quote', json=payload()).status_code == 409
    assert web.post(f"/api/orders/{payable['id']}/pay").status_code == 200
    assert web.post(f"/api/payments/development/{payable['id']}").json()['status'] == 'paid'


def test_restock_leaves_room_to_restore_reserved_inventory(web):
    from backend.schemas import MAX_UNIT_STOCK

    checkout_customer(web)
    order = web.post('/api/orders', json=payload()).json()
    manager = TestClient(app)
    admin(manager)
    url = '/api/admin/products/test-product'
    product = manager.get(url).json()
    assert manager.put(url, json={**product, 'stock': MAX_UNIT_STOCK}).status_code == 422
    assert manager.put(url, json={**product, 'stock': MAX_UNIT_STOCK - 1}).status_code == 200
    assert web.post(f"/api/orders/{order['id']}/cancel").status_code == 200
    assert manager.get(url).json()['stock'] == MAX_UNIT_STOCK


def test_admin_configures_retail_pricing_and_checkout_captures_specifications(web):
    manager = TestClient(app)
    admin(manager)
    url = '/api/admin/products/test-product'
    product = manager.get(url).json()
    draft = {**product, 'stock': 12, 'price': 850000, 'compare_price': 0, 'weight_mg': 1750, 'size': ''}
    for field, invalid in [('weight_mg', 1.75), ('karat', 25), ('price', 0), ('stock', -1)]:
        assert manager.put(url, json={**draft, field: invalid}).status_code == 422
    assert manager.put(url, json=draft).status_code == 200
    assert web.get('/api/products?min_price=850000&max_price=850000').json()['total'] == 1
    assert web.get('/api/products?max_price=849999').json()['total'] == 0
    assert web.get('/api/catalogue/filters').json() == {'karats': [18]}

    checkout_customer(web)
    for quantity in (1, 2, 12):
        quote = web.post('/api/cart/quote', json=payload(quantity, price=850000)).json()
        line = quote['items'][0]
        assert line['quantity'] == quantity and line['weight_mg'] == 1750
        assert line['size'] == '' and line['line_total'] == 850000 * quantity
    assert web.post('/api/cart/quote', json=payload(13)).status_code == 409
    response = web.post('/api/orders', json=payload(2, price=850000))
    assert response.status_code == 201, response.text
    order = response.json()
    reserved = manager.get(url).json()
    assert reserved['stock'] == 10
    assert manager.put(url, json={**reserved, 'weight_mg': 1800}).status_code == 409
    assert manager.put(url, json={**reserved, 'price': 900000}).status_code == 200
    assert web.post(f"/api/orders/{order['id']}/cancel").status_code == 200
    after = manager.get(url).json()
    assert after['stock'] == 12
    assert manager.put(url, json={**after, 'weight_mg': 1800}).status_code == 200
    receipt = web.get(f"/api/orders/{order['id']}").json()['items'][0]
    assert (receipt['price'], receipt['weight_mg'], receipt['karat'], receipt['sku']) == (
        850000, 1750, 18, PRODUCT['sku'],
    )

def test_concurrent_last_unit_is_sold_once(web):
    user=checkout_customer(web)
    db.products.update_one({'id': PRODUCT['id']}, {'$set': {'stock': 1}})
    def place(_):
        try:return checkout(CheckoutInput(**payload()),user)['id']
        except Exception:return None
    with ThreadPoolExecutor(max_workers=6) as pool:orders=list(pool.map(place,range(6)))
    assert sum(o is not None for o in orders)==1
    assert db.products.find_one({'id':'test-product'})['stock']==0
    assert db.orders.count_documents({})==1


def test_admin_stale_inventory_edit_is_rejected(web):
    admin(web)
    product=web.get('/api/admin/products/test-product').json()
    # Mimic a purchase after an admin opened the editor.
    db.products.update_one({'id':'test-product'},{'$inc':{'stock':-1,'revision':1}})
    product['images']=[]
    assert web.put('/api/admin/products/test-product',json=product).status_code==409
    product['revision']+=1;product['stock']=2
    response=web.put('/api/admin/products/test-product',json=product)
    assert response.status_code==200,response.text
    assert web.delete('/api/admin/products/test-product').status_code==200
    assert web.get('/api/products/test-product').status_code==404
    assert web.get('/api/admin/products/test-product').status_code==200


@pytest.mark.parametrize('sale_kind', ['pack', 'variant'])
def test_legacy_orders_can_still_cancel_and_restore_their_original_stock(web, sale_kind):
    user = checkout_customer(web)
    image = '/media/zarrin-ring.webp'
    product_id = 'legacy-product'
    legacy = {**PRODUCT, 'id': product_id, 'sku': 'LEGACY', 'slug': 'legacy',
              'catalog_kind': 'legacy', 'active': False}
    item = {'product_id': product_id, f'{sale_kind}_id': 'legacy-unit', 'image': image,
            'quantity': 1, 'price': 100000, 'line_total': 100000}
    db.products.insert_one({**legacy, 'pack': {'id': 'legacy-unit', 'stock': 1},
                            'variants': [{'id': 'legacy-unit', 'stock': 1}]})
    db.orders.insert_one({
        'id': 'legacy-order', 'number': 'LEGACY001', 'user_id': user['id'], 'phone': user['phone'],
        'idempotency_key': 'legacy-order-idempotency', 'status': 'pending', 'created_at': now(),
        'expires_at': now() + timedelta(minutes=30), 'address': ADDRESS, 'coupon': '',
        'items': [item], 'total': 185000, 'payment': None,
    })
    assert web.get('/api/products/legacy').status_code == 404
    assert web.get('/api/orders/legacy-order').json()['items'] == [item]
    assert web.post('/api/orders/legacy-order/pay').status_code == 200
    assert web.post('/api/orders/legacy-order/cancel').status_code == 200
    restored = db.products.find_one({'id': product_id})
    assert restored['pack']['stock'] == (2 if sale_kind == 'pack' else 1)
    assert restored['variants'][0]['stock'] == (2 if sale_kind == 'variant' else 1)

def test_minio_upload_public_images_private_files_and_reject_html(web):
    admin(web)
    image=io.BytesIO();Image.new('RGB',(16,16),'green').save(image,'PNG')
    uploaded=web.post('/api/admin/media',files={'file':('photo.png',image.getvalue(),'image/png')})
    assert uploaded.status_code==201,uploaded.text
    media=uploaded.json();assert media['public'] and media['type']=='image/webp'
    contents=web.get(media['url']);assert contents.status_code==200 and contents.headers['content-type']=='image/webp'
    assert contents.headers['cache-control'] == 'public,max-age=86400'
    file=web.post('/api/admin/media',files={'file':('document.pdf',b'%PDF-1.4\ntest','application/pdf')}).json()
    private = web.get(file['url'])
    assert not file['public'] and private.status_code == 200
    assert private.headers['cache-control'] == 'private,no-store'
    assert web.post('/api/admin/media',files={'file':('evil.png',b'<script>alert(1)</script>','image/png')}).status_code==415
    web.post('/api/auth/logout')
    assert web.get(media['url']).status_code==200
    assert web.get(file['url']).status_code==401
    assert web.post('/api/admin/media',files={'file':('photo.png',image.getvalue(),'image/png')}).status_code==401


def test_catalogue_filter_coupon_validation_and_wishlist(web):
    assert web.get('/api/products?category=test-category').json()['total']==1
    assert web.get('/api/products?min_price=100001').json()['total']==0
    assert web.get('/api/products?sale=true').json()['total']==1
    assert web.get('/api/products?q=.%2A').json()['total']==0
    assert web.post('/api/cart/quote',json=payload(coupon='BAD')).status_code==422
    db.coupons.update_one({'code':'TEST10'},{'$set':{'expires_at':(now()-timedelta(days=1)).isoformat()}})
    assert web.post('/api/cart/quote',json=payload(coupon='TEST10')).status_code==422
    login(web)
    assert web.put('/api/me/wishlist/test-product').status_code==200
    assert len(web.get('/api/me/wishlist').json())==1
    assert web.delete('/api/me/wishlist/test-product').status_code==200
    assert web.get('/api/me/wishlist').json()==[]


def test_catalogue_search_matches_persian_and_arabic_letters_and_digits(web):
    db.products.update_one({'id': PRODUCT['id']}, {'$set': {'name': 'هودی کد ۱۲۳', 'sku': 'ITEM-۱۲۳'}})
    for query in ('هودي كد ١٢٣', 'هودی کد 123', 'ITEM-123', 'ITEM-۱۲۳'):
        result = web.get('/api/products', params={'q': query}).json()
        assert [item['id'] for item in result['items']] == [PRODUCT['id']]


def test_catalogue_recovers_from_a_stale_page_with_its_filters_intact(web):
    db.products.insert_many([
        {**PRODUCT, 'id': 'a-product', 'slug': 'a-product', 'sku': 'A'},
        {**PRODUCT, 'id': 'excluded', 'slug': 'excluded', 'sku': 'B', 'category_id': 'other-category'},
    ])
    filters = {'category': PRODUCT['category_id'], 'sort': 'price-asc', 'limit': 1}
    first = web.get('/api/products', params=filters).json()
    stale = web.get('/api/products', params={**filters, 'page': 999}).json()
    assert [item['id'] for item in first['items']] == ['a-product']
    assert (stale['page'], stale['pages'], stale['total']) == (2, 2, 2)
    assert [item['id'] for item in stale['items']] == [PRODUCT['id']]


def test_production_rejects_development_integrations():
    from backend.config import Settings
    settings=Settings(app_env='production',app_origin='https://store.example',api_public_url='https://store.example',seed_demo=False)
    with pytest.raises(RuntimeError,match='Development'):settings.validate_deployment()


def test_initialize_preserves_existing_admin_when_env_credentials_change(web,monkeypatch):
    from backend.database import initialize, settings
    original=db.users.find_one({'id':'admin'})
    changed_phone='09129998888' if original['phone']!='09129998888' else '09129997777'
    monkeypatch.setattr(settings,'admin_phone',changed_phone)
    monkeypatch.setattr(settings,'admin_password','changed-password-for-startup-test')
    initialize()
    assert db.users.find_one({'id':'admin'})==original
    assert db.users.count_documents({'role':'admin'})==1
    assert db.users.find_one({'phone':changed_phone}) is None


def test_initialize_without_admin_credentials_does_not_create_an_admin(web,monkeypatch):
    from backend.database import initialize, settings
    original=db.users.find_one({'id':'admin'})
    monkeypatch.setattr(settings,'admin_phone','')
    monkeypatch.setattr(settings,'admin_password','')
    db.users.delete_one({'_id':original['_id']})
    try:
        initialize()
        assert db.users.count_documents({'role':'admin'})==0
        assert web.post('/api/auth/admin',json={'identifier':'missing.admin','password':'unknown-password-123'}).status_code==401
    finally:
        db.users.insert_one(original)


def test_admin_bootstrap_settings_are_optional():
    from backend.config import Settings
    settings=Settings(admin_phone='',admin_password='')
    settings.validate_deployment()
    settings.admin_phone='09120000000'
    with pytest.raises(RuntimeError,match='both'):settings.validate_deployment()


def test_create_additional_admin_and_preserve_existing_credentials(web):
    from backend.create_admin import create_admin
    original=db.users.find_one({'id':'admin'})
    phone='09127776666' if original['phone']!='09127776666' else '09127775555'
    created=None
    try:
        assert create_admin(phone,'new-admin-password-for-test')
        created=db.users.find_one({'phone':phone})
        assert created['id']!='admin' and created['role']=='admin'
        response=web.post('/api/auth/admin',json={'phone':phone,'password':'new-admin-password-for-test'})
        assert response.status_code==200 and response.json()['role']=='admin'
        assert not create_admin(phone,'different-password-for-test')
        assert db.users.find_one({'phone':phone})==created
        assert db.users.find_one({'id':'admin'})==original
    finally:
        if created:
            db.users.delete_one({'_id':created['_id']})
            db.sessions.delete_many({'user_id':created['id']})


def test_create_admin_does_not_promote_customer(web):
    from backend.create_admin import create_admin
    login(web)
    original=db.users.find_one({'phone':'09121112222'})
    with pytest.raises(ValueError,match='customer'):
        create_admin('09121112222','new-admin-password-for-test')
    assert db.users.find_one({'_id':original['_id']})==original


def set_customer_credentials(web,username='zarrin.fan',email='fan@example.com',password='customer-password-123'):
    account=login(web)
    response=web.put('/api/me/credentials',json={'username':username,'email':email,'new_password':password})
    assert response.status_code==200,response.text
    return account


def test_customer_username_email_login_normalization_and_secret_filtering(web):
    account=login(web)
    assert not account['has_password']
    old_cookie=web.cookies.get('zarrin_session')
    response=web.put('/api/me/credentials',json={'username':'  Zarrin.Fan  ','email':' FAN@Example.com ','new_password':'customer-password-123'})
    assert response.status_code==200,response.text
    assert response.json()['username']=='zarrin.fan' and response.json()['email']=='fan@example.com'
    assert response.json()['has_password'] and 'password_hash' not in response.text
    assert response.json()['id']==account['id'] and response.json()['role']=='customer'
    assert web.cookies.get('zarrin_session')!=old_cookie
    stored=db.users.find_one({'id':account['id']})
    assert stored['password_hash']!='customer-password-123'
    for identifier in ['zarrin.fan','ZARRIN.FAN','fan@example.com',' FAN@EXAMPLE.COM ']:
        web.cookies.clear()
        result=web.post('/api/auth/login',json={'identifier':identifier,'password':'customer-password-123'})
        assert result.status_code==200,result.text
        assert result.json()['id']==account['id']
        assert 'password_hash' not in result.text and 'httponly' in result.headers['set-cookie'].lower()
        assert web.get('/api/me').json()['username']=='zarrin.fan'
        assert web.get('/api/admin/products').status_code==403
    web.cookies.clear()
    assert login(web)['id']==account['id']


def test_credential_changes_require_current_password_and_revoke_other_sessions(web):
    account=set_customer_credentials(web)
    other=TestClient(app)
    assert other.post('/api/auth/login',json={'email':'fan@example.com','password':'customer-password-123'}).status_code==200
    from backend.security import digest
    old_session=db.sessions.find_one({'token_hash':digest(other.cookies.get('zarrin_session'))})
    original=db.users.find_one({'id':account['id']})
    body={'username':'new.fan','email':'new@example.com','new_password':'new-customer-password-123','current_password':'wrong-password'}
    failed=web.put('/api/me/credentials',json=body)
    assert failed.status_code==403 and db.users.find_one({'id':account['id']})==original
    changed=web.put('/api/me/credentials',json={**body,'current_password':'customer-password-123'})
    assert changed.status_code==200,changed.text
    assert other.get('/api/me').status_code==401
    # A login already in flight may persist an old session after revocation.
    db.sessions.insert_one(old_session)
    assert other.get('/api/me').status_code==401
    assert web.get('/api/me').json()['username']=='new.fan'
    web.cookies.clear()
    assert web.post('/api/auth/login',json={'identifier':'new.fan','password':'customer-password-123'}).status_code==401
    assert web.post('/api/auth/login',json={'username':'NEW.FAN','password':'new-customer-password-123'}).status_code==200
    assert web.put('/api/me/credentials',json={'username':'new.fan','email':'','current_password':'new-customer-password-123'}).status_code==200
    assert 'email' not in db.users.find_one({'id':account['id']})


def test_password_reset_keeps_the_code_when_account_changes_concurrently(web, monkeypatch):
    import backend.account as account_routes

    account = set_customer_credentials(web)
    phone = account['phone']
    otp = web.post('/api/auth/otp', json={'phone': phone}).json()['development_code']
    current_password = {'identifier': 'zarrin.fan', 'password': 'customer-password-123'}
    new_password = 'new-customer-password-123'
    reset = {'code': otp, 'new_password': new_password}
    hasher = account_routes.PasswordHasher

    def hash_after_concurrent_change():
        db.users.update_one({'id': account['id']}, {'$inc': {'auth_version': 1}})
        return hasher()

    with monkeypatch.context() as patch:
        patch.setattr(account_routes, 'PasswordHasher', hash_after_concurrent_change)
        conflict = web.put('/api/me/password/reset', json=reset)

    assert conflict.status_code == 409
    assert db.otps.find_one({'phone': phone}) is not None
    assert web.post('/api/auth/login', json=current_password).status_code == 200
    other = TestClient(app)
    assert other.post('/api/auth/login', json=current_password).status_code == 200
    changed = web.put('/api/me/password/reset', json=reset)
    assert changed.status_code == 200, changed.text
    assert db.otps.find_one({'phone': phone}) is None
    assert web.get('/api/me').json()['id'] == account['id']
    assert other.get('/api/me').status_code == 401
    assert web.put('/api/me/password/reset', json=reset).status_code == 400
    assert other.post('/api/auth/login', json=current_password).status_code == 401
    assert other.post('/api/auth/login', json={**current_password, 'password': new_password}).status_code == 200


def test_login_identifiers_are_unique_and_optional_fields_are_not_empty_strings(web):
    first=set_customer_credentials(web)
    other=TestClient(app);second=login(other,'09123334444')
    for body in [{'username':'ZARRIN.FAN','email':'other@example.com'},{'username':'other.fan','email':'FAN@EXAMPLE.COM'}]:
        response=other.put('/api/me/credentials',json={**body,'new_password':'other-password-123'})
        assert response.status_code==409,response.text
        assert 'password_hash' not in db.users.find_one({'id':second['id']})
    assert other.put('/api/me/credentials',json={'username':'other.fan','new_password':'other-password-123'}).status_code==200
    assert 'email' not in db.users.find_one({'id':second['id']})
    assert db.users.find_one({'id':first['id']})['email']=='fan@example.com'


@pytest.mark.parametrize('invalid',[
    {'username':'ab'}, {'username':'bad@username'}, {'email':'not-an-email'},
    {'email':'a..b@example.com'}, {'new_password':'short'}, {'role':'admin'},
])
def test_credential_validation_and_role_cannot_be_changed(web,invalid):
    account=login(web)
    response=web.put('/api/me/credentials',json={'username':'valid.user','email':'valid@example.com','new_password':'customer-password-123',**invalid})
    assert response.status_code==422,response.text
    stored=db.users.find_one({'id':account['id']})
    assert stored['role']=='customer' and 'password_hash' not in stored


@pytest.mark.parametrize('state',['missing-password','disabled','invalid-hash'])
def test_password_login_failure_is_generic_and_does_not_create_session(web,state):
    from argon2 import PasswordHasher
    account=login(web)
    changes={'username':'login.user'}
    if state=='disabled':changes.update({'disabled':True,'password_hash':PasswordHasher().hash('customer-password-123')})
    if state=='invalid-hash':changes['password_hash']='invalid-hash'
    db.users.update_one({'id':account['id']},{'$set':changes})
    web.cookies.clear();before=db.sessions.count_documents({})
    failed=web.post('/api/auth/login',json={'identifier':'login.user','password':'customer-password-123'})
    missing=web.post('/api/auth/login',json={'identifier':'unknown.user','password':'customer-password-123'})
    assert failed.status_code==missing.status_code==401
    assert failed.json()['detail'].startswith('نام کاربری، ایمیل یا رمز عبور نادرست است.')
    assert missing.json()['detail'].startswith('نام کاربری، ایمیل یا رمز عبور نادرست است.')
    assert '۴ تلاش دیگر' in failed.json()['detail'] and '۳ تلاش دیگر' in missing.json()['detail']
    assert db.sessions.count_documents({})==before
    assert web.get('/api/me').status_code==401


def test_password_login_rate_limit_and_csrf(web):
    assert web.put('/api/me/credentials',json={'username':'zarrin.fan','new_password':'customer-password-123'}).status_code==401
    account=set_customer_credentials(web)
    assert web.put('/api/me/credentials',json={'username':'zarrin.fan','current_password':'customer-password-123'},headers={'origin':'https://evil.example'}).status_code==403
    web.cookies.clear()
    assert web.post('/api/auth/login',json={'identifier':'zarrin.fan','password':'customer-password-123'},headers={'origin':'https://evil.example'}).status_code==403
    for number in range(5):
        identifier='zarrin.fan' if number%2 else 'FAN@EXAMPLE.COM'
        response=web.post('/api/auth/login',json={'identifier':identifier,'password':'wrong-password'})
        detail=response.json()['detail']
        remaining='۰۱۲۳۴۵۶۷۸۹'[4-number]
        assert response.status_code==401
        if number == 4:
            assert 'آخرین تلاش مجاز' in detail
        else:
            assert f'{remaining} تلاش دیگر' in detail
    limited=web.post('/api/auth/login',json={'identifier':'zarrin.fan','password':'customer-password-123'})
    assert limited.status_code==429 and 'سقف ۵ تلاش' in limited.json()['detail']
    assert int(limited.headers['retry-after']) > 0


def test_admin_username_email_login_and_customer_role_isolation(web):
    from backend.create_admin import create_admin
    original=db.users.find_one({'id':'admin'})
    phone='09127776666' if original['phone']!='09127776666' else '09127775555'
    created=None
    try:
        assert create_admin(phone,'manager-password-123','Manager.User','MANAGER@example.com')
        created=db.users.find_one({'phone':phone})
        assert web.post('/api/auth/login',json={'identifier':'manager.user','password':'manager-password-123'}).status_code==401
        for identifier in ['MANAGER.USER','manager@example.com']:
            response=web.post('/api/auth/admin',json={'identifier':identifier,'password':'manager-password-123'})
            assert response.status_code==200,response.text
            assert response.json()['role']=='admin' and 'password_hash' not in response.text
            assert web.get('/api/admin/stats').status_code==200
        changed=web.put('/api/me/credentials',json={'username':'manager.new','email':'manager@example.com','current_password':'manager-password-123'})
        assert changed.status_code==200,changed.text
        web.cookies.clear()
        assert web.post('/api/auth/admin',json={'username':'manager.new','password':'manager-password-123'}).status_code==200
        db.users.update_one({'id':created['id']},{'$set':{'disabled':True}})
        assert web.post('/api/auth/admin',json={'identifier':'manager.new','password':'manager-password-123'}).status_code==401
        web.cookies.clear();set_customer_credentials(web)
        assert web.post('/api/auth/admin',json={'identifier':'zarrin.fan','password':'customer-password-123'}).status_code==429
    finally:
        if created:
            db.users.delete_one({'_id':created['_id']})
            db.sessions.delete_many({'user_id':created['id']})


def test_admin_cli_can_set_identifiers_explicitly_without_resetting_password(web):
    from backend.create_admin import create_admin
    original=db.users.find_one({'id':'admin'})
    try:
        assert not create_admin(original['phone'],'different-password-123','Existing.Admin','ADMIN@example.com',update_identifiers=True)
        stored=db.users.find_one({'id':'admin'})
        assert stored['password_hash']==original['password_hash'] and stored['phone']==original['phone']
        response=web.post('/api/auth/admin',json={'email':'ADMIN@EXAMPLE.COM','password':config.admin_password})
        assert response.status_code==200,response.text
    finally:
        db.users.replace_one({'_id':original['_id']},original)


def test_gateway_verifies_server_amount_and_is_idempotent(web,monkeypatch):
    import httpx
    import backend.main as main
    monkeypatch.setattr(config,'payment_provider','zarinpal')
    monkeypatch.setattr(config,'zarinpal_merchant_id','test-merchant')
    checkout_customer(web);order=web.post('/api/orders',json=payload()).json();calls=[]
    monkeypatch.setattr(main, 'dispatch_order_sms', lambda: None)
    monkeypatch.setattr(config, 'sms_provider', 'farazsms')
    manager = TestClient(app)
    admin(manager)
    set_sms_patterns(manager, paid='pattern-paid')
    def gateway(url,**kwargs):
        calls.append((url,kwargs['json']))
        result={'code':100,'authority':'TEST-AUTH'} if '/request.' in url else {'code':100,'ref_id':123456}
        return httpx.Response(200,json={'data':result},request=httpx.Request('POST',url))
    monkeypatch.setattr(httpx,'post',gateway)
    assert web.post(f"/api/orders/{order['id']}/pay").status_code==200
    assert calls[0][1]['amount']==1850000
    assert web.get(f"/api/payments/callback/{order['id']}?Authority=FAKE&Status=OK",follow_redirects=False).status_code==404
    assert db.order_sms.count_documents({}) == 0
    assert web.get(f"/api/payments/callback/{order['id']}?Authority=TEST-AUTH&Status=OK",follow_redirects=False).status_code==303
    assert calls[1][1]['amount']==1850000
    assert db.orders.find_one({'id':order['id']})['status']=='paid'
    web.get(f"/api/payments/callback/{order['id']}?Authority=TEST-AUTH&Status=OK",follow_redirects=False)
    assert len(calls)==2
    assert db.order_sms.count_documents({'order_id': order['id'], 'event': 'paid', 'recipient': order['phone']}) == 1


@pytest.mark.parametrize('late_response_succeeds', [True, False])
def test_expired_payment_worker_leaves_new_claim_intact(web, monkeypatch, late_response_succeeds):
    import httpx

    checkout_customer(web)
    order = web.post('/api/orders', json=payload()).json()
    monkeypatch.setattr(config, 'payment_provider', 'zarinpal')
    next_started = now() + timedelta(minutes=2)

    def delayed_gateway(url, **options):
        # A newer request has already claimed the order after the old lease expired.
        db.orders.update_one({'id': order['id']}, {'$set': {'payment_started_at': next_started}})
        if not late_response_succeeds:
            raise httpx.ReadTimeout('old gateway request timed out')
        return httpx.Response(200, json={'data': {'code': 100, 'authority': 'OLD-CLAIM'}})

    monkeypatch.setattr(httpx, 'post', delayed_gateway)
    assert web.post(f"/api/orders/{order['id']}/pay").status_code == 502
    saved = db.orders.find_one({'id': order['id']})
    assert saved['status'] == 'starting' and saved['payment'] is None
    assert saved['payment_started_at'] == next_started.replace(microsecond=next_started.microsecond // 1000 * 1000)


def test_gateway_timeout_keeps_stock_reserved_until_reconciled(web,monkeypatch):
    import httpx
    from backend.main import reconcile_payments
    monkeypatch.setattr(config,'payment_provider','zarinpal')
    checkout_customer(web);order=web.post('/api/orders',json=payload()).json()
    db.orders.update_one({'id':order['id']},{'$set':{'payment':{'authority':'TEST-AUTH','provider':'zarinpal','url':'https://sandbox.zarinpal.com'},'expires_at':now()+timedelta(minutes=1)}})
    def timeout(*args,**kwargs):raise httpx.ReadTimeout('test timeout')
    monkeypatch.setattr(httpx,'post',timeout)
    web.get(f"/api/payments/callback/{order['id']}?Authority=TEST-AUTH&Status=OK",follow_redirects=False)
    assert db.orders.find_one({'id':order['id']})['status']=='verifying'
    db.orders.update_one({'id':order['id']},{'$set':{'expires_at':now()-timedelta(minutes=1),'verification_started':now()-timedelta(minutes=2)}})
    expire_orders()
    assert db.products.find_one({'id':'test-product'})['stock']==2
    def success(url,**kwargs):return httpx.Response(200,json={'data':{'code':101,'ref_id':654321}},request=httpx.Request('POST',url))
    monkeypatch.setattr(httpx,'post',success);reconcile_payments()
    assert db.orders.find_one({'id':order['id']})['status']=='paid'


def test_video_upload_supports_seeking_and_validates_ranges(web):
    admin(web)
    content=b'\x00\x00\x00\x18ftypmp42'+b'0'*100
    response=web.post('/api/admin/media',files={'file':('sample.mp4',content,'video/mp4')})
    assert response.status_code==201,response.text
    media=response.json();assert media['public'] and media['type']=='video/mp4'
    web.post('/api/auth/logout')
    result=web.get(media['url'],headers={'Range':'bytes=4-11'})
    assert result.status_code==206 and result.content==content[4:12]
    assert result.headers['content-range']==f'bytes 4-11/{len(content)}'
    assert web.get(media['url'],headers={'Range':'bytes=-5'}).content==content[-5:]
    assert web.get(media['url'],headers={'Range':'bytes=9999-'}).status_code==416
    assert web.get(media['url'],headers={'Range':'bytes=0-1,5-6'}).status_code==416


def test_store_music_upload_public_playback_and_retryable_removal(web, monkeypatch):
    frame = b'\xff\xfb\x90\x00' + bytes(413)  # 128 kb/s MPEG-1 Layer III at 44.1 kHz.
    content = b'ID3\x04\x00\x00\x00\x00\x00\x04' + bytes(4) + frame * 2
    upload = {'file': ('ترانه اول.mp3', content, 'application/octet-stream')}
    path = '/api/admin/music'
    assert web.get('/api/music').json() == []
    assert web.get(path).status_code == 401
    assert web.post(path, files=upload).status_code == 401
    assert web.delete(path + '/unknown').status_code == 401
    login(web)
    assert web.get(path).status_code == 403
    assert web.post(path, files=upload).status_code == 403
    assert web.delete(path + '/unknown').status_code == 403

    admin(web)
    fake = {'file': ('fake.mp3', b'ID3\x04\x00\x00\x00\x00\x00\x00<html>', 'audio/mpeg')}
    assert web.post(path, files=fake).status_code == 415
    assert web.post(path, files={'file': ('single.mp3', frame, 'audio/mpeg')}).status_code == 415
    oversized = {'file': ('large.mp3', bytes(20 * 1024 * 1024 + 1), 'audio/mpeg')}
    assert web.post(path, files=oversized).status_code == 413
    first_upload = web.post(path, files=upload)
    second_upload = web.post(
        path, data={'title': '  ترانه دوم  '}, files={'file': ('track.mp3', frame * 2, 'audio/mpeg')}
    )
    assert first_upload.status_code == second_upload.status_code == 201
    tracks = [first_upload.json(), second_upload.json()]
    assert [track['title'] for track in tracks] == ['ترانه اول', 'ترانه دوم']
    assert web.get(path).json() == tracks
    first, second = tracks

    web.cookies.clear()
    playlist = web.get('/api/music')
    assert playlist.headers['cache-control'] == 'no-store'
    assert playlist.json() == [{key: track[key] for key in ('id', 'title', 'url')} for track in tracks]
    complete = web.get(first['url'])
    assert complete.status_code == 200 and complete.content == content
    assert complete.headers['content-type'] == 'audio/mpeg'
    assert complete.headers['cache-control'] == 'no-store'
    partial = web.get(first['url'], headers={'Range': 'bytes=12-20'})
    assert partial.status_code == 206 and partial.content == content[12:21]
    assert partial.headers['content-range'] == f'bytes 12-20/{len(content)}'
    assert web.get(first['url'], headers={'Range': 'bytes=9999-'}).status_code == 416

    admin(web)
    first_delete = path + '/' + first['id']
    with monkeypatch.context() as patch:
        def fail_remove(*args):
            raise OSError('storage unavailable')

        patch.setattr(storage, 'remove_object', fail_remove)
        assert web.delete(first_delete).status_code == 503
    assert [row['id'] for row in web.get('/api/music').json()] == [second['id']]
    assert web.get(first['url']).status_code == 404
    assert web.get(path).json()[0] == {**first, 'deleting': True}
    assert web.delete(first_delete).status_code == 204
    assert web.delete(first_delete).status_code == 204
    assert web.delete(path + '/' + second['id']).status_code == 204
    assert web.get('/api/music').json() == []
    assert not list(storage.list_objects(config.minio_bucket, prefix='music/'))


def test_addresses_edit_default_ownership_and_checkout_save(web):
    checkout_customer(web)
    address=web.post('/api/me/addresses',json=ADDRESS).json()
    assert web.get('/api/me').json()['default_address_id']==address['id']
    edited={**ADDRESS,'city':'کرج','postal_code':'۱۲۳۴۵۶۷۸۹۰'}
    result=web.put('/api/me/addresses/'+address['id'],json=edited)
    assert result.status_code==200 and result.json()['postal_code']=='1234567890'
    other=TestClient(app);login(other,'09123334444')
    assert other.put('/api/me/addresses/'+address['id'],json=ADDRESS).status_code==404
    assert other.put('/api/me/addresses/'+address['id']+'/default').status_code==404
    assert other.delete('/api/me/addresses/'+address['id']).status_code==404
    second=web.post('/api/me/addresses',json={**ADDRESS,'city':'شیراز'}).json()
    assert web.put('/api/me/addresses/'+second['id']+'/default').status_code==200
    assert web.get('/api/me').json()['default_address_id']==second['id']
    assert web.delete('/api/me/addresses/'+second['id']).status_code==200
    assert 'default_address_id' not in web.get('/api/me').json()
    body={**payload(),'save_address':True}
    assert web.post('/api/orders',json=body).status_code==201
    assert web.post('/api/orders',json=body).status_code==201
    addresses=web.get('/api/me').json()['addresses']
    assert len(addresses)==2
    assert addresses[0]['city']=='کرج' and addresses[1]['city']=='تهران'
    for _ in range(8):assert web.post('/api/me/addresses',json=ADDRESS).status_code==200
    assert web.post('/api/me/addresses',json=ADDRESS).status_code==422


def test_concurrent_address_deletion_cannot_leave_a_dangling_default(web, monkeypatch):
    account = checkout_customer(web)
    other = TestClient(app, cookies=web.cookies)
    collection_type = type(db.users)
    update_one = collection_type.update_one
    removed = []

    def update_and_interleave_deletion(collection, query, update, **kwargs):
        result = update_one(collection, query, update, **kwargs)
        if collection == db.users and query.get('id') == account['id'] and 'addresses.9' in query:
            address_id = db.users.find_one({'id': account['id']})['addresses'][0]['id']
            assert other.delete(f'/api/me/addresses/{address_id}').status_code == 200
            removed.append(address_id)
        return result

    with monkeypatch.context() as patch:
        patch.setattr(collection_type, 'update_one', update_and_interleave_deletion)
        saved = web.post('/api/me/addresses', json=ADDRESS)

    assert saved.status_code == 200, saved.text
    assert removed == [saved.json()['id']]
    profile = web.get('/api/me').json()
    assert profile['addresses'] == []
    assert 'default_address_id' not in profile

    db.users.update_one({'id': account['id']}, {'$set': {'default_address_id': saved.json()['id']}})
    address_with_dollar_prefix = {**ADDRESS, 'address': '$ابتدای آدرس آزمایشی، پلاک ۱۰'}
    next_address = web.post('/api/me/addresses', json=address_with_dollar_prefix)
    assert next_address.status_code == 200
    profile = web.get('/api/me').json()
    assert profile['default_address_id'] == next_address.json()['id']
    assert profile['addresses'] == [next_address.json()]
    assert profile['addresses'][0]['address'] == address_with_dollar_prefix['address']


@pytest.mark.parametrize('provider_status',[200,201])
def test_farazsms_delivery_normalization_and_no_code_leak(web,monkeypatch,provider_status):
    import httpx
    import backend.main as main
    manager = TestClient(app)
    admin(manager)
    set_sms_patterns(manager, otp='approved-pattern')
    monkeypatch.setattr(config,'sms_provider','farazsms')
    monkeypatch.setattr(config,'farazsms_api_key','private-sms-key')
    monkeypatch.setattr(config,'farazsms_line_number','90008361')
    monkeypatch.setattr(config,'farazsms_otp_variable','verification_code')
    monkeypatch.setattr(main.secrets,'randbelow',lambda _:123)
    calls=[]
    def send(url,**options):
        calls.append((url, options))
        return httpx.Response(provider_status,json={'status':'success','data':12345,'message':'accepted'},request=httpx.Request('POST',url))
    monkeypatch.setattr(httpx,'post',send)
    response=web.post('/api/auth/otp',json={'phone':'+۹۸۹۱۲۱۱۱۲۲۲۲'})
    assert response.status_code==200,response.text
    assert 'development_code' not in response.json()
    assert response.json()['expires_in']==120
    assert calls[0][0]=='https://api.iranpayamak.com/ws/v1/sms/pattern'
    assert calls[0][1]['headers']=={'Api-Key':'private-sms-key','Accept':'application/json'}
    assert calls[0][1]['json']=={'code':'approved-pattern','recipient':'09121112222','attributes':{'verification_code':'000123'},'line_number':'90008361','number_format':'english'}
    assert calls[0][1]['timeout']==15
    assert 'private-sms-key' not in response.text and '000123' not in response.text
    assert web.post('/api/auth/otp',json={'phone':'09121112222'}).status_code==429
    assert len(calls)==1
    code=calls[0][1]['json']['attributes']['verification_code']
    stored=db.otps.find_one({'phone':'09121112222'})
    assert stored['hash']!=code and 'code' not in stored
    assert web.post('/api/auth/verify',json={'phone':'09121112222','code':code.translate(str.maketrans('0123456789','۰۱۲۳۴۵۶۷۸۹'))}).status_code==200
    assert web.post('/api/auth/verify',json={'phone':'09121112222','code':code}).status_code==400
    set_sms_patterns(manager, otp='updated-otp-pattern')
    assert web.post('/api/auth/otp', json={'phone': '09121112223'}).status_code == 200
    assert calls[-1][1]['json']['code'] == 'updated-otp-pattern'


def test_missing_live_otp_pattern_does_not_send_or_create_code(web, monkeypatch):
    import httpx
    monkeypatch.setattr(config, 'sms_provider', 'farazsms')
    monkeypatch.setenv('FARAZSMS_PATTERN_CODE', 'ignored-legacy-code')

    def unexpected_request(*args, **kwargs):
        pytest.fail('A missing panel pattern must not call the SMS provider')

    monkeypatch.setattr(httpx, 'post', unexpected_request)
    response = web.post('/api/auth/otp', json={'phone': '09121112222'})
    assert response.status_code == 503
    assert 'development_code' not in response.json()
    assert db.otps.count_documents({}) == 0


@pytest.mark.parametrize('failure',['business','http','timeout','invalid-json','unexpected-body'])
def test_farazsms_failure_removes_code_without_leaking_details(web,monkeypatch,failure):
    import httpx
    manager = TestClient(app)
    admin(manager)
    set_sms_patterns(manager, otp='approved-pattern')
    monkeypatch.setattr(config,'sms_provider','farazsms')
    def failed(url,**options):
        if failure=='timeout':raise httpx.ReadTimeout('private-provider-details')
        request=httpx.Request('POST',url)
        if failure=='invalid-json':return httpx.Response(200,text='private-provider-details',request=request)
        if failure=='unexpected-body':return httpx.Response(200,json=[],request=request)
        return httpx.Response(401 if failure=='http' else 200,json={'status':'error','message':'private-provider-details'},request=request)
    monkeypatch.setattr(httpx,'post',failed)
    response=web.post('/api/auth/otp',json={'phone':'09121112222'})
    assert response.status_code==502
    assert 'private-provider-details' not in response.text and 'development_code' not in response.text
    assert db.otps.count_documents({})==0


def test_concurrent_otp_resend_is_atomic(web):
    with ThreadPoolExecutor(max_workers=3) as pool:
        results=list(pool.map(lambda _:web.post('/api/auth/otp',json={'phone':'09121112222'}).status_code,range(3)))
    assert results.count(200)==1 and results.count(429)==2


@pytest.mark.parametrize(('field','value'),[
    ('farazsms_api_key',''),('farazsms_line_number',''),
    ('farazsms_line_number','+9890008361'),('farazsms_otp_variable',''),('farazsms_otp_variable','bad variable'),
])
def test_farazsms_requires_complete_valid_configuration(field,value):
    from backend.config import Settings
    settings=Settings(sms_provider='farazsms',farazsms_api_key='test-key')
    setattr(settings,field,value)
    with pytest.raises(RuntimeError,match='FARAZSMS'):settings.validate_deployment()


def test_iranpayamak_provider_name_uses_farazsms_configuration(monkeypatch):
    from backend.config import Settings
    monkeypatch.setenv('FARAZSMS_PATTERN_CODE', 'ignored-legacy-code')
    monkeypatch.setenv('FARAZSMS_ORDER_PAID_PATTERN_CODE', 'ignored-legacy-order-code')
    settings=Settings(sms_provider='iranpayamak',farazsms_api_key='test-key')
    assert settings.sms_provider=='farazsms'
    settings.validate_deployment()
    assert 'farazsms_pattern_code' not in settings.model_dump()
    assert 'farazsms_order_paid_pattern_code' not in settings.model_dump()


def test_otp_expiry_is_enforced(web):
    result=web.post('/api/auth/otp',json={'phone':'09121112222'}).json()
    db.otps.update_one({'phone':'09121112222'},{'$set':{'expires_at':now()-timedelta(seconds=1)}})
    assert web.post('/api/auth/verify',json={'phone':'09121112222','code':result['development_code']}).status_code==400


def test_gateway_failure_retry_creates_new_authority_and_live_host(web,monkeypatch):
    import httpx
    monkeypatch.setattr(config,'payment_provider','zarinpal')
    monkeypatch.setattr(config,'zarinpal_sandbox',False)
    checkout_customer(web);order=web.post('/api/orders',json=payload()).json();oid=order['id'];requests=[]
    def gateway(url,**kwargs):
        assert url.startswith('https://payment.zarinpal.com/pg/v4/payment/')
        if '/inquiry.' not in url:assert kwargs['json']['amount']==1850000
        if '/request.' in url:
            requests.append(kwargs['json']);body={'data':{'code':100,'authority':'AUTH'+str(len(requests))}}
        elif '/inquiry.' in url:body={'data':{'code':100,'status':'FAILED'}}
        else:body={'data':{},'errors':{'code':-51}}
        return httpx.Response(200,json=body,request=httpx.Request('POST',url))
    monkeypatch.setattr(httpx,'post',gateway)
    first=web.post(f'/api/orders/{oid}/pay');assert first.status_code==200
    assert first.json()['url']=='https://www.zarinpal.com/pg/StartPay/AUTH1'
    assert requests[0]['callback_url']==config.api_public_url+f'/api/payments/callback/{oid}'
    web.get(f'/api/payments/callback/{oid}?Authority=AUTH1&Status=NOK',follow_redirects=False)
    result=web.get('/api/orders/'+oid).json();assert result['status']=='pending' and result['payment']['retryable']

    with monkeypatch.context() as patch:
        attempts = []

        def disconnected(url, **kwargs):
            attempts.append(url)
            raise httpx.ReadTimeout('Gateway unavailable')

        patch.setattr(httpx, 'post', disconnected)
        repeated = web.get(f'/api/payments/callback/{oid}?Authority=AUTH1&Status=NOK', follow_redirects=False)
        assert repeated.status_code == 303 and repeated.headers['location'].endswith('?payment=cancelled')
        rechecked = web.post(f'/api/orders/{oid}/verify-payment').json()
        assert rechecked['status'] == 'pending' and rechecked['payment']['retryable']
        assert attempts == []

    assert web.post(f'/api/orders/{oid}/pay').json()['url'].endswith('AUTH2')
    assert len(requests)==2
    assert web.get(f'/api/payments/callback/{oid}?Authority=AUTH1&Status=OK',follow_redirects=False).status_code==404


def test_expired_bank_payment_is_checked_even_without_callback(web,monkeypatch):
    import httpx
    from backend.main import reconcile_payments
    monkeypatch.setattr(config,'payment_provider','zarinpal')
    checkout_customer(web);order=web.post('/api/orders',json=payload()).json();oid=order['id']
    db.orders.update_one({'id':oid},{'$set':{'payment':{'provider':'zarinpal','authority':'LATE-AUTH','url':'https://sandbox.zarinpal.com'},'expires_at':now()-timedelta(minutes=1)}})
    expire_orders()
    assert db.orders.find_one({'id':oid})['status']=='pending'
    assert db.products.find_one({'id':'test-product'})['stock']==2
    def gateway(url,**kwargs):return httpx.Response(200,json={'data':{'code':100,'ref_id':876543}},request=httpx.Request('POST',url))
    monkeypatch.setattr(httpx,'post',gateway);reconcile_payments()
    assert db.orders.find_one({'id':oid})['status']=='paid'
    assert db.products.find_one({'id':'test-product'})['stock']==2


def test_unsuccessful_expired_payment_restores_inventory_after_verification(web,monkeypatch):
    import httpx
    from backend.main import reconcile_payments
    monkeypatch.setattr(config,'payment_provider','zarinpal')
    checkout_customer(web);order=web.post('/api/orders',json=payload(coupon='TEST10')).json();oid=order['id']
    db.orders.update_one({'id':oid},{'$set':{'payment':{'provider':'zarinpal','authority':'UNPAID','url':'https://sandbox.zarinpal.com'},'expires_at':now()-timedelta(minutes=1)}})
    def gateway(url,**kwargs):
        body={'data':{'code':100,'status':'FAILED'}} if '/inquiry.' in url else {'errors':{'code':-51}}
        return httpx.Response(200,json=body,request=httpx.Request('POST',url))
    monkeypatch.setattr(httpx,'post',gateway);reconcile_payments();expire_orders();expire_orders()
    assert db.orders.find_one({'id':oid})['status']=='expired'
    assert db.products.find_one({'id':'test-product'})['stock']==3
    assert db.coupons.find_one({'code':'TEST10'})['used']==0


@pytest.mark.parametrize('gateway_state',['IN_BANK','PAID','UNKNOWN'])
def test_unfinished_bank_payment_cannot_be_retried_or_cancelled(web,monkeypatch,gateway_state):
    import httpx
    monkeypatch.setattr(config,'payment_provider','zarinpal')
    checkout_customer(web);order=web.post('/api/orders',json=payload(coupon='TEST10')).json();oid=order['id']
    db.orders.update_one({'id':oid},{'$set':{'payment':{'provider':'zarinpal','authority':'ACTIVE','url':'https://sandbox.zarinpal.com'}}})
    def gateway(url,**kwargs):
        body={'data':{'code':100,'status':gateway_state}} if '/inquiry.' in url else {'errors':{'code':-51}}
        return httpx.Response(200,json=body,request=httpx.Request('POST',url))
    monkeypatch.setattr(httpx,'post',gateway)
    # Even a forged NOK callback must not permit a second bank charge.
    result=web.get(f'/api/payments/callback/{oid}?Authority=ACTIVE&Status=NOK',follow_redirects=False)
    assert result.status_code==303
    assert web.get('/api/orders/'+oid).json()['status']=='verifying'
    assert web.post(f'/api/orders/{oid}/pay').status_code==409
    assert web.post(f'/api/orders/{oid}/cancel').status_code==409
    expire_orders()
    assert db.products.find_one({'id':'test-product'})['stock']==2
    assert db.coupons.find_one({'code':'TEST10'})['used']==1


def test_failed_request_and_crashed_starter_can_be_retried(web,monkeypatch):
    import httpx
    from backend.main import reconcile_payments
    monkeypatch.setattr(config,'payment_provider','zarinpal')
    checkout_customer(web);order=web.post('/api/orders',json=payload()).json();oid=order['id']
    def fail(*args,**kwargs):raise httpx.ReadTimeout('unavailable')
    monkeypatch.setattr(httpx,'post',fail)
    assert web.post(f'/api/orders/{oid}/pay').status_code==502
    assert web.get('/api/orders/'+oid).json()['status']=='pending'
    db.orders.update_one({'id':oid},{'$set':{'status':'starting','payment_started_at':now()-timedelta(minutes=2)}})
    reconcile_payments()
    assert web.get('/api/orders/'+oid).json()['status']=='pending'


def test_manual_payment_verification_checks_ownership_and_does_not_expose_secrets(web,monkeypatch):
    import httpx
    monkeypatch.setattr(config,'payment_provider','zarinpal')
    monkeypatch.setattr(config,'zarinpal_merchant_id','secret-merchant')
    checkout_customer(web);order=web.post('/api/orders',json=payload()).json();oid=order['id']
    db.orders.update_one({'id':oid},{'$set':{'payment':{'provider':'zarinpal','authority':'AUTH','url':'https://sandbox.zarinpal.com'}}})
    other=TestClient(app);login(other,'09123334444')
    assert other.post(f'/api/orders/{oid}/verify-payment').status_code==404
    def success(url,**kwargs):return httpx.Response(200,json={'data':{'code':101,'ref_id':777}},request=httpx.Request('POST',url))
    monkeypatch.setattr(httpx,'post',success)
    response=web.post(f'/api/orders/{oid}/verify-payment')
    assert response.json()['status']=='paid' and response.json()['payment']['ref_id']=='777'
    assert 'secret-merchant' not in response.text


def test_admin_integration_status_and_live_validation(web,monkeypatch):
    assert web.get('/api/admin/integrations').status_code==401
    login(web);assert web.get('/api/admin/integrations').status_code==403
    admin(web)
    monkeypatch.setattr(config,'sms_provider','farazsms')
    monkeypatch.setattr(config,'farazsms_api_key','hidden-api-key')
    monkeypatch.setattr(config,'zarinpal_merchant_id','hidden-merchant')
    assert web.get('/api/admin/integrations').json()['sms'] == {
        'provider': 'farazsms', 'configured': False, 'live': False, 'template': '',
    }
    set_sms_patterns(web, otp='approved-pattern')
    response=web.get('/api/admin/integrations');data=response.json()
    assert response.status_code==200 and not data['ready_for_live']
    assert data['sms']=={'provider':'farazsms','configured':True,'live':True,'template':'approved-pattern'}
    assert 'hidden-api-key' not in response.text and 'hidden-merchant' not in response.text
    assert 'hidden-api-key' not in web.get('/api/store').text
    from backend.config import Settings
    settings=Settings(app_env='production',app_origin='https://store.example',api_public_url='https://store.example',seed_demo=False,
        sms_provider='farazsms',farazsms_api_key='test',payment_provider='zarinpal',zarinpal_merchant_id='test',zarinpal_sandbox=True)
    with pytest.raises(RuntimeError,match='SANDBOX'):settings.validate_deployment()
    settings.zarinpal_sandbox=False;settings.validate_deployment()
    settings.api_public_url='http://store.example'
    with pytest.raises(RuntimeError,match='HTTPS'):settings.validate_deployment()


def test_shipment_report_draft_publish_and_private_pdf_access(web):
    from urllib.parse import quote

    admin(web)
    file=web.post('/api/admin/media',files={'file':('dispatch.pdf',b'%PDF-1.4\nSynthetic shipment report','application/pdf')}).json()
    body={'title':'گزارش آزمایشی ارسال','date':'2026-11-02','media_id':file['id'],'published':False}
    assert web.post('/api/admin/shipment-reports', json={**body, 'title': '   '}).status_code == 422
    response = web.post('/api/admin/shipment-reports', json={**body, 'title': '  ' + body['title'] + '  '})
    assert response.status_code == 201 and response.json()['title'] == body['title'], response.text
    rid=response.json()['id']
    web.post('/api/auth/logout')
    assert web.get('/api/shipment-reports').json()==[]
    draft = web.get(f'/api/shipment-reports/{rid}/download')
    assert draft.status_code == 404 and draft.headers['cache-control'] == 'no-store'
    assert web.get(file['url']).status_code==401
    assert web.get('/api/admin/shipment-reports').status_code==401
    admin(web)
    assert web.put('/api/admin/shipment-reports/'+rid,json={**body,'published':True}).status_code==200
    web.post('/api/auth/logout')
    reports = web.get('/api/shipment-reports')
    assert reports.json()[0]['id'] == rid and reports.headers['cache-control'] == 'no-store'
    downloaded=web.get(f'/api/shipment-reports/{rid}/download')
    assert downloaded.status_code==200 and downloaded.content.startswith(b'%PDF')
    assert downloaded.headers['cache-control'] == 'no-store'
    assert downloaded.headers['content-disposition'] == (
        'attachment; filename="shipment-report.pdf"; filename*=UTF-8\'\'' + quote(body['title'] + '.pdf', safe='')
    )
    assert web.get(file['url']).status_code==401
    admin(web)
    assert web.put('/api/admin/shipment-reports/'+rid,json=body).status_code==200
    web.post('/api/auth/logout')
    assert web.get(f'/api/shipment-reports/{rid}/download').status_code==404


def test_admin_catalogue_coupon_and_store_changes_reach_the_storefront(web):
    admin(web)
    category=web.post('/api/admin/categories',json={'name':'کالکشن تست','slug':'test-collection','image':''})
    assert category.status_code==201,category.text
    cid=category.json()['id']
    assert web.put('/api/admin/categories/'+cid,json={'name':'کالکشن جدید','image':''}).status_code==200
    body={**PRODUCT,'slug':'new-test-product','sku':'TEST-NEW','category_id':cid,'images':['/media/test.webp']}
    created=web.post('/api/admin/products',json=body)
    assert created.status_code==201,created.text
    product=created.json();pid=product['id']
    assert web.get('/api/products?category='+cid).json()['total']==1
    assert web.delete('/api/admin/categories/'+cid).status_code==409
    product['price']=110000
    assert web.put('/api/admin/products/'+pid,json=product).status_code==200
    assert web.get('/api/products/new-test-product').json()['price']==110000

    coupon={'code':'new20','percent':20,'min_total':0,'max_discount':50000,'usage_limit':3,'active':True}
    created_coupon=web.post('/api/admin/coupons',json=coupon)
    assert created_coupon.status_code==201,created_coupon.text
    coupon_id=created_coupon.json()['id']
    assert created_coupon.json()['code']=='NEW20'
    assert web.post('/api/cart/quote',json=payload(coupon='NEW20')).json()['discount']==20000
    assert web.put('/api/admin/coupons/'+coupon_id,json={**coupon,'active':False}).status_code==200
    assert web.post('/api/cart/quote',json=payload(coupon='NEW20')).status_code==422

    settings=web.get('/api/store').json()
    updated=web.put('/api/admin/settings',json={**settings,'announcement':'خبر آزمایشی','shipping_fee':99000})
    assert updated.status_code==200,updated.text
    assert web.get('/api/store').json()['announcement']=='خبر آزمایشی'
    assert web.post('/api/cart/quote',json=payload()).json()['shipping']==99000
    # Move the product before removing its category; archived products retain history.
    product=web.get('/api/admin/products/'+pid).json();product['category_id']='test-category'
    assert web.put('/api/admin/products/'+pid,json=product).status_code==200
    assert web.delete('/api/admin/categories/'+cid).status_code==200
    assert web.delete('/api/admin/products/'+pid).status_code==200
    assert web.get('/api/products/new-test-product').status_code==404


def test_coupon_cannot_be_renamed_during_checkout_reservation(web, monkeypatch):
    checkout_customer(web)
    manager = TestClient(app)
    admin(manager)
    coupon = db.coupons.find_one({'id': 'test-coupon'}, {'_id': 0})
    url = f"/api/admin/coupons/{coupon['id']}"
    collection_type = type(db.coupons)
    find_one = collection_type.find_one
    reserved_orders = []

    def find_and_reserve(collection, query, *args, **kwargs):
        row = find_one(collection, query, *args, **kwargs)
        if collection == db.coupons and query == {'id': coupon['id']} and not reserved_orders:
            order = web.post('/api/orders', json=payload(coupon=coupon['code']))
            assert order.status_code == 201, order.text
            reserved_orders.append(order.json())
        return row

    renamed = {**coupon, 'code': 'NEWCODE'}
    with monkeypatch.context() as patch:
        patch.setattr(collection_type, 'find_one', find_and_reserve)
        result = manager.put(url, json=renamed)

    assert len(reserved_orders) == 1
    assert result.status_code == 409
    disabled = manager.put(url, json={**coupon, 'active': False})
    assert disabled.status_code == 200
    assert disabled.json()['code'] == coupon['code'] and disabled.json()['used'] == 1
    assert web.post(f"/api/orders/{reserved_orders[0]['id']}/cancel").status_code == 200
    assert db.coupons.find_one({'id': coupon['id']})['used'] == 0
    result = manager.put(url, json=renamed)
    assert result.status_code == 200
    assert result.json()['code'] == 'NEWCODE'


@pytest.mark.parametrize('operation', ['create', 'move'])
def test_category_appends_to_siblings_after_deletion_leaves_a_gap(web, operation):
    admin(web)
    endpoint = '/api/admin/categories'

    def create(name, slug, parent=None):
        result = web.post(endpoint, json={'name': name, 'slug': f'{operation}-{slug}', 'parent_id': parent})
        assert result.status_code == 201, result.text
        return result.json()['id']

    parent = create('Apparel', 'apparel')
    removed = create('First', 'first', parent)
    second = create('Second', 'second', parent)
    last = create('Zippers', 'zippers', parent)
    assert web.delete(f'{endpoint}/{removed}').status_code == 200
    if operation == 'create':
        added = create('Accessories', 'accessories', parent)
    else:
        added = create('Accessories', 'accessories')
        result = web.put(f'{endpoint}/{added}', json={'parent_id': parent})
        assert result.status_code == 200, result.text

    siblings = web.get(f'{endpoint}/{parent}/children').json()
    assert [category['id'] for category in siblings] == [second, last, added]


def test_category_update_keeps_required_values_and_repairs_legacy_missing_name(web):
    from backend.database import migrate_category_documents

    admin(web)
    endpoint = '/api/admin/categories'
    category = web.post(endpoint, json={'name': 'Winter', 'slug': 'legacy-winter-category'}).json()
    path = f"{endpoint}/{category['id']}"
    for field in ('name', 'is_active'):
        assert web.put(path, json={field: None}).status_code == 422
    unchanged = web.get(path).json()
    assert unchanged['name'] == 'Winter' and unchanged['is_active'] is True

    db.categories.update_one({'id': category['id']}, {'$set': {'name': None, 'is_active': False}})
    migrate_category_documents()
    repaired = web.get(path).json()
    assert repaired['name'] == category['slug'] and repaired['is_active'] is False
    assert repaired['id'] == category['id']


def test_product_image_edit_keeps_media_and_historical_receipt(web):
    checkout_customer(web)
    order = web.post('/api/orders', json=payload()).json()
    manager = TestClient(app)
    admin(manager)
    url = '/api/admin/products/test-product'
    product = manager.get(url).json()
    assert manager.put(url, json={**product, 'images': ['/media/zarrin-pendant.webp']}).status_code == 200
    assert web.get('/api/products/test-product').json()['images'] == ['/media/zarrin-pendant.webp']
    assert web.get(f"/api/orders/{order['id']}").json()['items'][0]['image'] == PRODUCT['images'][0]

def test_store_location_coordinates_round_trip_and_validate_as_a_pair(web):
    admin(web)
    original=web.get('/api/store').json()
    try:
        updated=web.put('/api/admin/settings',json={
            **original,
            'map_latitude':35.6892,
            'map_longitude':51.3890,
            'map_url':'https://www.openstreetmap.org/?mlat=35.6892&mlon=51.389#map=17/35.6892/51.3890',
        })
        assert updated.status_code==200,updated.text
        assert updated.json()['map_latitude']==35.6892
        assert updated.json()['map_longitude']==51.3890
        contact=web.get('/api/contact').json()['contact_info']
        assert contact['map_latitude']==35.6892
        assert contact['map_longitude']==51.3890

        legacy=web.put('/api/admin/settings',json={
            **updated.json(),
            'map_latitude':None,
            'map_longitude':None,
            'map_url':'https://maps.google.com/?q=35.6892,51.389',
        })
        assert legacy.status_code==200,legacy.text
        legacy_contact=web.get('/api/contact').json()['contact_info']
        assert legacy_contact['map_url']=='https://maps.google.com/?q=35.6892,51.389'
        assert legacy_contact['map_latitude'] is None

        missing_longitude=web.put('/api/admin/settings',json={
            **updated.json(), 'map_longitude':None,
        })
        assert missing_longitude.status_code==422
        invalid_latitude=web.put('/api/admin/settings',json={
            **updated.json(), 'map_latitude':91,
        })
        assert invalid_latitude.status_code==422
        invalid_longitude=web.put('/api/admin/settings',json={
            **updated.json(), 'map_longitude':181,
        })
        assert invalid_longitude.status_code==422
    finally:
        restored=web.put('/api/admin/settings',json=original)
        assert restored.status_code==200,restored.text


def test_karat_price_and_stock_filters_use_the_retail_model(web):
    db.products.insert_many([
        {**PRODUCT, 'id': 'other-karat', 'slug': 'other-karat', 'sku': 'K22', 'karat': 22},
        {**PRODUCT, 'id': 'sold-out', 'slug': 'sold-out', 'sku': 'OUT', 'stock': 0},
    ])
    filters = {'karat': 18, 'in_stock': 'true', 'min_price': 99000, 'max_price': 100000}
    result = web.get('/api/products', params=filters).json()
    assert [item['id'] for item in result['items']] == [PRODUCT['id']]
    assert web.get('/api/catalogue/filters').json() == {'karats': [18, 22]}
    old_request = {'items': [{'product_id': PRODUCT['id'], 'pack_id': 'old', 'quantity': 1}]}
    assert web.post('/api/cart/quote', json=old_request).status_code == 422

def test_private_order_support_reply_and_close_workflow(web):
    assert web.get('/api/me/tickets').status_code==401
    checkout_customer(web)
    order=web.post('/api/orders',json=payload()).json();oid=order['id']
    web.post(f'/api/orders/{oid}/pay');web.post(f'/api/payments/development/{oid}')
    body={'kind':'order','order_id':oid,'subject':'پیگیری سفارش','message':'لطفاً وضعیت سفارش من را بررسی کنید.'}
    result=web.post('/api/me/tickets',json=body)
    assert result.status_code==201,result.text
    ticket=result.json();tid=ticket['id']
    assert ticket['status']=='open' and ticket['order_number']==order['number']
    assert result.headers['cache-control']=='no-store'
    db.tickets.update_one({'id':tid},{'$set':{'kind':'return'}})
    summary = web.get('/api/me/tickets').json()[0]
    assert summary['kind']=='order' and 'messages' not in summary
    other=TestClient(app);login(other,'09123334444')
    assert other.get('/api/me/tickets/'+tid).status_code==404
    assert other.post('/api/me/tickets/'+tid+'/messages',json={'message':'دسترسی غیرمجاز'}).status_code==404
    assert other.get('/api/me/tickets').json()==[]
    assert web.get('/api/admin/tickets').status_code==403
    admin(other)
    listed=other.get('/api/admin/tickets?status=open&kind=order').json()
    assert len(listed)==1 and listed[0]['kind']=='order'
    result=other.post('/api/admin/tickets/'+tid+'/messages',json={'message':'درخواست بررسی می‌شود؛ لطفاً برچسب را نگه دارید.'})
    assert result.json()['status']=='answered' and result.json()['kind']=='order'
    customer_thread=web.get('/api/me/tickets/'+tid).json()
    assert customer_thread['kind']=='order' and customer_thread['messages'][-1]['author']=='admin'
    assert web.post('/api/me/tickets/'+tid+'/messages',json={'message':'برچسب و بسته‌بندی موجود است.'}).json()['status']=='open'
    assert other.patch('/api/admin/tickets/'+tid,json={'status':'closed'}).json()['status']=='closed'
    assert web.post('/api/me/tickets/'+tid+'/messages',json={'message':'پیام پس از بسته شدن'}).status_code==409
    assert other.patch('/api/admin/tickets/'+tid,json={'status':'open'}).status_code==200
    assert other.post('/api/admin/tickets/'+tid+'/messages',json={'message':'گفتگو بازگشایی شد.'}).status_code==200
    assert db.orders.find_one({'id':oid})['status']=='paid'
    assert db.tickets.find_one({'id':tid})['kind']=='return'


def test_support_validates_order_ownership_and_rejects_retired_ticket_types(web):
    checkout_customer(web);oid=web.post('/api/orders',json=payload()).json()['id']
    body={'kind':'order','order_id':oid,'subject':'درخواست پیگیری','message':'برای پیگیری وضعیت سفارش راهنمایی می‌خواهم.'}
    for retired_kind in ('return', 'exchange'):
        assert web.post('/api/me/tickets',json={**body,'kind':retired_kind}).status_code==422
    assert web.post('/api/me/tickets',json={**body,'order_id':''}).status_code==422
    assert web.post('/api/me/tickets',json={**body,'order_id':'missing'}).status_code==404
    assert web.post('/api/me/tickets',json={**body,'subject':'     '}).status_code==422
    other=TestClient(app);login(other,'09123334444')
    assert other.post('/api/me/tickets',json=body).status_code==404
    assert other.post('/api/me/tickets',json={**body,'kind':'question','order_id':''}).status_code==201
    assert web.post('/api/me/tickets',json=body).status_code==201


def test_support_conversation_message_cap_is_atomic(web):
    login(web)
    ticket=web.post('/api/me/tickets',json={'kind':'question','subject':'راهنمای انتخاب سایز','message':'برای انتخاب سایز راهنمایی می‌خواهم.'}).json();tid=ticket['id']
    db.tickets.update_one({'id':tid},{'$set':{'messages':[ticket['messages'][0]]*99}})
    with ThreadPoolExecutor(max_workers=4) as pool:
        results=list(pool.map(lambda _:web.post('/api/me/tickets/'+tid+'/messages',json={'message':'پیام آزمایشی'}).status_code,range(4)))
    assert results.count(200)==1 and results.count(409)==3
    assert len(db.tickets.find_one({'id':tid})['messages'])==100


def test_verified_buyer_review_moderation_and_editing(web):
    assert web.put('/api/products/test-product/review',json={'rating':5,'message':'کیفیت و اندازه مناسبی دارد.'}).status_code==401
    login(web);web.patch('/api/me',json={'name':'خریدار آزمایشی'})
    body={'rating':5,'message':'کیفیت و اندازه مناسبی دارد.'}
    assert web.put('/api/products/test-product/review',json=body).status_code==403
    oid=web.post('/api/orders',json=payload()).json()['id']
    db.orders.update_one({'id':oid},{'$set':{'status':'delivered'}})
    assert web.get('/api/me/reviews/test-product').json()['can_review']
    saved=web.put('/api/products/test-product/review',json=body)
    assert saved.status_code==200 and saved.json()['status']=='pending'
    rid=saved.json()['id']
    assert web.get('/api/products/test-product/reviews').json()['count']==0
    assert web.get('/api/admin/reviews').status_code==403
    other=TestClient(app);login(other,'09123334444')
    assert other.get('/api/me/reviews/test-product').json()['review'] is None
    assert other.put('/api/products/test-product/review',json=body).status_code==403
    admin(other)
    assert len(other.get('/api/admin/reviews?status=pending').json())==1
    assert other.patch('/api/admin/reviews/'+rid,json={'status':'approved','revision':saved.json()['revision']}).status_code==200
    public=web.get('/api/products/test-product/reviews').json()
    assert public['count']==1 and public['average']==5
    assert public['items'][0]['name']=='خریدار'
    assert not any(key in public['items'][0] for key in ['user_id','phone','order_id'])
    published = web.get('/api/me/reviews/test-product').json()['review']
    repeated = web.put('/api/products/test-product/review', json={**body, 'message': '  ' + body['message'] + '  '})
    assert repeated.json() == published
    assert web.get('/api/products/test-product/reviews').json()['count'] == 1
    edited=web.put('/api/products/test-product/review',json={**body,'rating':4,'message':'$کیفیت و اندازه مناسبی دارد.'})
    assert edited.json()['message'] == '$کیفیت و اندازه مناسبی دارد.'
    assert edited.json()['id']==rid and edited.json()['status']=='pending'
    assert db.reviews.count_documents({})==1
    assert web.get('/api/products/test-product/reviews').json()['count']==0
    assert other.patch('/api/admin/reviews/'+rid,json={'status':'approved','revision':saved.json()['revision']}).status_code==409
    assert web.get('/api/me/reviews/test-product').json()['review']['status']=='pending'
    assert other.patch('/api/admin/reviews/'+rid,json={'status':'rejected','revision':edited.json()['revision']}).status_code==200
    assert web.get('/api/me/reviews/test-product').json()['review']['status']=='rejected'
    assert web.put('/api/products/test-product/review',json={**body,'rating':6}).status_code==422


def test_admin_cannot_log_in_via_customer_otp_and_sessions_expire(web):
    code=web.post('/api/auth/otp',json={'phone':config.admin_phone}).json()['development_code']
    assert web.post('/api/auth/verify',json={'phone':config.admin_phone,'code':code}).status_code==403
    assert web.get('/api/admin/products').status_code==401
    login(web)
    db.sessions.update_many({}, {'$set':{'expires_at':now()-timedelta(seconds=1)}})
    assert web.get('/api/me').status_code==401
    assert web.get('/api/orders').status_code==401
    assert web.get('/api/me/tickets').status_code==401


def test_customer_order_pagination_search_counts_and_privacy(web):
    user=checkout_customer(web)
    base=web.post('/api/orders',json=payload()).json()
    db.orders.delete_many({})
    rows=[]
    states=['delivered','pending','processing','starting','verifying']
    for i in range(125):
        rows.append({**base,'id':f'history-{i:03}','number':f'VG-HISTORY-{i:03}','idempotency_key':str(uuid4()),
            'status':states[i%5],'created_at':now()-timedelta(minutes=i),'expires_at':now()+timedelta(days=1),
            'tracking_code':'POST-۱۲٤' if i == 124 else f'POST-{i:03}'})
    db.orders.insert_many(rows)
    db.orders.insert_one({**{k:v for k,v in rows[-1].items() if k!='_id'},'id':'foreign-order','number':'VG-PRIVATE','idempotency_key':str(uuid4()),'user_id':'another-user'})
    first=web.get('/api/orders?page=1&limit=10').json()
    assert first['total']==125 and first['pages']==13 and len(first['items'])==10
    assert first['counts']=={state:25 for state in states}
    last=web.get('/api/orders?page=13&limit=10').json()
    assert len(last['items'])==5 and last['items'][-1]['id']=='history-124'
    assert all(o['user_id']==user['id'] for o in last['items'])
    stale = web.get('/api/orders?page=99&limit=10&status=active').json()
    assert (stale['page'], stale['pages'], stale['total']) == (3, 3, 25)
    assert [item['id'] for item in stale['items']] == [f'history-{i:03}' for i in range(102, 125, 5)]
    for code in ('POST-124', 'POST-۱۲۴', 'POST-١٢٤'):
        found = web.get('/api/orders', params={'page': 1, 'q': code})
        assert [item['id'] for item in found.json()['items']] == ['history-124']
    assert web.get('/api/orders?page=1&q=VG-PRIVATE').json()['total']==0
    assert web.get('/api/orders?page=1&status=pending').json()['total']==75
    assert web.get('/api/orders?page=1&status=active').json()['total']==25
    assert web.get('/api/orders?page=1&q=%5B').json()['total']==0
    assert web.get('/api/orders?page=0').status_code==422
    assert web.get('/api/orders?page=1&limit=101').status_code==422
    assert web.get('/api/orders?page=1&status=invalid').status_code==422
    assert len(web.get('/api/orders').json())==100  # Legacy callers keep their array contract.


def test_admin_search_reaches_orders_beyond_the_old_500_limit(web):
    checkout_customer(web)
    base=web.post('/api/orders',json=payload()).json()
    db.orders.delete_many({})
    db.orders.insert_many([{**base,'id':f'admin-history-{i:03}','number':f'VG-ARCHIVE-{i:03}',
        'idempotency_key':str(uuid4()),'created_at':now()-timedelta(minutes=i),'status':'delivered',
        'tracking_code':f'POST-{i:03}'} for i in range(605)])
    assert web.get('/api/admin/orders?page=1').status_code==403
    admin(web)
    page=web.get('/api/admin/orders?page=31&limit=20').json()
    assert page['total']==605 and page['pages']==31 and len(page['items'])==5
    assert page['items'][-1]['id']=='admin-history-604'
    assert web.get('/api/admin/orders?page=1&q=archive-۶۰۴').json()['items'][0]['id']=='admin-history-604'
    assert web.get('/api/admin/orders?page=1&q=POST-604&status=delivered').json()['total']==1
    assert web.get('/api/admin/orders?page=1&q='+ADDRESS['name']).json()['total']==605
    assert web.get('/api/admin/orders?page=1&q=%5B').json()['total']==0
    assert web.get('/api/admin/orders?page=1&status=invalid').status_code==422


def test_address_rejects_blank_recipient_and_location(web):
    login(web)
    for field in ['name','province','city','address']:
        assert web.post('/api/me/addresses',json={**ADDRESS,field:' '*20}).status_code==422
    saved=web.post('/api/me/addresses',json={k:'  '+v+'  ' for k,v in ADDRESS.items()})
    assert saved.status_code==200,saved.text
    assert all(saved.json()[k]==v for k,v in ADDRESS.items())


@pytest.mark.parametrize('collection,endpoint,field', [
    ('products','products','sku'),('users','customers','email'),('tickets','tickets','subject'),
    ('reviews','reviews','message'),('media','media','name'),('shipment_reports','shipment-reports','title'),('coupons','coupons','code'),
])
def test_admin_lists_search_and_page_beyond_500(web,collection,endpoint,field):
    stamp=now()
    rows=[]
    for i in range(605):
        row={'id':f'audit-{collection}-{i}','created_at':stamp-timedelta(minutes=i),'name':f'مورد {i}'}
        if collection=='products':row.update({**PRODUCT,**row,'sku':f'AUDIT-{i}','slug':f'audit-{i}'})
        elif collection=='users':row.update(role='customer',phone=f'0999{i:07d}',email=f'user{i}@example.com',password_hash='must-not-leak',addresses=[])
        elif collection=='tickets':row.update(subject=f'درخواست {i}',phone='09121112222',order_number='',kind='question',status='open',updated_at=row['created_at'],messages=[])
        elif collection=='reviews':row.update(product_id=f'product-{i}',user_id=f'user-{i}',message=f'دیدگاه {i}',product_name='هودی',status='pending',rating=5,updated_at=row['created_at'])
        elif collection=='media':row.update(type='image/webp',public=True,size=100,url='/test')
        elif collection=='shipment_reports':row.update(title=f'ارسال {i}',date='2026-11-16',published=False,media_id='test-pdf')
        elif collection=='coupons':row.update(code=f'AUDIT{i}',percent=10,active=True,used=0,usage_limit=10,expires_at=None)
        if i==604:row[field]='ARCHIVE604' if collection!='users' else 'ARCHIVE604@example.com'
        rows.append(row)
    db[collection].insert_many(rows)
    admin(web)
    response=web.get(f'/api/admin/{endpoint}',params={'page':1,'q':'archive604'})
    assert response.status_code==200,response.text
    body=response.json()
    assert body['total']==1 and body['items'][0]['id']==rows[-1]['id']
    assert 'password_hash' not in body['items'][0]
    pages=web.get(f'/api/admin/{endpoint}',params={'page':2,'limit':100}).json()
    assert pages['page']==2 and len(pages['items'])==100 and pages['total']>=605
    last=web.get(f'/api/admin/{endpoint}',params={'page':1000,'limit':100}).json()
    assert last['page']==last['pages'] and last['items']
    assert isinstance(web.get(f'/api/admin/{endpoint}').json(),list)


def test_admin_product_filters_category_counts_and_archived_items(web):
    admin(web)
    product={**PRODUCT,'id':'archived-low','sku':'LOW','slug':'archived-low','active':False,'featured':True,'stock':0,'price':50000,'compare_price':100000}
    db.products.insert_one(product)
    params={'page':1,'category':'test-category','active':'false','stock':'low','featured':'true','sale':'true','min_price':40000,'max_price':60000,'q':'LOW'}
    body=web.get('/api/admin/products',params=params).json()
    assert body['total']==1 and body['items'][0]['id']=='archived-low'
    assert web.get('/api/admin/products',params={'page':1,'stock':'out'}).json()['total']==1
    assert web.get('/api/admin/products',params={'page':1,'stock':'in'}).json()['total']==1
    categories=web.get('/api/admin/categories',params={'page':1,'q':'تست','has_products':'true'}).json()
    assert categories['items'][0]['product_count']==2
    assert web.delete('/api/admin/categories/test-category').status_code==409
    assert all('product_count' not in c for c in web.get('/api/categories').json())


def test_admin_dates_include_entire_iran_day_and_filter_amounts(web):
    from datetime import datetime,timezone
    admin(web)
    # Iran 2026-03-21 spans [2026-03-20 20:30Z, 2026-03-21 20:30Z).
    stamps=['2026-03-20T20:29:59+00:00','2026-03-20T20:30:00+00:00','2026-03-21T20:29:59+00:00','2026-03-21T20:30:00+00:00']
    db.orders.insert_many([{'id':f'iran-{i}','number':f'IRAN{i}','user_id':'audit','idempotency_key':str(i),'status':'paid','total':100+i,'created_at':datetime.fromisoformat(stamp)} for i,stamp in enumerate(stamps)])
    params={'page':1,'date_from':'2026-03-21','date_to':'2026-03-21','min_total':101,'max_total':102,'sort':'total-asc'}
    orders=web.get('/api/admin/orders',params=params).json()
    assert [o['id'] for o in orders['items']]==['iran-1','iran-2']
    stats=web.get('/api/admin/stats',params={'date_from':'2026-03-21','date_to':'2026-03-21'}).json()
    assert stats['orders']==2 and stats['revenue']==203 and stats['daily']==[{'_id':'2026-03-21','revenue':203,'orders':2}]
    assert web.get('/api/admin/stats',params={'date_from':'2026-03-19','date_to':'2026-03-21'}).json()['daily'][0]['revenue']==0
    for endpoint in ['orders','customers','tickets','reviews','media','shipment-reports']:
        assert web.get('/api/admin/'+endpoint,params={'page':1,'date_from':'2026-04-02','date_to':'2026-04-01'}).status_code==422
    assert web.get('/api/admin/orders',params={'min_total':200,'max_total':100}).status_code==422
    assert web.get('/api/admin/products',params={'min_price':200,'max_price':100}).status_code==422
    assert web.get('/api/admin/stats',params={'date_from':'2024-01-01','date_to':'2026-11-16'}).status_code==422
    assert web.get('/api/admin/stats',params={'date_to':'9999-12-31'}).status_code==422


def test_admin_dashboard_sections_and_private_system_metrics(web):
    assert web.get('/api/admin/dashboard/sales').status_code == 401
    assert web.get('/api/admin/system/metrics').status_code == 401
    assert web.get('/api/admin/system/thresholds').status_code == 401
    admin(web)

    stamp = now()
    db.users.insert_one({
        'id': 'dashboard-customer', 'phone': '09990000031', 'name': 'مشتری داشبورد',
        'role': 'customer', 'created_at': stamp,
    })
    order_base = {
        'user_id': 'dashboard-customer', 'status': 'paid', 'created_at': stamp,
        'total': 150000, 'coupon': '', 'phone': '09990000031', 'address': ADDRESS,
        'items': [{'product_id': 'test-product', 'name': PRODUCT['name'], 'image': '/placeholder.svg',
                   'quantity': 2, 'price': 50000, 'line_total': 100000}],
    }
    db.orders.insert_many([
        {**order_base, 'id': 'dashboard-order-1', 'number': 'DASH001', 'idempotency_key': 'dash-1'},
        {**order_base, 'id': 'dashboard-order-2', 'number': 'DASH002', 'idempotency_key': 'dash-2'},
    ])
    db.tickets.insert_one({
        'id': 'dashboard-ticket', 'user_id': 'dashboard-customer', 'subject': 'پیگیری سفارش',
        'kind': 'return', 'status': 'open', 'created_at': stamp, 'updated_at': stamp,
    })
    db.reviews.insert_one({
        'id': 'dashboard-review', 'product_id': 'test-product', 'user_id': 'dashboard-customer',
        'status': 'pending', 'rating': 5, 'created_at': stamp, 'updated_at': stamp,
    })

    sales = web.get('/api/admin/dashboard/sales').json()
    assert sales['revenue'] == 300000 and sales['orders'] == 2
    assert sales['average_order_value'] == 150000 and sales['units'] == 4
    assert sales['top_products'][0]['_id'] == 'test-product'

    orders = web.get('/api/admin/dashboard/orders').json()
    assert orders['total'] == 2 and orders['recent'][0]['number'] == 'DASH002'
    db.products.update_one({'id': PRODUCT['id']}, {'$set': {'stock': 2}})
    catalog = web.get('/api/admin/dashboard/catalog').json()
    assert catalog['active_products'] == 1 and catalog['stock_units'] == 2
    assert catalog['low_stock_count'] == 1
    customers = web.get('/api/admin/dashboard/customers').json()
    assert customers['new_customers'] == 1 and customers['repeat_customers'] == 1
    assert customers['paid_customers'] == 1 and customers['top_customers'][0]['name'] == 'مشتری داشبورد'
    support = web.get('/api/admin/dashboard/support').json()
    assert support['tickets_by_status'] == [{'_id': 'open', 'count': 1}]
    assert support['tickets_by_kind'] == [{'_id': 'order', 'count': 1}]
    assert support['pending_reviews'] == 1
    promotions = web.get('/api/admin/dashboard/promotions').json()
    assert promotions['coupon_count'] == 1 and promotions['active_count'] == 1
    assert promotions['campaigns'][0]['code'] == 'TEST10'

    defaults = {
        'cpu_warning': 85, 'cpu_critical': 95, 'memory_warning': 80, 'memory_critical': 90,
        'disk_warning': 80, 'disk_critical': 90, 'low_stock': 2,
    }
    changed = {**defaults, 'low_stock': 0}
    try:
        rejected = web.patch('/api/admin/system/thresholds', json={**defaults, 'cpu_warning': 95})
        assert rejected.status_code == 422
        assert 'آستانهٔ هشدار پردازنده' in rejected.json()['detail'][0]['msg']
        assert web.get('/api/admin/system/thresholds').json() == defaults
        response = web.patch('/api/admin/system/thresholds', json=changed)
        assert response.status_code == 200 and response.json() == changed
        assert web.get('/api/admin/system/thresholds').json() == changed
        assert web.get('/api/admin/dashboard/catalog').json()['low_stock_count'] == 0
        overview = web.get('/api/admin/stats').json()
        assert overview['low_stock_threshold'] == 0 and overview['low_stock'] == []
        products = web.get('/api/admin/products', params={'active': 'true', 'stock': 'low', 'page': 1})
        assert products.status_code == 200 and products.json()['total'] == 0
        metrics = web.get('/api/admin/system/metrics')
        assert metrics.status_code == 200 and metrics.json()['low_stock_count'] == 0
        db.products.update_one({'id': PRODUCT['id']}, {'$set': {'stock': 0}})
        assert web.get('/api/admin/dashboard/catalog').json()['low_stock_count'] == 1
        metrics = web.get('/api/admin/system/metrics').json()
        assert metrics['low_stock_count'] == 1
        assert any('کمبود موجودی' in alert['title'] for alert in metrics['alerts'])
        history = web.get('/api/admin/system/history', params={'range': '1h'})
        assert history.status_code == 200 and history.json()['range'] == '1h'
        assert web.get('/api/admin/system/history', params={'range': '7d'}).status_code == 422
    finally:
        db.admin_dashboard_settings.update_one(
            {'id': 'system-thresholds'}, {'$set': {'thresholds': defaults}}, upsert=True
        )


def test_admin_system_metrics_use_local_snapshot_and_expire_history(web, monkeypatch, tmp_path):
    import sqlite3
    from contextlib import closing

    from backend import admin_dashboard
    from backend.system_sampler import RETENTION, initialize_history, sample_is_current, save_sample

    admin(web)
    stamp = int(now().timestamp())
    expired = stamp - RETENTION - 180
    bucket = (stamp // 120 - 3) * 120
    stale = stamp - 90
    path = tmp_path / 'metrics.sqlite3'
    containers = [{'name': 'zarrin-api-1', 'cpu': 3}, {'name': 'zarrin-api-2', 'cpu': 9}]
    with closing(sqlite3.connect(path)) as history_db:
        initialize_history(history_db)
        save_sample(history_db, expired, {'cpu': 70}, [], 'unavailable')
        save_sample(history_db, bucket, {'cpu': 10}, [], 'unavailable')
        save_sample(history_db, bucket + 30, {'cpu': 20}, [], 'unavailable')
        save_sample(history_db, stale, {'cpu': 98}, containers, 'ok')
        assert history_db.execute('SELECT MIN(time) FROM host').fetchone()[0] == bucket
    assert not sample_is_current(path, stamp)

    monkeypatch.setattr(admin_dashboard.config, 'monitor_db', str(path))
    response = web.get('/api/admin/system/metrics')
    assert response.status_code == 200
    data = response.json()
    assert data['sources']['sampler']['status'] == 'stale'
    assert data['sources']['containers']['status'] == 'stale'
    assert data['host']['cpu'] == {'sampled_at': stale, 'status': 'stale', 'value': 98}
    assert data['containers'] == containers
    assert data['host']['disk']['value'] is None
    assert not any('پردازنده' in row['title'] for row in data['alerts'])
    assert data['database']['status'] == 'ok'
    assert data['storage']['status'] == 'ok'

    hour = web.get('/api/admin/system/history', params={'range': '1h'}).json()
    assert hour['step'] == 30
    assert [row['value'] for row in hour['series']['cpu']['points']] == [10, 20, 98]
    day = web.get('/api/admin/system/history', params={'range': '24h'}).json()
    assert day['step'] == 120
    assert day['series']['cpu']['points'] == [
        {'time': bucket + 30, 'value': 15}, {'time': stale, 'value': 98},
    ]
    assert day['series']['disk']['points'] == []

    with closing(sqlite3.connect(path)) as history_db:
        save_sample(history_db, stamp, {'cpu': 98}, containers, 'ok')
    assert sample_is_current(path, stamp)
    data = web.get('/api/admin/system/metrics').json()
    assert data['sources']['sampler']['status'] == 'ok'
    assert any('پردازنده' in row['title'] and row['level'] == 'critical' for row in data['alerts'])

    for invalid_payload in ('{broken', '[]', '{"host": [], "containers": []}'):
        with closing(sqlite3.connect(path)) as history_db, history_db:
            history_db.execute('UPDATE latest SET payload = ? WHERE id = 1', (invalid_payload,))
        response = web.get('/api/admin/system/metrics')
        assert response.status_code == 200
        degraded = response.json()
        assert degraded['sources']['sampler']['status'] == 'unavailable'
        assert not sample_is_current(path, stamp)
        assert degraded['host']['status'] == 'unavailable' and degraded['containers'] == []
        assert degraded['database']['status'] == 'ok'
    assert web.get('/api/admin/system/history').json()['series']['cpu']['points'][-1]['value'] == 98


def test_admin_customer_signups_include_empty_tehran_days(web):
    from datetime import datetime

    admin(web)
    for index, timestamp in enumerate(['2026-11-15T20:30:00+00:00', '2026-11-17T20:30:00+00:00']):
        db.users.insert_one({
            'id': f'customer-timeline-{index}', 'phone': f'0999000003{index}',
            'role': 'customer', 'name': 'مشتری', 'created_at': datetime.fromisoformat(timestamp),
        })
    result = web.get('/api/admin/dashboard/customers', params={'date_from': '2026-11-16', 'date_to': '2026-11-19'})
    assert result.status_code == 200 and result.json()['daily_signups'] == [
        {'_id': '2026-11-16', 'count': 1},
        {'_id': '2026-11-17', 'count': 0},
        {'_id': '2026-11-18', 'count': 1},
        {'_id': '2026-11-19', 'count': 0},
    ]


def test_admin_coupon_effective_status_precedence(web):
    admin(web)
    base={'percent':10,'min_total':0,'max_discount':100,'used':0,'usage_limit':10,'active':True,'expires_at':None}
    for key,changes in [('inactive',{'active':False,'expires_at':(now()-timedelta(days=1)).isoformat(),'used':10}),('expired',{'expires_at':(now()-timedelta(days=1)).isoformat(),'used':10}),('exhausted',{'used':10}),('usable',{'expires_at':(now()+timedelta(days=1)).isoformat()})]:
        db.coupons.insert_one({**base,**changes,'id':key,'code':key.upper()})
        body=web.get('/api/admin/coupons',params={'page':1,'status':key,'q':key.upper()}).json()
        assert body['total']==1 and body['items'][0]['effective_status']==key
    assert 'effective_status' not in db.coupons.find_one({'id':'expired'})
    db.coupons.insert_one({**base,'id':'blank-expiry','code':'BLANK','expires_at':''})
    assert web.get('/api/admin/coupons',params={'page':1,'q':'BLANK','status':'usable'}).json()['total']==1


def test_admin_combined_support_review_media_and_customer_filters(web):
    stamp=now()
    db.tickets.insert_many([{'id':'filter-open','subject':'كیفیت محصول','name':'مشتری','phone':'09121112222','kind':'return','status':'open','updated_at':stamp}, {'id':'filter-closed','subject':'کیفیت محصول','kind':'return','status':'closed','updated_at':stamp}])
    db.reviews.insert_many([{'id':'review-1','product_id':'p1','user_id':'u1','product_name':'هودی','message':'عالی','rating':2,'status':'pending','created_at':stamp,'updated_at':stamp},{'id':'review-2','product_id':'p2','user_id':'u2','product_name':'هودی','message':'خوب','rating':5,'status':'approved','created_at':stamp,'updated_at':stamp}])
    db.media.insert_many([{'id':'private-pdf','name':'report','type':'application/pdf','public':False,'created_at':stamp,'size':100},{'id':'public-image','name':'report','type':'image/webp','public':True,'created_at':stamp,'size':200}])
    db.users.insert_many([{'id':'with-address','phone':'09990000001','email':'iran@example.com','name':'مشتری','role':'customer','created_at':stamp,'addresses':[{'city':'تهران'}],'password_hash':'secret'}, {'id':'no-address','phone':'09990000002','name':'مشتری','role':'customer','created_at':stamp}])
    admin(web)
    tickets=web.get('/api/admin/tickets',params={'page':1,'q':'کیفیت','kind':'order','status':'open'}).json()
    assert tickets['total']==1 and tickets['items'][0]['kind']=='order'
    reviews=web.get('/api/admin/reviews',params={'page':1,'product_id':'p1','rating':2,'status':'pending','q':'هودی'}).json()
    assert reviews['total']==1 and reviews['items'][0]['id']=='review-1'
    assert web.get('/api/admin/media',params={'page':1,'kind':'pdf','visibility':'private','q':'REPORT'}).json()['items'][0]['id']=='private-pdf'
    assert web.get('/api/admin/customers',params={'page':1,'has_address':'true','q':'iran@'}).json()['total']==1
    assert web.get('/api/admin/customers',params={'page':1,'has_address':'false','q':'۰۹۹۹۰۰۰۰۰۰۲'}).json()['items'][0]['id']=='no-address'
    for endpoint in ['products','customers','categories','coupons','media','shipment-reports','tickets','reviews','orders']:
        assert web.get('/api/admin/'+endpoint,params={'page':1,'sort':'__invalid__'}).status_code==422
    web.cookies.clear()
    assert web.get('/api/admin/categories?page=1').status_code==401



def test_discounted_order_uses_percentage_before_pagination(web):
    db.products.insert_many([
        {**PRODUCT, 'id': 'discount-high', 'slug': 'discount-high', 'sku': 'DH', 'price': 50000, 'compare_price': 100000},
        {**PRODUCT, 'id': 'discount-large-price', 'slug': 'discount-large-price', 'sku': 'DL', 'price': 800000, 'compare_price': 1000000},
        {**PRODUCT, 'id': 'discount-inactive', 'slug': 'discount-inactive', 'sku': 'DI', 'price': 1, 'compare_price': 100000, 'active': False},
        {**PRODUCT, 'id': 'discount-none', 'slug': 'discount-none', 'sku': 'DN', 'price': 100000, 'compare_price': 0},
    ])
    first = web.get('/api/products?sale=true&sort=discount-desc&limit=1').json()
    second = web.get('/api/products?sale=true&sort=discount-desc&limit=1&page=2').json()
    assert first['total'] == 3
    assert first['items'][0]['id'] == 'discount-high'
    assert second['items'][0]['id'] == 'discount-large-price'
    assert '_discount_ratio' not in first['items'][0]
    # A zero comparison price remains safe with the sort applied without the sale filter.
    assert web.get('/api/products?sort=discount-desc').status_code == 200


def test_gallery_migration_is_repeatable_and_archives_only_legacy_catalogue(web, monkeypatch):
    import backend.database as database

    legacy_id = 'test-archived-model'
    user = checkout_customer(web)
    order = web.post('/api/orders', json=payload()).json()
    db.settings.delete_one({'id': 'zarrin-gallery-v1'})
    db.products.insert_one({
        'id': legacy_id, 'name': 'پیراهن قدیمی', 'slug': legacy_id, 'sku': 'ARCHIVED-1',
        'active': True, 'price': 999, 'revision': 5, 'pack': {'id': 'old', 'stock': 2},
    })
    db.categories.insert_one({'id': legacy_id, 'name': 'پوشاک', 'slug': legacy_id, 'is_active': True})
    db.wishlists.insert_one({'user_id': user['id'], 'items': [legacy_id]})
    database.initialize_gallery()
    demo_id = 'zarrin-demo-ring'
    db.products.update_one({'id': demo_id}, {'$set': {'price': 123456}})
    database.initialize_gallery()
    archived = db.products.find_one({'id': legacy_id})
    assert archived['revision'] == 6 and archived['pack']['stock'] == 2 and not archived['active']
    assert db.products.find_one({'id': demo_id})['price'] == 123456
    assert web.get('/api/products/' + legacy_id).status_code == 404
    assert all(category['id'] != legacy_id for category in web.get('/api/categories').json())
    assert web.get('/api/me/wishlist').json() == []
    assert web.get('/api/orders/' + order['id']).json()['items'] == order['items']
    assert web.get('/api/products/' + demo_id).status_code == 200
    monkeypatch.setattr(database.settings, 'seed_demo', False)
    assert web.get('/api/products/' + demo_id).status_code == 404
    assert web.post('/api/cart/quote', json={'items': [{'product_id': demo_id, 'quantity': 1}]}).status_code == 409
