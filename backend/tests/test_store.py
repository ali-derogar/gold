"""Integration tests against a real, isolated MongoDB replica set and MinIO bucket.

The uniquely named test database and bucket are deleted after the session.
No production/development catalogue or objects are modified.
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import io
import json
import os
from pathlib import Path
from struct import pack
from threading import Barrier, local
from uuid import uuid4
from xml.etree import ElementTree
from zipfile import ZipFile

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
from backend.security import ACCESS_COOKIE, REFRESH_COOKIE, REFRESH_HEADER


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
    assert route_order.index('/api/admin/orders/export') < route_order.index('/api/admin/orders/{oid}')
    assert route_order.index('/api/admin/orders/payment-queue') < route_order.index('/api/admin/orders/{oid}')
    assert route_order.index('/api/admin/products/bulk') < route_order.index('/api/admin/products/{pid}')
    assert route_order.index('/api/admin/products/bulk/delete') < route_order.index('/api/admin/products/{pid}')


ADDRESS={'name':'مشتری آزمایشی','phone':'09121112222','province':'تهران','city':'تهران','address':'خیابان آزمایشی، کوچه اول، پلاک ۱۰','postal_code':'1234567890'}
PACK = {
    'id': 'test-pack', 'price': 100000, 'compare_price': 120000, 'stock': 3, 'piece_count': 5,
    'parts': [
        {'color': 'مشکی', 'size': 'L', 'quantity': 2},
        {'color': 'سفید', 'size': 'M', 'quantity': 2},
        {'color': 'مشکی', 'size': 'XL', 'quantity': 1},
    ],
}
PRODUCT={'id':'test-product','name':'هودی آزمایشی','slug':'test-product','sku':'TEST-1','category_id':'test-category','price':100000,'compare_price':120000,
  'images':['/placeholder.svg'],'description':'test','variants':[{'id':'test-l','color':'مشکی','hex':'#202020','size':'L','stock':3},{'id':'test-m','color':'مشکی','hex':'#202020','size':'M','stock':1}],
  'active':True,'featured':False,'revision':0,'created_at':now().isoformat(),'pack':PACK}


def browser(**kwargs):
    return TestClient(app, headers={'Origin': config.app_origin}, **kwargs)


@pytest.fixture(scope='session')
def web():
    with browser() as web:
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
    for collection in ['products','orders','order_sms','coupons','limits','otps','refresh_tokens','wishlists','shipment_reports','tickets','reviews','category_artworks','music_tracks','contact_messages']:
        db[collection].delete_many({})
    db.settings.delete_one({'id': 'order-sms'})
    db.users.delete_many({'role':'customer'})
    db.products.insert_one({**PRODUCT,'variants':[dict(v) for v in PRODUCT['variants']]})
    db.categories.update_one({'id':'test-category'},{'$set':{'name':'تست','image':''}},upsert=True)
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


def payload(quantity=1, pack_id='test-pack', coupon=''):
    return {'items':[{'product_id':'test-product','pack_id':pack_id,'quantity':quantity}],'coupon':coupon,'address':ADDRESS,'note':'test','idempotency_key':str(uuid4())}


def test_admin_customer_edits_keep_orders_linked_and_reverify_a_changed_phone(web):
    customer = checkout_customer(web)
    saved_address = web.post('/api/me/addresses', json=ADDRESS).json()
    order = web.post('/api/orders', json=payload())
    assert order.status_code == 201, order.text
    order = order.json()
    customer_path = f"/api/admin/customers/{customer['id']}"
    address_path = f"{customer_path}/addresses/{saved_address['id']}"
    updated_address = {**ADDRESS, 'postal_code': '9876543210'}
    new_name = 'نام اصلاح‌شده مشتری'
    new_phone = '09121112233'

    assert web.patch(customer_path, json={'name': new_name}).status_code == 403
    assert web.put(address_path, json=updated_address).status_code == 403
    manager = browser()
    manager_user = admin(manager)
    assert manager.patch(f"/api/admin/customers/{manager_user['id']}", json={'name': new_name}).status_code == 404
    assert manager.patch(customer_path, json={'phone': '123'}).status_code == 422
    duplicate = manager.patch(customer_path, json={'name': new_name, 'phone': manager_user['phone']})
    assert duplicate.status_code == 409
    assert web.get('/api/me').json()['name'] == customer['name']

    renamed = manager.patch(customer_path, json={'name': f'  {new_name}  '})
    assert renamed.status_code == 200
    assert web.get('/api/me').json()['name'] == new_name

    response = manager.patch(customer_path, json={
        'phone': '۰۹۱۲۱۱۱۲۲۳۳', 'email': 'CUSTOMER@example.test', 'username': 'Customer-Edited',
    })
    assert response.status_code == 200, response.text
    updated = response.json()
    assert (updated['id'], updated['phone'], updated['email'], updated['username']) == (
        customer['id'], new_phone, 'customer@example.test', 'customer-edited',
    )
    assert not {'password_hash', 'verified_phone', 'auth_version'} & updated.keys()
    assert db.users.find_one({'id': customer['id']})['verified_phone'] is None
    assert web.get('/api/me').status_code == 401

    edited = manager.put(address_path, json=updated_address)
    assert edited.json() == {**updated_address, 'id': saved_address['id']}
    assert manager.put(f'{customer_path}/addresses/missing', json=updated_address).status_code == 404
    orders = manager.get('/api/admin/orders', params={'customer_id': customer['id']}).json()
    assert [item['id'] for item in orders] == [order['id']]
    assert orders[0]['phone'] == customer['phone']
    assert orders[0]['address']['postal_code'] == ADDRESS['postal_code']
    assert manager.get('/api/admin/orders', params={'customer_id': manager_user['id']}).json() == []

    confirmed = login(web, new_phone)
    assert confirmed['id'] == customer['id']
    assert confirmed['phone_verified'] is True
    assert confirmed['default_address_id'] == saved_address['id']
    assert confirmed['addresses'][0]['postal_code'] == updated_address['postal_code']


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
    assert db.products.find_one({'id': 'test-product'})['pack']['stock'] == 3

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

    manager = browser()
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
        **shared_attributes, 'customer_phone': user['phone'], 'amount': str(order['total']), 'item_count': '10',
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
    manager = browser()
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


def test_admin_sms_counts_legacy_items_with_no_piece_count(web, monkeypatch):
    from backend import main, order_sms

    checkout_customer(web)
    order = web.post('/api/orders', json=payload(quantity=2)).json()
    assert web.post(f"/api/orders/{order['id']}/pay").status_code == 200
    db.orders.update_one({'id': order['id']}, {'$set': {'items.0.piece_count': None}})
    manager = browser()
    admin(manager)
    path = '/api/admin/order-sms'
    notifications = manager.get(path).json()
    notifications['patterns']['paid']['admin_code'] = 'test-admin-pattern'
    admin_phone = '09125550105'
    assert manager.put(path, json={
        'admin_phones': [admin_phone], 'events': notifications['events'], 'patterns': notifications['patterns'],
    }).status_code == 200

    monkeypatch.setattr(main, 'dispatch_order_sms', lambda: None)
    monkeypatch.setattr(config, 'sms_provider', 'farazsms')
    delivered = []

    def send(code, recipient, attributes):
        delivered.append((code, recipient, attributes['item_count']))
        return 12345

    monkeypatch.setattr(order_sms, 'send_pattern', send)
    assert web.post(f"/api/payments/development/{order['id']}").status_code == 200
    order_sms.dispatch_order_sms()
    assert delivered == [('test-admin-pattern', admin_phone, '2')]
    assert db.order_sms.find_one({'order_id': order['id']})['state'] == 'accepted'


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


def test_order_sms_retries_a_temporary_database_error_before_sending(web, monkeypatch):
    from pymongo.errors import ConnectionFailure
    from backend import main, order_sms

    monkeypatch.setattr(main, 'dispatch_order_sms', lambda: None)
    customer = checkout_customer(web)
    order = web.post('/api/orders', json=payload()).json()
    assert web.post(f"/api/orders/{order['id']}/pay").status_code == 200
    manager = browser()
    admin(manager)
    set_sms_patterns(manager, paid='pattern-paid')
    monkeypatch.setattr(config, 'sms_provider', 'farazsms')
    assert web.post(f"/api/payments/development/{order['id']}").status_code == 200

    load_settings = order_sms.load_settings
    attempts = 0

    def temporarily_unavailable():
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise ConnectionFailure('Temporary settings read failure')
        return load_settings()

    sent = []
    monkeypatch.setattr(order_sms, 'load_settings', temporarily_unavailable)
    monkeypatch.setattr(order_sms, 'send_pattern', lambda code, phone, attributes: sent.append((code, phone)))
    order_sms.dispatch_order_sms()
    job = db.order_sms.find_one({'order_id': order['id']})
    assert job['state'] == 'queued' and job['attempts'] == 1
    assert job['next_attempt_at'] > now() and sent == []

    db.order_sms.update_one({'_id': job['_id']}, {'$set': {'next_attempt_at': now()}})
    order_sms.dispatch_order_sms()
    assert db.order_sms.find_one({'_id': job['_id']})['state'] == 'accepted'
    assert sent == [('pattern-paid', customer['phone'])]


def test_category_artwork_is_admin_only_reusable_and_visible_on_categories(web):
    assert web.get('/api/admin/category-artworks?page=1').status_code == 401
    assert web.post('/api/admin/category-artworks', json={'name': 'هودی', 'kind': 'avatar', 'media_id': 'missing'}).status_code == 401
    login(web)
    assert web.get('/api/admin/category-artworks?page=1').status_code == 403
    admin(web)
    image = io.BytesIO()
    Image.new('RGBA', (40, 40), (40, 85, 232, 120)).save(image, 'PNG')
    upload = web.post('/api/admin/media', files={'file': ('hoodie.png', image.getvalue(), 'image/png')})
    assert upload.status_code == 201, upload.text
    media = upload.json()
    data = {'name': '  هودی سه‌بعدی  ', 'kind': 'avatar', 'media_id': media['id'], 'prompt': 'Subject: هودی. Transparent blue 3D avatar.'}
    saved = web.post('/api/admin/category-artworks', json=data)
    assert saved.status_code == 201, saved.text
    artwork = saved.json()
    assert artwork['name'] == 'هودی سه‌بعدی' and artwork['image'] == media['url']
    assert artwork['prompt'] == data['prompt']
    # Re-registering an upload must not accumulate duplicate choices.
    assert web.post('/api/admin/category-artworks', json=data).status_code == 201
    assert db.category_artworks.count_documents({}) == 1
    results = web.get('/api/admin/category-artworks', params={'page': 1, 'kind': 'avatar', 'q': 'هودي'}).json()
    assert results['total'] == 1 and results['items'][0]['id'] == artwork['id']
    assert web.get('/api/admin/category-artworks?kind=icon&page=1').json()['total'] == 0
    updated = web.put('/api/admin/categories/test-category', json={'name': 'تست', 'image': artwork['image']})
    assert updated.status_code == 200, updated.text
    assert next(c for c in web.get('/api/categories').json() if c['id'] == 'test-category')['image'] == media['url']
    # Metadata survives a separate request and the public image remains readable.
    assert web.get('/api/admin/category-artworks?page=1').json()['items'][0]['image'] == media['url']
    content = web.get(media['url'])
    assert content.status_code == 200
    assert Image.open(io.BytesIO(content.content)).mode == 'RGBA'


def test_category_artwork_rejects_private_nonimage_and_invalid_metadata(web):
    admin(web)
    for mid, content_type, is_public, deleted in [('private-image', 'image/webp', False, False), ('video', 'video/mp4', True, False), ('removed', 'image/webp', True, True)]:
        db.media.insert_one({'id': mid, 'type': content_type, 'public': is_public, 'deleted': deleted, 'url': '/api/media/' + mid + '/content'})
        response = web.post('/api/admin/category-artworks', json={'name': 'لباس', 'kind': 'icon', 'media_id': mid})
        assert response.status_code == 422
    assert web.post('/api/admin/category-artworks', json={'name': 'لباس', 'kind': 'photo', 'media_id': 'missing'}).status_code == 422
    assert web.post('/api/admin/category-artworks', json={'name': '  ', 'kind': 'icon', 'media_id': 'missing'}).status_code == 422
    assert web.get('/api/admin/category-artworks?kind=photo').status_code == 422
    assert db.category_artworks.count_documents({}) == 0


def test_category_artwork_search_pagination_and_builtin_image_validation(web):
    admin(web)
    db.category_artworks.insert_many([{'id': f'artwork-{i:03}', 'name': f'کفش {i:03}', 'kind': 'icon', 'image': '/media/zarrin-ring.webp', 'updated_at': now()} for i in range(105)])
    results = web.get('/api/admin/category-artworks', params={'page': 6, 'limit': 20, 'sort': 'name', 'kind': 'icon', 'q': 'كفش'}).json()
    assert results['total'] == 105 and results['pages'] == 6
    assert len(results['items']) == 5 and results['items'][-1]['name'] == 'کفش 104'
    response = web.put('/api/admin/categories/test-category', json={'name': 'تست', 'image': '/media/zarrin-ring.webp'})
    assert response.status_code == 200, response.text
    for image in ['https://outside.example/icon.png', '/media/category-artwork/../../secrets', '/media/other-folder/image.svg']:
        assert web.put('/api/admin/categories/test-category', json={'name': 'تست', 'image': image}).status_code == 422


def test_categories_reject_private_or_missing_library_images(web):
    admin(web)
    endpoint = '/api/admin/categories'
    current = {'name': 'دسته‌بندی طلا', 'slug': 'gold-image-validation', 'image': '/media/zarrin-ring.webp'}
    category = web.post(endpoint, json=current).json()
    upload = web.post('/api/admin/media', files={'file': ('report.pdf', b'%PDF-1.4\nExample', 'application/pdf')})
    assert upload.status_code == 201, upload.text

    for index, image in enumerate([upload.json()['url'], f'/api/media/{uuid4()}/content']):
        assert web.put(f"{endpoint}/{category['id']}", json={'image': image}).status_code == 422
        new_category = {**current, 'slug': f"{current['slug']}-{index}", 'image': image}
        assert web.post(endpoint, json=new_category).status_code == 422
        assert db.categories.find_one({'slug': new_category['slug']}) is None
    assert web.get(f"{endpoint}/{category['id']}").json()['image'] == current['image']


def test_complete_purchase_and_admin_fulfillment(web):
    user=checkout_customer(web)
    assert user['role']=='customer' and 'password_hash' not in user
    q=web.post('/api/cart/quote',json=payload(coupon='TEST10')).json()
    assert (q['subtotal'],q['discount'],q['shipping'],q['total'])==(100000,10000,85000,175000)
    body=payload(coupon='TEST10');response=web.post('/api/orders',json=body)
    assert response.status_code==201,response.text
    order=response.json();oid=order['id']
    assert db.products.find_one({'id':'test-product'})['pack']['stock']==2
    assert db.coupons.find_one({'code':'TEST10'})['used']==1
    # An uncertain response can be retried without charging stock/coupon twice.
    assert web.post('/api/orders',json=body).json()['id']==oid
    assert db.products.find_one({'id':'test-product'})['pack']['stock']==2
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


def test_checkout_lookup_preserves_reservation_and_is_scoped_to_the_customer(web):
    checkout_customer(web)
    body = payload(quantity=3, coupon='TEST10')
    lookup = '/api/orders/checkout/' + body['idempotency_key']
    missing = web.get(lookup)
    assert missing.status_code == 200 and missing.json() is None

    created = web.post('/api/orders', json=body)
    assert created.status_code == 201
    assert web.post('/api/cart/quote', json=body).status_code == 409
    recovered = web.get(lookup)
    assert recovered.status_code == 200
    for field in ('id', 'number', 'items', 'total', 'status'):
        assert recovered.json()[field] == created.json()[field]
    assert recovered.headers['Cache-Control'] == 'no-store'
    assert db.products.find_one({'id': PRODUCT['id']})['pack']['stock'] == 0
    assert db.coupons.find_one({'code': 'TEST10'})['used'] == 1

    other = browser()
    try:
        assert other.get(lookup).status_code == 401
        login(other, '09121112233')
        assert other.get(lookup).json() is None
    finally:
        other.close()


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


def test_invalid_credentials_do_not_echo_submitted_values(web):
    response = web.post('/api/auth/admin', json={'identifier': 'store-admin', 'password': {'value': 'private'}})
    assert response.status_code == 422
    assert response.headers['cache-control'] == 'no-store'
    error, = response.json()['detail']
    assert error['loc'] == ['body', 'password']
    assert 'input' not in error
    assert 'private' not in response.text


def test_streamed_requests_obey_the_body_size_limit(web, monkeypatch):
    import asyncio
    import httpx
    from backend import main

    payload = b'{"phone":"09123334444"}'
    monkeypatch.setattr(main, 'MAX_REQUEST_BYTES', len(payload))

    async def stream(padding=b''):
        yield payload[:10]
        yield payload[10:] + padding

    async def request_otp():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://testserver') as client:
            headers = {'Origin': config.app_origin, 'Content-Type': 'application/json'}
            accepted = await client.post('/api/auth/otp', content=stream(), headers=headers)
            refused = await client.post('/api/auth/otp', content=stream(b' '), headers=headers)
            assert 'content-length' not in refused.request.headers
        assert accepted.status_code == 200
        assert refused.status_code == 413

    asyncio.run(request_otp())


def test_removed_session_invalidates_access_and_refresh(web):
    login(web)
    assert web.get('/api/me').status_code == 200
    db.refresh_tokens.delete_many({})
    assert web.get('/api/me').status_code == 401
    assert web.post('/api/auth/refresh').status_code == 401


def test_jwt_access_expiry_and_refresh_rotation(web):
    from backend import security

    account = login(web)
    access = web.cookies.get(ACCESS_COOKIE)
    refresh = web.cookies.get(REFRESH_COOKIE)
    access_claims = security._decode(access, security._ACCESS)
    refresh_claims = security._decode(refresh, security._REFRESH)
    assert access_claims['exp'] - access_claims['iat'] == 600
    assert refresh_claims['exp'] - refresh_claims['iat'] == 30 * 86400
    assert access_claims['sub'] == refresh_claims['sub'] == account['id']
    assert 'phone' not in access_claims
    assert db.refresh_tokens.find_one({'_id': refresh_claims['sid']})['token_hash'] == security.digest(refresh_claims['jti'])

    expired = security._encode({**access_claims, 'exp': int(now().timestamp()) - 1}, security._ACCESS)
    unauthorized = web.get('/api/me', headers={'Cookie': f'{ACCESS_COOKIE}={expired}; {REFRESH_COOKIE}={refresh}'})
    assert unauthorized.status_code == 401
    assert unauthorized.headers[REFRESH_HEADER] == '1'
    assert unauthorized.headers['cache-control'] == 'no-store'
    web.cookies.delete(ACCESS_COOKIE)
    assert web.get('/api/me').headers[REFRESH_HEADER] == '1'
    renewed = web.post('/api/auth/refresh')
    assert renewed.status_code == 200 and renewed.json() == {'ok': True}
    assert renewed.headers['cache-control'] == 'no-store'
    assert all('HttpOnly' in cookie and 'SameSite=lax' in cookie for cookie in renewed.headers.get_list('set-cookie'))
    assert web.cookies.get(ACCESS_COOKIE) != access
    rotated_claims = security._decode(web.cookies.get(REFRESH_COOKIE), security._REFRESH)
    assert rotated_claims['sid'] == refresh_claims['sid']
    assert rotated_claims['exp'] == refresh_claims['exp']
    assert rotated_claims['jti'] != refresh_claims['jti']
    assert web.get('/api/me').json()['id'] == account['id']


def test_jwt_access_and_refresh_cannot_be_substituted(web):
    from backend import security
    import jwt

    admin(web)
    access = web.cookies.get(ACCESS_COOKIE)
    refresh = web.cookies.get(REFRESH_COOKIE)
    claims = security._decode(access, security._ACCESS)
    assert security._decode(refresh, security._REFRESH)['exp'] - claims['iat'] == 12 * 3600
    access_header = {'typ': security._ACCESS}
    guest = browser()
    for token in (
        refresh,
        jwt.encode(claims, security._JWT_KEY, algorithm='HS256', headers={'typ': security._REFRESH}),
        jwt.encode({**claims, 'iss': 'https://other.example'}, security._JWT_KEY, algorithm='HS256', headers=access_header),
        jwt.encode({**claims, 'aud': 'other-api'}, security._JWT_KEY, algorithm='HS256', headers=access_header),
        jwt.encode(claims, os.urandom(32), algorithm='HS256', headers=access_header),
    ):
        response = guest.get('/api/admin/products', headers={'Cookie': f'{ACCESS_COOKIE}={token}'})
        assert response.status_code == 401 and REFRESH_HEADER not in response.headers
    assert guest.post('/api/auth/refresh', headers={'Cookie': f'{REFRESH_COOKIE}={access}'}).status_code == 401


def test_refresh_replay_revokes_the_family_and_leaves_other_logins_active(web):
    user = login(web)
    old_refresh = web.cookies.get(REFRESH_COOKIE)
    other_login = browser()
    login(other_login, user['phone'])

    def renew(_):
        client = browser()
        result = client.post('/api/auth/refresh', headers={'Cookie': f'{REFRESH_COOKIE}={old_refresh}'})
        return result.status_code, client

    with ThreadPoolExecutor(max_workers=2) as pool:
        attempts = sorted(pool.map(renew, range(2)), key=lambda attempt: attempt[0])
    assert [status for status, _ in attempts] == [200, 401]
    _, rotated = attempts[0]
    assert rotated.get('/api/me').status_code == 401
    assert rotated.post('/api/auth/refresh').status_code == 401
    assert web.get('/api/me').status_code == 401
    assert other_login.get('/api/me').status_code == 200


def test_logout_revokes_both_jwts_and_cookie_writes_require_a_trusted_source(web):
    login(web)
    snapshot = TestClient(app, cookies=web.cookies)
    assert snapshot.post('/api/auth/refresh').status_code == 403
    assert snapshot.post('/api/auth/logout').status_code == 403
    assert snapshot.patch('/api/me', json={'name': 'مشتری جدید'}).status_code == 403
    assert snapshot.post('/api/auth/refresh', headers={
        'Origin': 'https://other.example', 'X-Zarrin-Request': '1',
    }).status_code == 403
    web.cookies.delete(ACCESS_COOKIE)
    assert web.post('/api/auth/logout').status_code == 200
    assert web.cookies.get(REFRESH_COOKIE) is None
    assert snapshot.get('/api/me').status_code == 401
    assert snapshot.post('/api/auth/refresh', headers={'X-Zarrin-Request': '1'}).status_code == 401


def test_refresh_refuses_expired_grants_and_legacy_sessions(web):
    login(web)
    db.refresh_tokens.update_many({}, {'$set': {'expires_at': now() - timedelta(seconds=1)}})
    web.cookies.delete(ACCESS_COOKIE)
    assert web.post('/api/auth/refresh').status_code == 401
    web.cookies.set('zarrin_session', 'legacy-session-token')
    response = web.get('/api/me')
    assert response.status_code == 401 and REFRESH_HEADER not in response.headers
def test_otp_attempt_limit_and_expiry(web):
    phone='09123334444';response=web.post('/api/auth/otp',json={'phone':phone}).json()
    wrong='000000' if response['development_code']!='000000' else '111111'
    for _ in range(5):assert web.post('/api/auth/verify',json={'phone':phone,'code':wrong}).status_code==400
    assert web.post('/api/auth/verify',json={'phone':phone,'code':response['development_code']}).status_code==400


def test_order_ownership_cancel_and_expiry_restore_stock_once(web):
    checkout_customer(web)
    order=web.post('/api/orders',json=payload(coupon='TEST10')).json();oid=order['id']
    other=browser();login(other,'09123334444')
    assert other.get('/api/orders/'+oid).status_code==404
    assert other.post(f'/api/orders/{oid}/pay').status_code==404
    assert other.post(f'/api/orders/{oid}/cancel').status_code==409
    assert web.post(f'/api/orders/{oid}/cancel').status_code==200
    assert web.post(f'/api/orders/{oid}/cancel').status_code==409
    assert db.products.find_one({'id':'test-product'})['pack']['stock']==3
    assert db.coupons.find_one({'code':'TEST10'})['used']==0
    order=web.post('/api/orders',json=payload(coupon='TEST10')).json()
    db.orders.update_one({'id':order['id']},{'$set':{'expires_at':now()-timedelta(minutes=1)}})
    expire_orders();expire_orders()
    assert db.orders.find_one({'id':order['id']})['status']=='expired'
    assert db.products.find_one({'id':'test-product'})['pack']['stock']==3
    assert db.coupons.find_one({'code':'TEST10'})['used']==0


def test_price_tampering_duplicate_lines_and_inventory_rollback(web):
    checkout_customer(web)
    body=payload();body['price']=1;body['total']=1;body['items'][0]['price']=1
    order=web.post('/api/orders',json=body).json()
    assert order['total']==185000
    db.products.insert_one({**PRODUCT, 'id': 'second-product', 'slug': 'second-product', 'sku': 'SECOND', 'pack': {**PACK, 'stock': 1}})
    invalid=payload(1);invalid['items'].append({'product_id':'second-product','pack_id':'test-pack','quantity':2})
    assert web.post('/api/orders',json=invalid).status_code==409
    assert db.products.find_one({'id':'test-product'})['pack']['stock']==2
    duplicate=payload();duplicate['items'].append(dict(duplicate['items'][0]))
    q=web.post('/api/cart/quote',json=duplicate).json()
    assert len(q['items'])==1 and q['items'][0]['quantity']==2
    duplicate['items'][0]['quantity']=100000
    assert web.post('/api/cart/quote',json=duplicate).status_code==422


def test_price_change_requires_confirmation_before_reserving_packs(web):
    checkout_customer(web)
    body = payload(quantity=2, coupon='TEST10')
    preview = web.post('/api/cart/quote', json=body).json()
    db.products.update_one({'id': PRODUCT['id']}, {'$set': {'pack.price': 150000}})

    rejected = web.post('/api/orders', json={**body, 'expected_total': preview['total']})
    assert rejected.status_code == 409
    assert db.orders.count_documents({}) == 0
    assert db.products.find_one({'id': PRODUCT['id']})['pack']['stock'] == PACK['stock']
    assert db.coupons.find_one({'code': 'TEST10'})['used'] == 0

    updated = web.post('/api/cart/quote', json=body).json()
    assert updated['total'] > preview['total']
    accepted = web.post('/api/orders', json={**body, 'expected_total': updated['total']})
    assert accepted.status_code == 201
    assert accepted.json()['total'] == updated['total']
    assert db.products.find_one({'id': PRODUCT['id']})['pack']['stock'] == PACK['stock'] - 2
    assert db.coupons.find_one({'code': 'TEST10'})['used'] == 1


def test_cancel_restores_stock_without_resuming_a_paused_pack(web):
    checkout_customer(web)
    first = web.post('/api/orders', json=payload(quantity=2)).json()
    second = web.post('/api/orders', json=payload()).json()
    manager = browser()
    admin(manager)
    url = '/api/admin/products/test-product'
    product = manager.get(url).json()
    paused = manager.put(url, json={**product, 'images': [], 'pack': {**product['pack'], 'enabled': False}})
    assert paused.status_code == 200 and paused.json()['pack']['enabled'] is False
    assert web.post(f"/api/orders/{first['id']}/cancel").status_code == 200
    product = manager.get(url).json()
    assert product['pack']['stock'] == 2 and product['pack']['enabled'] is False
    assert web.get('/api/products/test-product').status_code == 200
    assert web.get('/api/products?in_stock=true').json()['total'] == 0
    assert web.get('/api/products?sale=true').json()['total'] == 0
    assert web.post('/api/cart/quote', json=payload()).status_code == 409
    assert web.post('/api/orders', json=payload()).status_code == 409
    assert web.post(f"/api/orders/{second['id']}/pay").status_code == 200
    assert web.post(f"/api/payments/development/{second['id']}").json()['status'] == 'paid'
    # Older management clients may update a price without knowing about the pause flag.
    pack = {key: value for key, value in product['pack'].items() if key != 'enabled'}
    edited = manager.put(url, json={**product, 'pack': {**pack, 'price': 90000}}).json()
    assert edited['pack']['enabled'] is False
    resumed = manager.put(url, json={**edited, 'pack': {**edited['pack'], 'enabled': True}})
    assert resumed.status_code == 200
    quoted = web.post('/api/cart/quote', json=payload()).json()['items'][0]
    assert quoted['pack_id'] == PACK['id'] and quoted['available_quantity'] == 2


def test_restock_leaves_room_to_restore_reserved_inventory(web):
    from backend.schemas import MAX_PACK_STOCK

    checkout_customer(web)
    order = web.post('/api/orders', json=payload()).json()
    manager = browser()
    admin(manager)
    url = '/api/admin/products/test-product'
    product = manager.get(url).json()
    product['images'] = []
    rejected = manager.put(url, json={**product, 'pack': {**product['pack'], 'stock': MAX_PACK_STOCK}})
    assert rejected.status_code == 422
    accepted = manager.put(url, json={**product, 'pack': {**product['pack'], 'stock': MAX_PACK_STOCK - 1}})
    assert accepted.status_code == 200
    assert web.post(f"/api/orders/{order['id']}/cancel").status_code == 200
    restored = manager.get(url).json()
    assert restored['pack']['stock'] == MAX_PACK_STOCK
    assert manager.put(url, json=restored).status_code == 200


def test_admin_configures_a_fixed_pack_and_checkout_uses_its_snapshot(web):
    manager = browser()
    admin(manager)
    product_url = '/api/admin/products/test-product'
    db.products.update_one({'id': PRODUCT['id']}, {'$unset': {'pack': ''}})
    visible = web.get('/api/products/test-product').json()
    assert visible['id'] == PRODUCT['id'] and visible.get('pack') is None and visible['price'] == 0

    customer = checkout_customer(web)
    assert web.post('/api/orders', json=payload()).status_code == 409
    retail = {**payload(), 'items': [{'product_id': PRODUCT['id'], 'variant_id': 'test-l', 'quantity': 1}]}
    assert web.post('/api/orders', json=retail).status_code == 422

    product = manager.get(product_url).json()
    product['images'] = []
    draft = {**PACK, 'stock': 12, 'price': 850000, 'compare_price': 0}
    invalid = {**draft, 'parts': [{'color': 'مشکی', 'size': 'M', 'quantity': 0}]}
    assert manager.put(product_url, json={**product, 'pack': invalid}).status_code == 422
    saved = manager.put(product_url, json={**product, 'pack': draft})
    assert saved.status_code == 200, saved.text
    pack = saved.json()['pack']
    assert pack['piece_count'] == 5 and pack['id'] != draft['id']
    assert web.get('/api/products?min_price=850000&max_price=850000').json()['total'] == 1
    assert web.get('/api/products?max_price=849999').json()['total'] == 0
    for quantity in (1, 2, 12):
        response = web.post('/api/cart/quote', json=payload(quantity, pack['id']))
        assert response.status_code == 200, response.text
        line = response.json()['items'][0]
        assert line['quantity'] == quantity and line['piece_count'] == 5
        assert line['parts'] == PACK['parts'] and line['line_total'] == 850000 * quantity
    assert web.post('/api/cart/quote', json=payload(13, pack['id'])).status_code == 409

    response = web.post('/api/orders', json=payload(2, pack['id']))
    assert response.status_code == 201, response.text
    order_id = response.json()['id']
    reserved = manager.get(product_url).json()
    assert reserved['pack']['stock'] == 10 and reserved['variants'] == PRODUCT['variants']
    parts = [{**pack['parts'][0], 'quantity': 6}]
    assert manager.put(product_url, json={**reserved, 'pack': {**reserved['pack'], 'parts': parts}}).status_code == 409
    # Pricing can be edited without invalidating the pack or the reserved receipt.
    repriced = manager.put(product_url, json={**reserved, 'pack': {**reserved['pack'], 'price': 900000}})
    assert repriced.status_code == 200 and repriced.json()['pack']['id'] == pack['id']
    assert web.post(f'/api/orders/{order_id}/cancel').status_code == 200
    cancelled = manager.get(product_url).json()
    assert cancelled['pack']['stock'] == 12
    revised = manager.put(product_url, json={**cancelled, 'pack': {**cancelled['pack'], 'parts': parts}})
    assert revised.status_code == 200 and revised.json()['pack']['id'] != pack['id']
    assert web.post('/api/cart/quote', json=payload(1, pack['id'])).status_code == 409
    snapshot = db.orders.find_one({'id': order_id, 'user_id': customer['id']})['items'][0]
    assert snapshot['price'] == 850000 and snapshot['parts'] == PACK['parts']


@pytest.mark.parametrize('parts, expected_parts, facets', [
    ([{'color': ' ', 'size': None}], [], {'colors': [], 'sizes': []}),
    ([{'color': ' مشکی '}, {'size': ' M '}], [{'color': 'مشکی'}, {'size': 'M'}], {'colors': ['مشکی'], 'sizes': ['M']}),
])
def test_pack_can_be_saved_and_ordered_with_optional_composition(web, parts, expected_parts, facets):
    manager = browser()
    admin(manager)
    url = '/api/admin/products/test-product'
    product = manager.get(url).json()
    draft = {'price': 100000, 'stock': 3, 'parts': parts}
    response = manager.put(url, json={**product, 'images': [], 'pack': draft})
    assert response.status_code == 200, response.text
    saved = response.json()
    pack = saved['pack']
    assert pack['parts'] == expected_parts and 'piece_count' not in pack
    assert web.get('/api/catalogue/filters').json() == facets

    updated = manager.put(url, json={**saved, 'pack': {**pack, 'parts': list(reversed(expected_parts))}})
    assert updated.status_code == 200 and updated.json()['pack']['id'] == pack['id']

    checkout_customer(web)
    order = web.post('/api/orders', json=payload(2, pack['id']))
    assert order.status_code == 201, order.text
    item = order.json()['items'][0]
    assert item['parts'] == list(reversed(expected_parts)) and 'piece_count' not in item
    assert item['quantity'] == 2 and item['line_total'] == 200000
    assert manager.get(url).json()['pack']['stock'] == 1


def test_concurrent_last_pack_is_sold_once(web):
    user=checkout_customer(web)
    db.products.update_one({'id': PRODUCT['id']}, {'$set': {'pack.stock': 1}})
    def place(_):
        try:return checkout(CheckoutInput(**payload()),user)['id']
        except Exception:return None
    with ThreadPoolExecutor(max_workers=6) as pool:orders=list(pool.map(place,range(6)))
    assert sum(o is not None for o in orders)==1
    assert db.products.find_one({'id':'test-product'})['pack']['stock']==0
    assert db.orders.count_documents({})==1


def test_admin_stale_inventory_edit_is_rejected(web):
    admin(web)
    product=web.get('/api/admin/products/test-product').json()
    # Mimic a purchase after an admin opened the editor.
    db.products.update_one({'id':'test-product'},{'$inc':{'pack.stock':-1,'revision':1}})
    product['images']=[]
    assert web.put('/api/admin/products/test-product',json=product).status_code==409
    product['revision']+=1;product['pack']['stock']=2
    response=web.put('/api/admin/products/test-product',json=product)
    assert response.status_code==200,response.text
    assert web.delete('/api/admin/products/test-product').status_code==200
    assert web.get('/api/products/test-product').status_code==404
    assert web.get('/api/admin/products/test-product').status_code==200


def test_reserved_variant_identity_cannot_change_before_cancellation(web):
    from backend.schemas import Variant

    user = checkout_customer(web)
    order = {
        'id': 'legacy-order', 'number': 'LEGACY001', 'user_id': user['id'], 'phone': user['phone'],
        'idempotency_key': 'legacy-order-idempotency', 'status': 'pending', 'created_at': now(),
        'expires_at': now() + timedelta(minutes=30), 'address': ADDRESS, 'coupon': '',
        'items': [{'product_id': PRODUCT['id'], 'variant_id': 'test-l', 'color': 'مشکی', 'size': 'L',
                   'quantity': 1, 'price': 100000, 'line_total': 100000}],
        'total': 185000, 'payment': None,
    }
    db.products.update_one({'id': PRODUCT['id']}, {'$inc': {'variants.0.stock': -1, 'revision': 1}})
    db.orders.insert_one(order)
    assert web.post('/api/orders/legacy-order/pay').status_code == 200
    admin(web)
    product=web.get('/api/admin/products/test-product').json()
    product['images']=[]
    product['variants'][0]['color']='آبی'
    assert web.put('/api/admin/products/test-product',json=product).status_code==409
    product['variants'][0]['color']='مشکی'
    product['variants'][0]['size']='XL'
    assert web.put('/api/admin/products/test-product',json=product).status_code==409
    product['variants'][0]['size']='L'
    stock_limit = Variant.model_json_schema()['properties']['stock']['maximum']
    product['variants'][0]['stock'] = stock_limit
    assert web.put('/api/admin/products/test-product', json=product).status_code == 422
    product['variants'][0]['stock'] = stock_limit - 1
    # A different, unreserved variation can still be maintained.
    product['variants'][1]['size']='XL'
    product['variants'][1]['stock'] = stock_limit
    saved=web.put('/api/admin/products/test-product',json=product)
    assert saved.status_code==200,saved.text
    assert web.patch('/api/admin/orders/'+order['id'],json={'status':'cancelled'}).status_code==200
    product=web.get('/api/admin/products/test-product').json()
    assert product['variants'][0]['stock'] == stock_limit
    assert product['variants'][1]['stock'] == stock_limit
    assert product['pack']['stock']==PACK['stock']
    assert (product['variants'][0]['color'],product['variants'][0]['size'])==('مشکی','L')
    product['variants'][0]['color']='آبی'
    assert web.put('/api/admin/products/test-product',json=product).status_code==200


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


def test_media_upload_respects_palette_transparency_and_camera_orientation(web):
    admin(web)
    palette = Image.new('P', (12, 8), 1)
    palette.putpalette([0, 0, 0, 255, 0, 0] + [0] * 762)
    palette.paste(0, (0, 0, 5, 8))
    png = io.BytesIO()
    palette.save(png, 'PNG', transparency=0)
    portrait = io.BytesIO()
    exif = Image.Exif()
    exif[274] = 6
    Image.new('RGB', (24, 12), 'blue').save(portrait, 'JPEG', exif=exif)

    for name, original, kind in [('cutout.png', png, 'image/png'), ('portrait.jpg', portrait, 'image/jpeg')]:
        uploaded = web.post('/api/admin/media', files={'file': (name, original.getvalue(), kind)})
        assert uploaded.status_code == 201, uploaded.text
        encoded = web.get(uploaded.json()['url'])
        assert encoded.status_code == 200
        with Image.open(io.BytesIO(encoded.content)) as converted:
            if name == 'cutout.png':
                assert converted.convert('RGBA').getpixel((0, 0))[3] == 0
                assert converted.convert('RGBA').getpixel((11, 0))[3] == 255
            else:
                assert converted.size == (12, 24)


@pytest.mark.parametrize('empty', [True, False])
def test_media_library_accepts_valid_zip_archives_and_keeps_them_private(web, empty):
    import zipfile

    admin(web)
    archive_bytes = io.BytesIO()
    with zipfile.ZipFile(archive_bytes, 'w') as archive:
        if not empty:
            archive.writestr('readme.txt', 'Archive sample')
    content = archive_bytes.getvalue()
    uploaded = web.post('/api/admin/media', files={'file': ('archive.zip', content, 'application/zip')})
    assert uploaded.status_code == 201, uploaded.text
    media = uploaded.json()
    assert media['type'] == 'application/zip' and not media['public']
    assert web.get(media['url']).content == content
    truncated = web.post('/api/admin/media', files={'file': ('archive.zip', content[:-8], 'application/zip')})
    assert truncated.status_code == 415
    web.post('/api/auth/logout')
    assert web.get(media['url']).status_code == 401


def test_download_distinguishes_missing_media_from_temporarily_unavailable_storage(web, monkeypatch):
    admin(web)
    uploaded = web.post('/api/admin/media', files={'file': ('sample.pdf', b'%PDF-1.4\nTest', 'application/pdf')})
    assert uploaded.status_code == 201, uploaded.text
    media = uploaded.json()

    def unavailable(*args, **kwargs):
        raise OSError('Storage temporarily unavailable')

    with monkeypatch.context() as patch:
        patch.setattr(storage, 'get_object', unavailable)
        error = web.get(media['url'])
        assert error.status_code == 503
        assert error.headers['cache-control'] == 'no-store'

    assert web.get(media['url']).status_code == 200
    missing_id = str(uuid4())
    db.media.insert_one({**media, 'id': missing_id, 'key': f'{missing_id}.pdf'})
    assert web.get(f'/api/media/{missing_id}/content').status_code == 404


@pytest.mark.parametrize('committed', [False, True])
def test_media_upload_reconciles_an_interrupted_database_write(web, monkeypatch, committed):
    from pymongo.collection import Collection
    from pymongo.errors import AutoReconnect

    manager = browser(raise_server_exceptions=False)
    admin(manager)
    original_insert = Collection.insert_one
    attempted = []

    def interrupt(collection, document, *args, **kwargs):
        if collection != db.media:
            return original_insert(collection, document, *args, **kwargs)
        attempted.append(document)
        if committed:
            original_insert(collection, document, *args, **kwargs)
        raise AutoReconnect('Test database connection interrupted')

    monkeypatch.setattr(Collection, 'insert_one', interrupt)
    content = b'%PDF-1.4\nSample upload'
    result = manager.post('/api/admin/media', files={'file': ('sample.pdf', content, 'application/pdf')})
    assert len(attempted) == 1
    media = attempted[0]
    if committed:
        assert result.status_code == 201, result.text
        assert manager.get(media['url']).content == content
    else:
        assert result.status_code == 503, result.text
        assert manager.get(media['url']).status_code == 404
        assert list(storage.list_objects(config.minio_bucket, prefix=media['key'])) == []


def test_product_gallery_accepts_only_public_images_from_the_media_library(web):
    admin(web)
    media = web.post('/api/admin/media', files={'file': ('attachment.pdf', b'%PDF-1.4\n', 'application/pdf')}).json()
    endpoint = '/api/admin/products'
    candidate = {**PRODUCT, 'slug': 'gallery-product', 'sku': 'GALLERY-NEW', 'images': [media['url']]}
    assert web.post(endpoint, json=candidate).status_code == 422
    path = f"{endpoint}/{PRODUCT['id']}"
    stored = web.get(path).json()
    assert web.put(path, json={**stored, 'images': [media['url']]}).status_code == 422
    assert web.get(path).json() == stored

    image = io.BytesIO()
    Image.new('RGB', (8, 8), 'green').save(image, 'PNG')
    uploaded = web.post('/api/admin/media', files={'file': ('photo.png', image.getvalue(), 'image/png')}).json()
    assert web.put(path, json={**stored, 'images': [uploaded['url']]}).status_code == 200


def test_product_glb_round_trip_preserves_legacy_edits_and_cleans_only_unused_models(web):
    admin(web)
    gltf = {
        'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': [0]}],
        'nodes': [{'mesh': 0}], 'meshes': [{'primitives': [{'attributes': {'POSITION': 0}}]}],
        'buffers': [{'byteLength': 36}], 'bufferViews': [{'buffer': 0, 'byteOffset': 0, 'byteLength': 36}],
        'accessors': [{'bufferView': 0, 'componentType': 5126, 'count': 3, 'type': 'VEC3',
                       'min': [-1, 0, 0], 'max': [1, 1, 0]}],
    }
    json_chunk = json.dumps(gltf, separators=(',', ':')).encode()
    json_chunk += b' ' * (-len(json_chunk) % 4)
    binary_chunk = pack('<9f', -1, 0, 0, 1, 0, 0, 0, 1, 0)
    model_bytes = (
        b'glTF' + pack('<II', 2, 12 + 8 + len(json_chunk) + 8 + len(binary_chunk))
        + pack('<II', len(json_chunk), 0x4E4F534A) + json_chunk
        + pack('<II', len(binary_chunk), 0x004E4942) + binary_chunk
    )
    model_response = web.post('/api/admin/media', files={'file': ('ring.glb', model_bytes, 'model/gltf-binary')})
    assert model_response.status_code == 201, model_response.text
    model = model_response.json()
    assert model['type'] == 'model/gltf-binary' and model['public'] is True

    private = web.post('/api/admin/media', files={'file': ('private.pdf', b'%PDF-1.4\nModel', 'application/pdf')}).json()
    body = {
        'name': 'انگشتر استودیو', 'slug': 'studio-ring', 'sku': 'STUDIO-RING',
        'category_id': 'test-category', 'images': [], 'description': '', 'size_guide': '',
        'variants': [{'id': 'ring-18', 'size': '54', 'weight_mg': 2400, 'karat': 18,
                      'price': 25000000, 'compare_price': 0, 'stock': 2}],
        'active': True, 'featured': False,
    }
    assert web.post('/api/admin/products', json={**body, 'studio_model_url': 'https://example.com/ring.glb'}).status_code == 422
    assert web.post('/api/admin/products', json={**body, 'studio_model_url': private['url']}).status_code == 422

    created = web.post('/api/admin/products', json={**body, 'studio_model_url': model['url']})
    assert created.status_code == 201, created.text
    first = created.json()
    assert first['studio_model_url'] == model['url']
    assert web.get('/api/products/studio-ring').json()['studio_model_url'] == model['url']

    second_body = {**body, 'name': 'انگشتر مشترک', 'slug': 'studio-ring-shared', 'sku': 'STUDIO-RING-2',
                   'studio_model_url': model['url']}
    second_response = web.post('/api/admin/products', json=second_body)
    assert second_response.status_code == 201, second_response.text
    second = second_response.json()

    legacy_edit = {key: value for key, value in first.items() if key != 'studio_model_url'}
    preserved = web.put(f"/api/admin/products/{first['id']}", json=legacy_edit)
    assert preserved.status_code == 200, preserved.text
    assert preserved.json()['studio_model_url'] == model['url']

    cleared_first = web.put(f"/api/admin/products/{first['id']}", json={**preserved.json(), 'studio_model_url': ''})
    assert cleared_first.status_code == 200, cleared_first.text
    assert cleared_first.json()['studio_model_url'] == ''
    assert web.get(model['url']).status_code == 200

    deleted_second = web.post('/api/admin/products/bulk/delete', json={
        'products': [{'id': second['id'], 'revision': second['revision']}],
    })
    assert deleted_second.status_code == 200, deleted_second.text
    assert web.get(model['url']).status_code == 404


def test_public_site_content_rejects_private_and_missing_media(web):
    admin(web)
    stored = web.get('/api/store').json()
    pdf = web.post('/api/admin/media', files={'file': ('private.pdf', b'%PDF-1.4\nSample', 'application/pdf')})
    assert pdf.status_code == 201, pdf.text
    private = pdf.json()['url']
    missing = f'/api/media/{uuid4()}/content'

    settings_path = '/api/admin/settings'
    changed = {**stored, 'support_phone': stored['support_phone'] or '09121112222'}
    for media_fields in ({'hero_image': private}, {'logo': missing}, {'editorial_images': [private]}):
        assert web.put(settings_path, json={**changed, **media_fields}).status_code == 422
        assert web.get('/api/store').json() == stored

    sections = '/api/admin/about/sections'
    image = {'type': 'image', 'config': {'image_url': '/media/zarrin-hero-new.png'}}
    created = web.post(sections, json=image)
    assert created.status_code == 201, created.text
    section_path = sections + '/' + created.json()['id']
    try:
        assert web.put(section_path, json={**image, 'config': {'image_url': private}}).status_code == 422
        team = {'type': 'team_members', 'config': {'members': [{'name': 'Team member', 'image_url': missing}]}}
        assert web.post(sections, json=team).status_code == 422
        public_about = web.get('/api/about').json()['sections']
        assert next(row for row in public_about if row['id'] == created.json()['id'])['config']['image_url'] == image['config']['image_url']
    finally:
        web.delete(section_path)


def test_about_sections_append_after_deletion_creates_an_ordering_gap(web):
    admin(web)
    endpoint = '/api/admin/about/sections'
    created = []

    def add_section(title):
        response = web.post(endpoint, json={'type': 'text', 'config': {'title': title}})
        assert response.status_code == 201, response.text
        section = response.json()
        created.append(section['id'])
        return section

    try:
        removed = add_section('Removed section')
        last = add_section('Last existing section')
        assert web.delete(f"{endpoint}/{removed['id']}").status_code == 200
        added = add_section('New section')
        assert added['sort_order'] == last['sort_order'] + 1
        shown = web.get('/api/about').json()['sections']
        assert [row['id'] for row in shown if row['id'] in created] == [last['id'], added['id']]
    finally:
        for section_id in created:
            web.delete(f'{endpoint}/{section_id}')


def test_about_footer_selection_preserves_page_content_and_visibility(web):
    admin(web)
    endpoint = '/api/admin/about/sections'
    created = []

    def public_ids(path):
        return [row['id'] for row in web.get(path).json()['sections'] if row['id'] in created]

    try:
        for title in ('First section', 'Second section', 'Page only'):
            section = web.post(endpoint, json={'config': {'title': title}})
            assert section.status_code == 201, section.text
            created.append(section.json()['id'])

        first, second, page_only = created
        assert public_ids('/api/about?footer=true') == []
        for section_id in (second, first):
            visible = web.patch(f'{endpoint}/{section_id}/footer', json={'show_in_footer': True})
            assert visible.status_code == 200 and visible.json()['show_in_footer'] is True
        assert public_ids('/api/about?footer=true') == [first, second]
        assert public_ids('/api/about') == created

        hidden = web.put(f'{endpoint}/{first}', json={'is_active': False, 'config': {'title': 'First section'}})
        assert hidden.status_code == 200 and hidden.json()['show_in_footer'] is True
        assert public_ids('/api/about?footer=true') == [second]

        assert web.patch(f'{endpoint}/{second}/footer', json={'show_in_footer': False}).status_code == 200
        assert public_ids('/api/about?footer=true') == []
        assert public_ids('/api/about') == [second, page_only]

        login(web)
        assert web.patch(f'{endpoint}/{page_only}/footer', json={'show_in_footer': True}).status_code == 403
    finally:
        db.about_sections.delete_many({'id': {'$in': created}})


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


def test_coupon_expiry_round_trips_in_a_format_the_store_and_admin_can_read(web):
    admin(web)
    coupon = {'code': 'DATED', 'percent': 10, 'expires_at': '20991231T233000+0330'}
    created = web.post('/api/admin/coupons', json=coupon)
    assert created.status_code == 201, created.text
    assert created.json()['expires_at'] == '2099-12-31T20:00:00+00:00'
    rows = web.get('/api/admin/coupons', params={'q': 'DATED', 'status': 'usable', 'page': 1}).json()
    assert rows['total'] == 1
    assert web.post('/api/cart/quote', json=payload(coupon='DATED')).status_code == 200

    updated = web.put(f"/api/admin/coupons/{created.json()['id']}", json={**coupon, 'expires_at': '2099-12-31T06:00:00-08:00'})
    assert updated.status_code == 200, updated.text
    assert updated.json()['expires_at'] == '2099-12-31T14:00:00+00:00'


@pytest.mark.parametrize('field', ['min_total', 'max_discount', 'usage_limit'])
def test_coupon_writes_reject_values_outside_the_database_integer_range(web, field):
    manager = browser(raise_server_exceptions=False)
    admin(manager)
    endpoint = '/api/admin/coupons'
    current = {'code': 'SIZEBOUND', 'percent': 10, field: 2**63 - 1}
    created = manager.post(endpoint, json=current)
    assert created.status_code == 201, created.text
    assert created.json()[field] == 2**63 - 1

    invalid = {**current, field: 2**63}
    assert manager.post(endpoint, json={**invalid, 'code': 'TOOLARGE'}).status_code == 422
    path = f"{endpoint}/{created.json()['id']}"
    assert manager.put(path, json=invalid).status_code == 422
    assert db.coupons.find_one({'code': 'SIZEBOUND'})[field] == 2**63 - 1
    assert db.coupons.find_one({'code': 'TOOLARGE'}) is None


@pytest.mark.parametrize('expiry', ['2000-01-01T00:00:00', 'unknown'])
def test_unusable_legacy_coupon_expiry_does_not_break_cart_quotes(web, expiry):
    db.coupons.update_one({'code': 'TEST10'}, {'$set': {'expires_at': expiry}})
    assert web.post('/api/cart/quote', json=payload(coupon='TEST10')).status_code == 422


def test_catalogue_search_matches_persian_and_arabic_letters_and_digits(web):
    db.products.update_one({'id': PRODUCT['id']}, {'$set': {'name': 'هودی کد ۱۲۳', 'sku': 'ITEM-۱۲۳'}})
    for query in ('هودي كد ١٢٣', 'هودی کد 123', 'ITEM-123', 'ITEM-۱۲۳'):
        result = web.get('/api/products', params={'q': query}).json()
        assert [item['id'] for item in result['items']] == [PRODUCT['id']]


def test_product_lookup_distinguishes_matching_slug_and_product_id(web):
    other_product = {**PRODUCT, 'id': 'different-product', 'sku': 'OTHER-1', 'slug': PRODUCT['id']}
    db.products.update_one({'id': PRODUCT['id']}, {'$set': {'slug': 'different-slug'}})
    db.products.insert_one(other_product)
    endpoint = '/api/products/' + PRODUCT['id']
    assert web.get(endpoint, params={'by': 'slug'}).json()['id'] == other_product['id']
    assert web.get(endpoint, params={'by': 'id'}).json()['id'] == PRODUCT['id']
    assert web.get('/api/products/different-slug').json()['id'] == PRODUCT['id']

    db.products.update_one({'id': PRODUCT['id']}, {'$set': {'active': False}})
    assert web.get(endpoint, params={'by': 'id'}).status_code == 404
    assert web.get(endpoint, params={'by': 'slug'}).json()['id'] == other_product['id']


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


def test_health_returns_unavailable_for_a_missing_bucket_or_database(web, monkeypatch):
    from types import SimpleNamespace
    from pymongo.errors import ConnectionFailure
    from backend import main

    assert storage.bucket_exists(config.minio_bucket)
    assert web.get('/api/health').json()['status'] == 'ok'

    with monkeypatch.context() as patch:
        patch.setattr(main.health_storage, 'bucket_exists', lambda _: False)
        response = web.get('/api/health')
        assert response.status_code == 503
        assert response.headers['cache-control'] == 'no-store'
        assert response.json() == {
            'status': 'degraded', 'database': 'ok', 'storage': 'unavailable', 'environment': 'test',
        }

    def ping_fails(_):
        raise ConnectionFailure('simulated outage')

    monkeypatch.setattr(main, 'client', SimpleNamespace(admin=SimpleNamespace(command=ping_fails)))
    response = web.get('/api/health')
    assert response.status_code == 503
    assert response.json() == {
        'status': 'degraded', 'database': 'unavailable', 'storage': 'ok', 'environment': 'test',
    }


def test_deployment_normalizes_origins_to_the_values_sent_by_browsers():
    from backend.config import Settings

    settings = Settings(
        app_origin=' HTTPS://Store.Example:443/ , https://store.example, http://[0:0::1]:3000 ',
        api_public_url=' https://Callback.Example:443/ ',
    )
    settings.validate_deployment()
    assert settings.allowed_origins == ['https://store.example', 'http://[::1]:3000']
    assert settings.app_origin == 'https://store.example'
    assert settings.api_public_url == 'https://callback.example'
    settings.validate_deployment()
    assert settings.allowed_origins == ['https://store.example', 'http://[::1]:3000']


@pytest.mark.parametrize('origin', ['https://example.test:bad', 'https://example.test:65536', 'https://example.test:0', 'https://example.test/path'])
def test_deployment_rejects_invalid_public_origins(origin):
    from backend.config import Settings

    with pytest.raises(RuntimeError, match='plain HTTP'):
        Settings(app_origin=origin).validate_deployment()


def test_production_rejects_development_integrations():
    from backend.config import Settings
    settings=Settings(app_env='production',app_origin='https://store.example',api_public_url='https://store.example',seed_demo=False)
    with pytest.raises(RuntimeError,match='Development'):settings.validate_deployment()


def test_integration_configuration_trims_credentials_and_rejects_a_blank_merchant():
    from backend.config import Settings

    settings = Settings(
        sms_provider='farazsms', farazsms_api_key='  sample-key  ',
        farazsms_line_number=' 90008361 ', farazsms_otp_variable=' code ',
        payment_provider='zarinpal', zarinpal_merchant_id='  sample-merchant  ',
    )
    settings.validate_deployment()
    assert settings.farazsms_api_key == 'sample-key'
    assert settings.farazsms_line_number == '90008361'
    assert settings.farazsms_otp_variable == 'code'
    assert settings.zarinpal_merchant_id == 'sample-merchant'

    with pytest.raises(RuntimeError, match='ZARINPAL_MERCHANT_ID'):
        Settings(payment_provider='zarinpal', zarinpal_merchant_id='  ').validate_deployment()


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
    old_cookie=web.cookies.get(ACCESS_COOKIE)
    response=web.put('/api/me/credentials',json={'username':'  Zarrin.Fan  ','email':' FAN@Example.com ','new_password':'customer-password-123'})
    assert response.status_code==200,response.text
    assert response.json()['username']=='zarrin.fan' and response.json()['email']=='fan@example.com'
    assert response.json()['has_password'] and 'password_hash' not in response.text
    assert response.json()['id']==account['id'] and response.json()['role']=='customer'
    assert web.cookies.get(ACCESS_COOKIE)!=old_cookie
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
    other=browser()
    assert other.post('/api/auth/login',json={'email':'fan@example.com','password':'customer-password-123'}).status_code==200
    from backend.security import issue_tokens
    from fastapi import Response
    original=db.users.find_one({'id':account['id']})
    body={'username':'new.fan','email':'new@example.com','new_password':'new-customer-password-123','current_password':'wrong-password'}
    failed=web.put('/api/me/credentials',json=body)
    assert failed.status_code==403 and db.users.find_one({'id':account['id']})==original
    changed=web.put('/api/me/credentials',json={**body,'current_password':'customer-password-123'})
    assert changed.status_code==200,changed.text
    assert other.get('/api/me').status_code==401
    assert other.post('/api/auth/refresh').status_code==401
    # A login that read the old password hash can finish after the credentials change.
    late_login = Response()
    issue_tokens(original, late_login)
    late_cookies = '; '.join(
        value.decode().split(';', 1)[0]
        for key, value in late_login.raw_headers if key == b'set-cookie'
    )
    assert other.get('/api/me', headers={'Cookie': late_cookies}).status_code==401
    assert other.post('/api/auth/refresh', headers={'Cookie': late_cookies}).status_code==401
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
    other = browser()
    assert other.post('/api/auth/login', json=current_password).status_code == 200
    changed = web.put('/api/me/password/reset', json=reset)
    assert changed.status_code == 200, changed.text
    assert db.otps.find_one({'phone': phone}) is None
    assert web.get('/api/me').json()['id'] == account['id']
    assert other.get('/api/me').status_code == 401
    assert web.put('/api/me/password/reset', json=reset).status_code == 400
    assert other.post('/api/auth/login', json=current_password).status_code == 401
    assert other.post('/api/auth/login', json={**current_password, 'password': new_password}).status_code == 200


@pytest.mark.parametrize('legacy_hash', [None, ''])
def test_customer_without_a_password_can_add_one_to_a_legacy_account(web, legacy_hash):
    account = login(web)
    db.users.update_one({'id': account['id']}, {'$set': {'password_hash': legacy_hash}})
    assert web.get('/api/me').json()['has_password'] is False
    updated = web.put('/api/me/credentials', json={
        'username': 'legacy.customer', 'new_password': 'first-customer-password-123',
    })
    assert updated.status_code == 200, updated.text
    assert updated.json()['has_password'] is True
    assert web.post('/api/auth/login', json={
        'identifier': 'legacy.customer', 'password': 'first-customer-password-123',
    }).status_code == 200


def test_login_identifiers_are_unique_and_optional_fields_are_not_empty_strings(web):
    first=set_customer_credentials(web)
    other=browser();second=login(other,'09123334444')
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
    web.cookies.clear();before=db.refresh_tokens.count_documents({})
    failed=web.post('/api/auth/login',json={'identifier':'login.user','password':'customer-password-123'})
    missing=web.post('/api/auth/login',json={'identifier':'unknown.user','password':'customer-password-123'})
    assert failed.status_code==missing.status_code==401
    assert failed.json()['detail'].startswith('نام کاربری، ایمیل یا رمز عبور نادرست است.')
    assert missing.json()['detail'].startswith('نام کاربری، ایمیل یا رمز عبور نادرست است.')
    assert '۴ تلاش دیگر' in failed.json()['detail'] and '۳ تلاش دیگر' in missing.json()['detail']
    assert db.refresh_tokens.count_documents({})==before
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


def test_admin_payment_queue_reuses_verification_and_keeps_unfinished_payments_open(web, monkeypatch):
    import httpx

    monkeypatch.setattr(config, 'payment_provider', 'zarinpal')
    monkeypatch.setattr(config, 'zarinpal_merchant_id', 'test-merchant')
    calls = []
    settled = False

    def gateway(url, **options):
        operation = url.rsplit('/', 1)[1]
        calls.append(operation)
        match operation:
            case 'request.json':
                result = {'data': {'code': 100, 'authority': 'QUEUE-AUTH'}}
            case 'verify.json':
                assert options['json']['amount'] == 1850000
                result = {'data': {'code': 100, 'ref_id': 123456}} if settled else {'errors': {'code': -51}}
            case 'inquiry.json':
                result = {'data': {'code': 100, 'status': 'IN_BANK'}}
            case _:
                raise AssertionError(operation)
        return httpx.Response(200, json=result, request=httpx.Request('POST', url))

    monkeypatch.setattr(httpx, 'post', gateway)
    checkout_customer(web)
    waiting = web.post('/api/orders', json=payload()).json()
    order_id = waiting['id']
    other_order = web.post('/api/orders', json=payload()).json()
    queue_url = '/api/admin/orders/payment-queue'
    recheck_url = f'/api/admin/orders/{order_id}/verify-payment'
    assert web.get(queue_url).status_code == 403
    assert web.post(recheck_url).status_code == 403
    assert web.post(f'/api/orders/{order_id}/pay').status_code == 200
    admin(web)

    queued = web.get(queue_url).json()['items']
    assert [row['id'] for row in queued] == [order_id]
    assert queued[0]['payment_review']['state'] == 'waiting'
    assert 'QUEUE-AUTH' not in json.dumps(queued)
    assert web.post(f"/api/admin/orders/{other_order['id']}/verify-payment").status_code == 404

    review = web.post(recheck_url).json()
    assert review['state'] == 'unconfirmed' and review['gateway_status'] == 'IN_BANK'
    assert review['last_checked_at']
    assert db.orders.find_one({'id': order_id})['status'] == 'verifying'
    queued = web.get(queue_url).json()
    assert queued['total'] == 1
    retry_at = review['retry_at']
    assert retry_at and queued['items'][0]['payment_review']['retry_at'] == retry_at
    for _ in range(10):
        retry = web.post(recheck_url)
        assert retry.status_code == 200 and retry.json()['retry_at'] == retry_at
    assert calls == ['request.json', 'verify.json', 'inquiry.json']

    db.orders.update_one({'id': order_id}, {'$set': {'verification_started': now() - timedelta(minutes=2)}})
    settled = True
    review = web.post(recheck_url).json()
    assert review['state'] == 'confirmed' and review['ref_id'] == '123456'
    assert review['retry_at'] is None
    assert not review['can_recheck']
    assert web.get(queue_url).json()['total'] == 0
    assert web.get(f'/api/admin/orders/{order_id}').json()['status'] == 'paid'


def test_gateway_verifies_server_amount_and_is_idempotent(web,monkeypatch):
    import httpx
    import backend.main as main
    monkeypatch.setattr(config,'payment_provider','zarinpal')
    monkeypatch.setattr(config,'zarinpal_merchant_id','test-merchant')
    monkeypatch.setattr(config, 'zarinpal_sandbox', True)
    checkout_customer(web);order=web.post('/api/orders',json=payload()).json();calls=[]
    monkeypatch.setattr(main, 'dispatch_order_sms', lambda: None)
    monkeypatch.setattr(config, 'sms_provider', 'farazsms')
    manager = browser()
    admin(manager)
    set_sms_patterns(manager, paid='pattern-paid')
    def gateway(url,**kwargs):
        assert kwargs['headers']['Accept'] == 'application/json'
        calls.append((url,kwargs['json']))
        result={'code':100,'authority':'TEST-AUTH'} if '/request.' in url else {'code':100,'ref_id':123456}
        return httpx.Response(200,json={'data':result},request=httpx.Request('POST',url))
    monkeypatch.setattr(httpx,'post',gateway)
    payment = web.post(f"/api/orders/{order['id']}/pay")
    assert payment.status_code == 200
    assert payment.json()['url'] == 'https://sandbox.zarinpal.com/pg/StartPay/TEST-AUTH'
    assert calls[0][0] == 'https://sandbox.zarinpal.com/pg/v4/payment/request.json'
    assert calls[0][1]['amount'] == 1850000 and calls[0][1]['currency'] == 'IRR'
    assert web.get(f"/api/payments/callback/{order['id']}?Authority=FAKE&Status=OK",follow_redirects=False).status_code==404
    assert db.order_sms.count_documents({}) == 0
    returned = browser().get(
        f"/api/payments/callback/{order['id']}?Authority=TEST-AUTH&Status=OK",
        follow_redirects=False,
    )
    assert returned.status_code == 303
    assert returned.headers['location'] == f"{config.app_origin}/account/orders/{order['id']}?payment=success"
    assert calls[1] == (
        'https://sandbox.zarinpal.com/pg/v4/payment/verify.json',
        {'merchant_id': 'test-merchant', 'authority': 'TEST-AUTH', 'amount': 1850000},
    )
    paid = db.orders.find_one({'id': order['id']})
    assert paid['status'] == 'paid' and paid['payment']['ref_id'] == '123456'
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


@pytest.mark.parametrize('late_result', ['failed', 'paid'])
def test_expired_verification_worker_leaves_new_claim_intact(web, monkeypatch, late_result):
    import httpx

    checkout_customer(web)
    order = web.post('/api/orders', json=payload(coupon='TEST10')).json()
    monkeypatch.setattr(config, 'payment_provider', 'zarinpal')
    order_id = order['id']
    db.orders.update_one({'id': order_id}, {'$set': {
        'payment': {'provider': 'zarinpal', 'authority': 'VERIFY-CLAIM'},
        'expires_at': now() - timedelta(minutes=1),
        'status': 'verifying',
        'verification_started': now() - timedelta(minutes=4),
    }})
    next_started = now() + timedelta(minutes=2)

    def delayed_gateway(url, **options):
        db.orders.update_one({'id': order_id}, {'$set': {'verification_started': next_started}})
        if late_result == 'paid':
            return httpx.Response(200, json={'data': {'code': 100, 'ref_id': 123}})
        if '/inquiry.' in url:
            return httpx.Response(200, json={'data': {'code': 100, 'status': 'FAILED'}})
        return httpx.Response(200, json={'errors': {'code': -51}})

    monkeypatch.setattr(httpx, 'post', delayed_gateway)
    checked = web.post(f'/api/orders/{order_id}/verify-payment')
    assert checked.status_code == 200
    assert checked.json()['status'] == 'verifying'
    assert not checked.json()['payment'].get('retryable')
    assert 'ref_id' not in checked.json()['payment']
    assert db.products.find_one({'id': PRODUCT['id']})['pack']['stock'] == 2
    assert db.coupons.find_one({'code': 'TEST10'})['used'] == 1


@pytest.mark.parametrize('failure', ['timeout', 'invalid-reference'])
def test_uncertain_gateway_result_keeps_stock_reserved_until_reconciled(web, monkeypatch, failure):
    import httpx
    from backend.main import reconcile_payments
    monkeypatch.setattr(config,'payment_provider','zarinpal')
    checkout_customer(web);order=web.post('/api/orders',json=payload()).json()
    db.orders.update_one({'id':order['id']},{'$set':{'payment':{'authority':'TEST-AUTH','provider':'zarinpal','url':'https://sandbox.zarinpal.com'},'expires_at':now()+timedelta(minutes=1)}})
    def uncertain(url, **kwargs):
        if failure == 'timeout':
            raise httpx.ReadTimeout('test timeout')
        return httpx.Response(200, json={'data': {'code': 100, 'ref_id': True}}, request=httpx.Request('POST', url))

    monkeypatch.setattr(httpx, 'post', uncertain)
    web.get(f"/api/payments/callback/{order['id']}?Authority=TEST-AUTH&Status=OK",follow_redirects=False)
    assert db.orders.find_one({'id':order['id']})['status']=='verifying'
    db.orders.update_one({'id':order['id']},{'$set':{'expires_at':now()-timedelta(minutes=1),'verification_started':now()-timedelta(minutes=2)}})
    expire_orders()
    assert db.products.find_one({'id':'test-product'})['pack']['stock']==2
    def success(url,**kwargs):return httpx.Response(200,json={'data':{'code':101,'ref_id':654321}},request=httpx.Request('POST',url))
    monkeypatch.setattr(httpx,'post',success);reconcile_payments()
    assert db.orders.find_one({'id':order['id']})['status']=='paid'


def test_reconciliation_reaches_waiting_orders_past_the_first_batch(web, monkeypatch):
    from backend import payments

    monkeypatch.setattr(config, 'payment_provider', 'zarinpal')
    clock = now()
    monkeypatch.setattr(payments, 'now', lambda: clock)
    db.orders.insert_many([
        {
            'id': f'reconcile-{index}', 'number': f'RECONCILE-{index}',
            'user_id': 'reconcile-customer', 'idempotency_key': str(index),
            'status': 'verifying', 'verification_started': clock - timedelta(minutes=5),
            'payment': {'provider': 'zarinpal', 'authority': f'AUTH-{index}'},
        }
        for index in range(51)
    ])
    attempted = set()

    def uncertain(order):
        attempted.add(order['id'])
        raise ValueError('Verification remains uncertain')

    monkeypatch.setattr(payments, 'verify_gateway_payment', uncertain)
    payments.reconcile_payments()
    assert len(attempted) == 50
    clock += timedelta(minutes=2)
    payments.reconcile_payments()
    assert len(attempted) == 51


def test_order_expiry_runs_while_gateway_reconciliation_is_waiting(web, monkeypatch):
    import asyncio
    from types import SimpleNamespace
    from backend import main

    async def check_workers():
        reconciling = asyncio.Event()
        expired = asyncio.Event()
        release_gateway = asyncio.Event()

        async def run_job(job, *args):
            if job is main.reconcile_payments:
                reconciling.set()
                await release_gateway.wait()
            elif job is main.expire_orders:
                expired.set()

        monkeypatch.setattr(main, 'run_in_threadpool', run_job)
        monkeypatch.setattr(main, 'client', SimpleNamespace(close=lambda: None))
        async with main.lifespan(main.app):
            await asyncio.wait_for(reconciling.wait(), timeout=1)
            await asyncio.wait_for(expired.wait(), timeout=1)

    asyncio.run(check_workers())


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
    oversized_range = web.get(media['url'], headers={'Range': f'bytes={"9" * 32}-'})
    assert oversized_range.status_code == 416
    assert oversized_range.headers['content-range'] == f'bytes */{len(content)}'
    assert oversized_range.headers['cache-control'] == 'no-store'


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
    other=browser();login(other,'09123334444')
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


def test_checkout_normalizes_a_formatted_recipient_phone(web):
    checkout_customer(web)
    body = {**payload(), 'address': {**ADDRESS, 'phone': '+۹۸ ۹۱۲-۱۱۱-۲۲۲۲'}}
    result = web.post('/api/orders', json=body)
    assert result.status_code == 201, result.text
    assert result.json()['address']['phone'] == ADDRESS['phone']


def test_concurrent_address_deletion_cannot_leave_a_dangling_default(web, monkeypatch):
    account = checkout_customer(web)
    other = browser(cookies=web.cookies)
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
    manager = browser()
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
    manager = browser()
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
    gateway_operations = []

    def gateway(url,**kwargs):
        assert url.startswith('https://payment.zarinpal.com/pg/v4/payment/')
        gateway_operations.append(url.rsplit('/', 1)[-1])
        if '/inquiry.' not in url:assert kwargs['json']['amount']==1850000
        if '/request.' in url:
            requests.append(kwargs['json']);body={'data':{'code':100,'authority':'AUTH'+str(len(requests))}}
        elif '/inquiry.' in url:body={'data':{'code':100,'status':'FAILED'}}
        else:body={'data':{},'errors':{'code':-51}}
        return httpx.Response(200,json=body,request=httpx.Request('POST',url))
    monkeypatch.setattr(httpx,'post',gateway)
    first=web.post(f'/api/orders/{oid}/pay');assert first.status_code==200
    assert first.json()['url']=='https://payment.zarinpal.com/pg/StartPay/AUTH1'
    assert requests[0]['callback_url']==config.api_public_url+f'/api/payments/callback/{oid}'
    callback = web.get(f'/api/payments/callback/{oid}?Authority=AUTH1&Status=NOK', follow_redirects=False)
    assert callback.headers['cache-control'] == 'no-store'
    assert callback.headers['referrer-policy'] == 'no-referrer'
    result=web.get('/api/orders/'+oid).json();assert result['status']=='pending' and result['payment']['retryable']
    assert gateway_operations == ['request.json', 'inquiry.json']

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


def test_unpaid_development_order_can_start_live_payment_and_reuse_its_authority(web, monkeypatch):
    import httpx

    checkout_customer(web)
    order = web.post('/api/orders', json=payload()).json()
    order_id = order['id']
    pay_url = f'/api/orders/{order_id}/pay'
    assert web.post(pay_url).json()['url'] == f'/payment/{order_id}'
    previous = db.orders.find_one({'id': order_id})['payment']
    assert previous['provider'] == 'development'

    monkeypatch.setattr(config, 'payment_provider', 'zarinpal')
    monkeypatch.setattr(config, 'zarinpal_sandbox', False)
    requests = []

    def gateway(url, **kwargs):
        requests.append(url)
        return httpx.Response(
            200, json={'data': {'code': 100, 'authority': 'LIVE-AUTHORITY'}},
            request=httpx.Request('POST', url),
        )

    monkeypatch.setattr(httpx, 'post', gateway)
    expected = {'url': 'https://payment.zarinpal.com/pg/StartPay/LIVE-AUTHORITY'}
    assert web.post(pay_url).json() == expected
    assert web.post(f'/api/payments/development/{order_id}').status_code == 404
    saved = db.orders.find_one({'id': order_id})
    assert saved['payment']['authority'] == 'LIVE-AUTHORITY'
    assert saved['payment']['provider'] == 'zarinpal'

    # Reuse a live authority even when it was stored with the previous host.
    db.orders.update_one(
        {'id': order_id},
        {'$set': {'payment.url': 'https://www.zarinpal.com/pg/StartPay/LIVE-AUTHORITY'}},
    )
    assert web.post(pay_url).json() == expected
    assert requests == ['https://payment.zarinpal.com/pg/v4/payment/request.json']
    assert db.products.find_one({'id': PRODUCT['id']})['pack']['stock'] == 2


def test_expired_bank_payment_is_checked_even_without_callback(web,monkeypatch):
    import httpx
    from backend.main import reconcile_payments
    monkeypatch.setattr(config,'payment_provider','zarinpal')
    checkout_customer(web);order=web.post('/api/orders',json=payload()).json();oid=order['id']
    db.orders.update_one({'id':oid},{'$set':{'payment':{'provider':'zarinpal','authority':'LATE-AUTH','url':'https://sandbox.zarinpal.com'},'expires_at':now()-timedelta(minutes=1)}})
    expire_orders()
    assert db.orders.find_one({'id':oid})['status']=='pending'
    assert db.products.find_one({'id':'test-product'})['pack']['stock']==2
    def gateway(url,**kwargs):return httpx.Response(200,json={'data':{'code':100,'ref_id':876543}},request=httpx.Request('POST',url))
    monkeypatch.setattr(httpx,'post',gateway);reconcile_payments()
    assert db.orders.find_one({'id':oid})['status']=='paid'
    assert db.products.find_one({'id':'test-product'})['pack']['stock']==2


def test_unsuccessful_expired_payment_restores_inventory_after_verification(web,monkeypatch):
    import httpx
    from backend.main import reconcile_payments
    monkeypatch.setattr(config,'payment_provider','zarinpal')
    checkout_customer(web);order=web.post('/api/orders',json=payload(coupon='TEST10')).json();oid=order['id']
    db.orders.update_one({'id':oid},{'$set':{'payment':{'provider':'zarinpal','authority':'UNPAID','url':'https://sandbox.zarinpal.com'},'expires_at':now()-timedelta(minutes=1)}})
    def gateway(url,**kwargs):
        if '/inquiry.' in url:
            return httpx.Response(200, json={'data': {'code': 100, 'status': 'FAILED'}}, request=httpx.Request('POST', url))
        return httpx.Response(422, json={'errors': {'code': -51}}, request=httpx.Request('POST', url))
    monkeypatch.setattr(httpx,'post',gateway);reconcile_payments();expire_orders();expire_orders()
    assert db.orders.find_one({'id':oid})['status']=='expired'
    assert db.products.find_one({'id':'test-product'})['pack']['stock']==3
    assert db.coupons.find_one({'code':'TEST10'})['used']==0


@pytest.mark.parametrize(('gateway_state', 'callback_status'), [
    ('IN_BANK', 'NOK'), ('PAID', 'NOK'), ('VERIFIED', ''), ('UNKNOWN', 'unexpected'),
])
def test_unfinished_bank_payment_cannot_be_retried_or_cancelled(web, monkeypatch, gateway_state, callback_status):
    import httpx
    monkeypatch.setattr(config,'payment_provider','zarinpal')
    checkout_customer(web);order=web.post('/api/orders',json=payload(coupon='TEST10')).json();oid=order['id']
    db.orders.update_one({'id':oid},{'$set':{'payment':{'provider':'zarinpal','authority':'ACTIVE','url':'https://sandbox.zarinpal.com'}}})
    calls = []

    def gateway(url,**kwargs):
        calls.append(url.rsplit('/', 1)[-1])
        body={'data':{'code':100,'status':gateway_state}} if '/inquiry.' in url else {'errors':{'code':-51}}
        return httpx.Response(200,json=body,request=httpx.Request('POST',url))
    monkeypatch.setattr(httpx,'post',gateway)
    # Even a forged NOK callback must not permit a second bank charge.
    result=web.get(f'/api/payments/callback/{oid}?Authority=ACTIVE&Status={callback_status}',follow_redirects=False)
    assert result.status_code==303
    assert web.get('/api/orders/'+oid).json()['status']=='verifying'
    assert web.post(f'/api/orders/{oid}/pay').status_code==409
    assert web.post(f'/api/orders/{oid}/cancel').status_code==409
    expire_orders()
    assert db.products.find_one({'id':'test-product'})['pack']['stock']==2
    assert db.coupons.find_one({'code':'TEST10'})['used']==1
    assert calls == ['inquiry.json']


@pytest.mark.parametrize('gateway_state', ['FAILED', 'IN_BANK'])
def test_admin_cancellation_checks_the_outstanding_bank_payment(web, monkeypatch, gateway_state):
    import httpx

    checkout_customer(web)
    order = web.post('/api/orders', json=payload(coupon='TEST10')).json()
    db.orders.update_one({'id': order['id']}, {'$set': {
        'payment': {'provider': 'zarinpal', 'authority': 'ADMIN-CANCEL', 'sandbox': True},
    }})
    manager = browser()
    admin(manager)
    monkeypatch.setattr(config, 'payment_provider', 'zarinpal')
    operations = []

    def gateway(url, **kwargs):
        operation = url.rsplit('/', 1)[-1]
        operations.append(operation)
        body = {'data': {'code': 100, 'status': gateway_state}} if operation == 'inquiry.json' else {'errors': {'code': -51}}
        return httpx.Response(200, json=body, request=httpx.Request('POST', url))

    monkeypatch.setattr(httpx, 'post', gateway)
    response = manager.patch(f"/api/admin/orders/{order['id']}", json={'status': 'cancelled'})
    saved = web.get(f"/api/orders/{order['id']}").json()
    confirmed = gateway_state == 'FAILED'
    assert response.status_code == (200 if confirmed else 409)
    assert operations == ['verify.json', 'inquiry.json']
    assert saved['status'] == ('cancelled' if confirmed else 'verifying')
    assert db.products.find_one({'id': PRODUCT['id']})['pack']['stock'] == (3 if confirmed else 2)
    assert db.coupons.find_one({'code': 'TEST10'})['used'] == (0 if confirmed else 1)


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
    other=browser();login(other,'09123334444')
    assert other.post(f'/api/orders/{oid}/verify-payment').status_code==404
    def success(url,**kwargs):return httpx.Response(200,json={'data':{'code':101,'ref_id':777}},request=httpx.Request('POST',url))
    monkeypatch.setattr(httpx,'post',success)
    response=web.post(f'/api/orders/{oid}/verify-payment')
    assert response.json()['status']=='paid' and response.json()['payment']['ref_id']=='777'
    assert 'secret-merchant' not in response.text


def test_deployment_readiness_is_unavailable_through_the_admin_api(web, monkeypatch):
    from backend.order_sms import load_otp_pattern_code
    from backend.readiness import integration_status

    admin(web)
    assert web.get('/api/admin/integrations').status_code == 404
    monkeypatch.setattr(config,'sms_provider','farazsms')
    monkeypatch.setattr(config,'farazsms_api_key','hidden-api-key')
    monkeypatch.setattr(config,'zarinpal_merchant_id','hidden-merchant')
    assert integration_status(config, load_otp_pattern_code())['sms'] == {
        'provider': 'farazsms', 'configured': False, 'live': False, 'template': '',
    }
    set_sms_patterns(web, otp='approved-pattern')
    data = integration_status(config, load_otp_pattern_code())
    assert not data['ready_for_live']
    assert data['sms']=={'provider':'farazsms','configured':True,'live':True,'template':'approved-pattern'}
    assert 'hidden-api-key' not in json.dumps(data) and 'hidden-merchant' not in json.dumps(data)
    assert 'hidden-api-key' not in web.get('/api/store').text
    from backend.config import Settings
    settings=Settings(app_env='production',app_origin='https://store.example',api_public_url='https://store.example',seed_demo=False,
        sms_provider='farazsms',farazsms_api_key='test',payment_provider='zarinpal',zarinpal_merchant_id='test',zarinpal_sandbox=True)
    with pytest.raises(RuntimeError,match='SANDBOX'):settings.validate_deployment()
    settings.zarinpal_sandbox=False
    settings.jwt_secret=None
    with pytest.raises(RuntimeError, match='JWT_SECRET'):settings.validate_deployment()
    from pydantic import SecretStr
    settings.jwt_secret=SecretStr(os.urandom(32).hex())
    settings.validate_deployment()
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
    product['pack']['price']=110000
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


def test_admin_settings_persist_home_category_selection(web):
    admin(web)
    path = '/api/admin/settings'
    original = web.get('/api/store').json()
    assert original['home_category_ids'] is None
    selected = ['hoodie', 'clothing']
    try:
        updated = web.put(path, json={**original, 'home_category_ids': selected})
        assert updated.status_code == 200, updated.text
        assert web.get('/api/store').json()['home_category_ids'] == selected

        legacy = {key: value for key, value in original.items() if key != 'home_category_ids'}
        assert web.put(path, json=legacy).json()['home_category_ids'] == selected
        for invalid in (['missing-category'], ['hoodie', 'hoodie'], ['a', 'b', 'c', 'd']):
            assert web.put(path, json={**original, 'home_category_ids': invalid}).status_code == 422
        assert web.get('/api/store').json()['home_category_ids'] == selected

        cleared = web.put(path, json={**original, 'home_category_ids': []})
        assert cleared.status_code == 200, cleared.text
        assert web.get('/api/store').json()['home_category_ids'] == []
    finally:
        assert web.put(path, json=original).status_code == 200


def test_admin_settings_publish_and_clear_enamad_embed(web):
    admin(web)
    path = '/api/admin/settings'
    original = web.get('/api/store').json()
    assert original['enamad_url'] == ''

    try:
        verification_url = 'https://trustseal.enamad.ir/?id=123&Code=test-code'
        logo_url = 'https://Trustseal.eNamad.ir/logo.aspx?id=123&amp;Code=test-code'
        snippet = (
            f"<a referrerpolicy='origin' target='_blank' href='{verification_url}'>\n"
            f"  <img referrerpolicy='origin' src='{logo_url}' code='test-code'>\n"
            '</a>'
        )
        escaped_snippet = snippet.replace('<', r'\<').replace('https:', r'https\:').replace('_blank', r'\_blank')
        for value in (verification_url, logo_url, snippet, escaped_snippet):
            updated = web.put(path, json={**original, 'enamad_url': value})
            assert updated.status_code == 200, updated.text
            assert updated.json()['enamad_url'] == verification_url
            assert web.get('/api/store').json()['enamad_url'] == verification_url

        for invalid in (
            'https://trustseal.enamad.ir.evil.example/?id=123&Code=test-code',
            'https://trustseal.enamad.ir/?id=123',
            "<a href='javascript:alert(1)'><img src='https://example.com/logo'></a>",
        ):
            assert web.put(path, json={**original, 'enamad_url': invalid}).status_code == 422
        assert web.get('/api/store').json()['enamad_url'] == verification_url

        cleared = web.put(path, json={**original, 'enamad_url': ''})
        assert cleared.status_code == 200, cleared.text
        assert web.get('/api/store').json()['enamad_url'] == ''
    finally:
        assert web.put(path, json=original).status_code == 200


def test_admin_settings_save_instagram_profile_with_or_without_www(web):
    admin(web)
    path = '/api/admin/settings'
    original = web.get('/api/store').json()
    profile = 'https://www.instagram.com/zarrin_clothingg'

    try:
        for url in ('https://instagram.com/zarrin_clothingg', profile):
            saved = web.put(path, json={**original, 'instagram': url})
            assert saved.status_code == 200, saved.text
            assert web.get('/api/store').json()['instagram'] == url
            assert web.get('/api/contact').json()['social_links']['instagram'] == url

        for url in ('http://www.instagram.com/zarrin_clothingg', 'https://www.instagram.com.example.org/zarrin_clothingg'):
            rejected = web.put(path, json={**original, 'instagram': url})
            assert rejected.status_code == 422
        assert web.get('/api/store').json()['instagram'] == profile

        cleared = web.put(path, json={**original, 'instagram': ''})
        assert cleared.status_code == 200, cleared.text
        assert web.get('/api/contact').json()['social_links']['instagram'] == ''
    finally:
        assert web.put(path, json=original).status_code == 200


def test_coupon_cannot_be_renamed_during_checkout_reservation(web, monkeypatch):
    checkout_customer(web)
    manager = browser()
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


def test_category_reorder_rolls_back_when_a_write_fails(web, monkeypatch):
    from pymongo.collection import Collection
    from pymongo.errors import AutoReconnect

    manager = browser(raise_server_exceptions=False)
    admin(manager)
    endpoint = '/api/admin/categories'
    parent = manager.post(endpoint, json={'name': 'Parent', 'slug': 'reorder-rollback-parent'}).json()['id']
    first, second = [
        manager.post(endpoint, json={'name': name, 'slug': f'reorder-rollback-{name.lower()}', 'parent_id': parent}).json()['id']
        for name in ('First', 'Second')
    ]
    ordering = {'parent_id': parent, 'ordered_ids': [second, first]}
    original_update = Collection.update_one

    def interrupt(collection, query, update, *args, **kwargs):
        if collection == db.categories and query.get('id') == first and 'sort_order' in update.get('$set', {}):
            raise AutoReconnect('Test database connection interrupted')
        return original_update(collection, query, update, *args, **kwargs)

    path = f'{endpoint}/{parent}/children'
    with monkeypatch.context() as patch:
        patch.setattr(Collection, 'update_one', interrupt)
        result = manager.post(f'{endpoint}/reorder', json=ordering)
    assert [(row['id'], row['sort_order']) for row in manager.get(path).json()] == [(first, 0), (second, 1)]
    assert result.status_code == 503, result.text

    assert manager.post(f'{endpoint}/reorder', json=ordering).status_code == 200
    assert [row['id'] for row in manager.get(path).json()] == [second, first]


def test_concurrent_category_moves_cannot_create_a_cycle(web, monkeypatch):
    from threading import Barrier, BrokenBarrierError
    from backend import admin_catalog

    first_manager, second_manager = browser(), browser()
    admin(first_manager)
    admin(second_manager)
    endpoint = '/api/admin/categories'
    first = first_manager.post(endpoint, json={'name': 'First', 'slug': 'first-concurrent-move'}).json()['id']
    second = first_manager.post(endpoint, json={'name': 'Second', 'slug': 'second-concurrent-move'}).json()['id']
    barrier = Barrier(2)
    check_parent = admin_catalog._validate_category_parent

    def check_concurrently(category_id, parent_id, rows):
        check_parent(category_id, parent_id, rows)
        if category_id in (first, second):
            try:
                barrier.wait(timeout=1)
            except BrokenBarrierError:
                pass

    monkeypatch.setattr(admin_catalog, '_validate_category_parent', check_concurrently)
    with ThreadPoolExecutor(max_workers=2) as pool:
        first_move = pool.submit(first_manager.put, f'{endpoint}/{first}', json={'parent_id': second})
        second_move = pool.submit(second_manager.put, f'{endpoint}/{second}', json={'parent_id': first})
        assert sorted([first_move.result().status_code, second_move.result().status_code]) == [200, 400]

    tree = web.get('/api/categories/tree').json()
    root = next(node for node in tree if node['id'] in (first, second))
    assert {root['id'], root['children'][0]['id']} == {first, second}


def test_product_cannot_be_added_while_its_category_is_deleted(web, monkeypatch):
    from threading import Event
    from pymongo.collection import Collection

    creator, remover = browser(), browser()
    admin(creator)
    admin(remover)
    endpoint = '/api/admin/categories'
    category = creator.post(endpoint, json={'name': 'Temporary', 'slug': 'concurrent-removal-category'}).json()['id']
    original_find = Collection.find_one
    checked = Event()
    allow_delete = Event()

    def wait_after_check(collection, query, *args, **kwargs):
        row = original_find(collection, query, *args, **kwargs)
        if collection == db.products and query == {'category_id': category}:
            checked.set()
            assert allow_delete.wait(timeout=5)
        return row

    monkeypatch.setattr(Collection, 'find_one', wait_after_check)
    body = {'name': 'Temporary product', 'slug': 'concurrent-removal-product', 'sku': 'RACE-DELETE', 'category_id': category}
    with ThreadPoolExecutor(max_workers=2) as pool:
        deleting = pool.submit(remover.delete, f'{endpoint}/{category}')
        try:
            assert checked.wait(timeout=5)
            adding = pool.submit(creator.post, '/api/admin/products', json=body)
            try:
                adding.result(timeout=1)
            except TimeoutError:
                pass
        finally:
            allow_delete.set()
        assert deleting.result().status_code == 200
        assert adding.result().status_code == 422
    assert db.products.find_one({'sku': body['sku']}) is None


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


def test_product_rack_visibility_is_opt_in_and_independent_of_its_images(web):
    admin(web)
    collection = '/api/admin/products'
    created = web.post(collection, json={
        'name': 'لباس رگال', 'slug': 'rack-product', 'sku': 'RACK-1',
        'category_id': PRODUCT['category_id'],
        'rack_image': '/media/rack-front.webp', 'rack_side_image': '/media/rack-side.webp',
    })
    assert created.status_code == 201, created.text
    product = created.json()
    assert product['show_on_rack'] is False
    url = f"{collection}/{product['id']}"

    def listed(mode):
        return [item['id'] for item in web.get('/api/products', params={'rack': mode, 'limit': 1}).json()['items']]

    assert listed('selected') == []
    assert listed('automatic') == [PRODUCT['id']]
    enabled = web.put(url, json={**product, 'show_on_rack': True})
    assert enabled.status_code == 200, enabled.text
    assert listed('selected') == [product['id']]
    assert web.get(url).json()['show_on_rack'] is True

    legacy_edit = {key: value for key, value in enabled.json().items() if key != 'show_on_rack'}
    edited = web.put(url, json=legacy_edit)
    assert edited.status_code == 200 and edited.json()['show_on_rack'] is True

    hidden = web.put(url, json={**edited.json(), 'show_on_rack': False})
    assert hidden.status_code == 200, hidden.text
    assert listed('selected') == [] and listed('automatic') == [PRODUCT['id']]
    detail = web.get('/api/products/rack-product').json()
    assert detail['show_on_rack'] is False
    assert detail['rack_image'] == product['rack_image'] and detail['rack_side_image'] == product['rack_side_image']

    unpublished = web.put(url, json={**hidden.json(), 'active': False, 'show_on_rack': True})
    assert unpublished.status_code == 200, unpublished.text
    assert listed('selected') == []


def test_automatic_rack_filters_exact_categories_before_limiting(web):
    db.products.insert_many([
        {
            **PRODUCT, 'id': f'rack-excluded-{index}', 'slug': f'rack-excluded-{index}',
            'sku': f'RACK-EXCLUDED-{index}', 'category_id': 'rack-excluded',
            'created_at': (now() + timedelta(days=1)).isoformat(),
        }
        for index in range(7)
    ])
    response = web.get('/api/products', params={
        'rack': 'automatic', 'limit': 6, 'category_ids': [PRODUCT['category_id'], 'rack-eligible'],
    })
    assert response.status_code == 200
    data = response.json()
    assert data['total'] == 1
    assert [product['id'] for product in data['items']] == [PRODUCT['id']]


@pytest.mark.parametrize('field', ['rack_image', 'rack_side_image'])
def test_product_rack_image_round_trip_and_gallery_cleanup(web, field):
    admin(web)
    url = '/api/admin/products/test-product'
    product = web.get(url).json()
    product['images'] = ['/media/test.webp']

    png = io.BytesIO()
    Image.new('RGBA', (8, 8), (20, 90, 45, 80)).save(png, 'PNG')
    uploaded = web.post('/api/admin/media', files={'file': ('rack.webp.png', png.getvalue(), 'image/png')})
    assert uploaded.status_code == 201, uploaded.text
    rack_image = uploaded.json()['url']
    assert web.put(url, json={**product, field: f'/api/media/{uuid4()}/content'}).status_code == 422
    assert web.put(url, json={**product, field: 'https://example.com/image.webp'}).status_code == 422

    saved = web.put(url, json={**product, field: rack_image})
    assert saved.status_code == 200, saved.text
    assert saved.json()['images'] == product['images']
    assert web.get('/api/products/test-product').json()[field] == rack_image

    legacy = {key: value for key, value in saved.json().items() if key != field}
    unchanged = web.put(url, json={**legacy, 'price': 90000})
    assert unchanged.status_code == 200, unchanged.text
    assert unchanged.json()[field] == rack_image

    cleared = web.put(url, json={**unchanged.json(), field: None})
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()[field] is None
    assert web.get(rack_image).status_code == 200

    illustrated = web.put(url, json={**cleared.json(), 'images': [rack_image], field: rack_image})
    assert illustrated.status_code == 200, illustrated.text
    removed = web.put(url, json={**illustrated.json(), 'images': []})
    assert removed.status_code == 200, removed.text
    assert removed.json().get(field) is None
    assert web.get(rack_image).status_code == 404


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


def test_color_and_size_filters_match_one_pack_part_and_stock_matches_the_pack(web):
    assert web.get('/api/products?color=مشکی&size=M').json()['total']==0
    assert web.get('/api/products?color=سفید&size=M').json()['total']==1
    assert web.get('/api/products?color=سفید&size=M&in_stock=true').json()['total']==1
    assert web.get('/api/products?color=مشکی&size=L&in_stock=true').json()['total']==1
    db.products.update_one({'id': PRODUCT['id']}, {'$set': {'pack.stock': 0}})
    assert web.get('/api/products?color=سفید&size=M&in_stock=true').json()['total']==0
    assert web.get('/api/products?q=test-1').json()['total']==1
    assert web.get('/api/products?min_price=200000&max_price=100000').status_code==422
    assert web.get('/api/products?max_price=1000000000').json()['total'] == 1
    for name in ('min_price', 'max_price'):
        assert web.get('/api/products', params={name: 10**20}).status_code == 422
    facets=web.get('/api/catalogue/filters').json()
    assert set(facets['colors'])=={'مشکی','سفید'} and set(facets['sizes'])=={'L','M','XL'}
    db.products.update_one({'id':'test-product'},{'$set':{'active':False}})
    assert web.get('/api/catalogue/filters').json()=={'colors':[],'sizes':[]}


def test_admin_activity_counts_new_records_and_accepts_idempotent_receipts(web):
    counts_url = '/api/admin/activity-counts'
    assert web.get(counts_url).status_code == 401
    manager = browser()
    admin(manager)
    empty_counts = dict.fromkeys(['orders', 'support', 'contact-messages', 'reviews', 'customers'], 0)
    db.contact_messages.insert_one({'id': 'legacy-contact', 'status': 'new', 'created_at': now()})
    assert manager.get(counts_url).json() == empty_counts

    customer = checkout_customer(web)
    assert '_admin_activity' not in customer
    assert '_admin_activity' not in web.get('/api/me').json()
    assert web.get(counts_url).status_code == 403
    request = payload()
    order = web.post('/api/orders', json=request).json()
    assert order['status'] == 'pending' and '_admin_activity' not in order
    assert web.post('/api/orders', json=request).json()['id'] == order['id']
    dashboard_lists = [('/api/admin/stats', 'recent_orders'), ('/api/admin/dashboard/orders', 'recent')]
    for endpoint, key in dashboard_lists:
        row = next(row for row in manager.get(endpoint).json()[key] if row['id'] == order['id'])
        assert row['unread_version']
        assert '_admin_activity' not in row
    contact = web.post('/api/contact', json={
        'name': 'مشتری آزمایشی', 'email': 'visitor@example.com', 'message': 'در مورد خرید سؤال دارم.',
    }).json()
    customer_row = manager.get('/api/admin/customers').json()[0]
    assert customer_row['id'] == customer['id']
    assert manager.get(counts_url).json() == {**empty_counts, 'orders': 1, 'contact-messages': 1, 'customers': 1}

    for section, row in [
        ('orders', manager.get(f"/api/admin/orders/{order['id']}").json()),
        ('contact-messages', manager.get(f"/api/admin/contact-messages/{contact['id']}").json()),
        ('customers', customer_row),
    ]:
        assert '_admin_activity' not in row
        url = f"/api/admin/activity/{section}/{row['id']}/seen"
        receipt = {'version': row['unread_version']}
        assert web.post(url, json=receipt).status_code == 403
        assert manager.post(url, json=receipt).status_code == 204
        assert manager.post(url, json=receipt).status_code == 204
    assert manager.get(counts_url).json() == empty_counts
    assert manager.get(f"/api/admin/contact-messages/{contact['id']}").json()['status'] == 'new'
    assert 'unread_version' not in manager.get('/api/admin/customers').json()[0]
    for endpoint, key in dashboard_lists:
        row = next(row for row in manager.get(endpoint).json()[key] if row['id'] == order['id'])
        assert 'unread_version' not in row


def test_contact_form_applies_both_reply_address_and_client_limits(web):
    message = {'name': 'مشتری آزمایشی', 'message': 'متن پیام آزمایشی فروشگاه'}
    path = '/api/contact'
    for index in range(30):
        assert web.post(path, json={**message, 'email': f'customer{index // 5}@example.com'}).status_code == 201
    limited = web.post(path, json={**message, 'email': 'new-customer@example.com'})
    assert limited.status_code == 429
    assert int(limited.headers['retry-after']) > 0
    other = browser(client=('192.0.2.10', 10000))
    try:
        assert other.post(path, json={**message, 'email': 'customer0@example.com'}).status_code == 429
        assert other.post(path, json={**message, 'email': 'new-customer@example.com'}).status_code == 201
    finally:
        other.close()


def test_contact_edit_rejects_a_stale_revision_for_legacy_messages(web):
    admin(web)
    db.contact_messages.insert_one({
        'id': 'legacy-contact', 'status': 'new', 'created_at': now(), 'admin_note': '',
    })
    path = '/api/admin/contact-messages/legacy-contact'
    first_tab = web.get(path).json()
    second_tab = web.get(path).json()
    first_save = web.patch(path, json={
        'status': 'read', 'admin_note': 'یادداشت نخست', 'revision': first_tab.get('revision', 0),
    })
    assert first_save.status_code == 200
    stale_save = web.patch(path, json={
        'status': 'replied', 'admin_note': 'یادداشت قدیمی', 'revision': second_tab.get('revision', 0),
    })
    assert stale_save.status_code == 409
    latest = web.get(path).json()
    assert latest['revision'] == 1
    assert latest['admin_note'] == 'یادداشت نخست'
    assert latest['status'] == 'read'
    assert web.patch(path, json={'status': 'replied', 'revision': latest['revision']}).json()['revision'] == 2


def test_admin_activity_is_per_admin_and_tracks_the_displayed_message_and_review_versions(web):
    checkout_customer(web)
    order = web.post('/api/orders', json=payload()).json()
    db.orders.update_one({'id': order['id']}, {'$set': {'status': 'delivered'}})
    ticket = web.post('/api/me/tickets', json={
        'kind': 'question', 'subject': 'راهنمای سایز', 'message': 'برای انتخاب سایز راهنمایی می‌خواهم.',
    }).json()
    assert 'unread_version' not in ticket and '_admin_activity' not in ticket
    review_body = {'rating': 5, 'message': 'کیفیت و اندازه مناسبی دارد.'}
    review_url = '/api/products/test-product/review'
    review = web.put(review_url, json=review_body).json()
    assert '_admin_activity' not in review

    manager, other = browser(), browser()
    admin(manager)
    second_admin = {'id': str(uuid4()), 'phone': '09127778889', 'name': 'مدیر دوم', 'role': 'admin', 'created_at': now()}
    second_admin['password_hash'] = db.users.find_one({'phone': config.admin_phone})['password_hash']
    db.users.insert_one(second_admin)
    try:
        assert other.post('/api/auth/admin', json={'phone': second_admin['phone'], 'password': config.admin_password}).status_code == 200
        counts_url = '/api/admin/activity-counts'
        ticket_url = f"/api/admin/tickets/{ticket['id']}"
        seen_url = f"/api/admin/activity/support/{ticket['id']}/seen"
        first = manager.get(ticket_url).json()['unread_version']
        assert manager.get(counts_url).json()['support'] == 1
        assert manager.post(seen_url, json={'version': first}).status_code == 204
        assert manager.get(counts_url).json()['support'] == 0
        assert other.get(counts_url).json()['support'] == 1

        for message in ['جزئیات بیشتر را می‌فرستم.', 'رنگ محصول را هم بررسی کنید.']:
            assert web.post(f"/api/me/tickets/{ticket['id']}/messages", json={'message': message}).status_code == 200
        assert manager.post(seen_url, json={'version': first}).status_code == 409
        assert manager.get(counts_url).json()['support'] == 1
        current = manager.get(ticket_url).json()['unread_version']
        assert current != first
        assert manager.post(seen_url, json={'version': current}).status_code == 204
        assert manager.get(counts_url).json()['support'] == 0

        reviews = '/api/admin/reviews?status=unread'
        first_review = manager.get(reviews).json()[0]['unread_version']
        assert web.put(review_url, json=review_body).status_code == 200
        assert manager.get(reviews).json()[0]['unread_version'] == first_review
        assert manager.patch(f"/api/admin/reviews/{review['id']}", json={'status': 'approved', 'revision': review['revision']}).status_code == 200
        assert manager.get(counts_url).json()['reviews'] == 0
        assert other.get(reviews).json()[0]['status'] == 'approved'
        assert web.put(review_url, json={**review_body, 'rating': 4}).status_code == 200
        assert manager.get(reviews).json()[0]['unread_version'] != first_review
        assert manager.get(counts_url).json()['reviews'] == 1
    finally:
        db.users.delete_one({'id': second_admin['id']})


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
    other=browser();login(other,'09123334444')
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
    other=browser();login(other,'09123334444')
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
    other=browser();login(other,'09123334444')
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


def test_review_moderation_updates_the_latest_change_order(web):
    checkout_customer(web)
    customer_id = web.get('/api/me').json()['id']
    order_id = web.post('/api/orders', json=payload()).json()['id']
    db.orders.update_one({'id': order_id}, {'$set': {'status': 'delivered'}})
    earlier = web.put('/api/products/test-product/review', json={
        'rating': 4, 'message': 'نظرم دربارهٔ این محصول ثبت شده است.',
    }).json()
    original_stamp = now() - timedelta(days=2)
    db.reviews.update_one({'id': earlier['id']}, {'$set': {'updated_at': original_stamp}})
    db.reviews.insert_one({
        'id': 'later-review', 'product_id': PRODUCT['id'], 'user_id': 'another-' + customer_id,
        'name': 'مشتری دوم', 'message': 'دیدگاه جدیدتر مشتری دوم است.', 'rating': 5,
        'status': 'approved', 'created_at': original_stamp, 'updated_at': now() - timedelta(days=1), 'revision': 1,
    })
    admin(web)
    result = web.patch(f"/api/admin/reviews/{earlier['id']}", json={
        'status': 'approved', 'revision': earlier['revision'],
    })
    assert result.status_code == 200
    assert result.json()['updated_at'] == result.json()['moderated_at']
    latest = web.get('/api/admin/reviews?status=approved&sort=newest').json()
    assert [review['id'] for review in latest] == [earlier['id'], 'later-review']


def test_admin_cannot_log_in_via_customer_otp(web):
    code=web.post('/api/auth/otp',json={'phone':config.admin_phone}).json()['development_code']
    assert web.post('/api/auth/verify',json={'phone':config.admin_phone,'code':code}).status_code==403
    assert web.get('/api/admin/products').status_code==401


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


def test_admin_excel_exports_all_filtered_orders_with_numeric_amounts(web):
    checkout_customer(web)
    order = web.post('/api/orders', json=payload()).json()
    assert web.get('/api/admin/orders/export').status_code == 403
    admin(web)
    db.orders.delete_many({})
    day = datetime(2026, 1, 7, 9, tzinfo=timezone.utc)
    variants = [
        ('ALPHA-1', 'paid', day, 200_000),
        ('ALPHA-2', 'paid', day, 300_000),
        ('ALPHA-OTHER-DATE', 'paid', day - timedelta(days=1), 300_000),
        ('ALPHA-CANCELLED', 'cancelled', day, 300_000),
        ('ALPHA-LOW', 'paid', day, 100_000),
        ('OTHER-SEARCH', 'paid', day, 300_000),
        ('PRECISE-ORDER', 'paid', day, 1_000_000_000_000_001),
    ]
    for number, status, stamp, total in variants:
        db.orders.insert_one({
            **order, 'id': number, 'number': number, 'status': status, 'created_at': stamp,
            'total': total, 'tracking_code': '000123', 'idempotency_key': str(uuid4()),
            'items': [{'pack_id': 'pack', 'quantity': 4}, {'variant_id': 'variant', 'quantity': 2}],
            'payment': {'provider': 'zarinpal', 'ref_id': '000765', 'authority': 'internal-identifier'},
        })

    query = {'status': 'paid', 'date_from': '2026-01-07', 'date_to': '2026-01-07', 'q': 'ALPHA',
             'min_total': 150_000, 'page': 2, 'limit': 1, 'sort': 'total-desc'}
    assert web.get('/api/admin/orders', params=query).json()['items'][0]['number'] == 'ALPHA-1'
    response = web.get('/api/admin/orders/export', params=query)
    assert response.status_code == 200 and 'orders.xlsx' in response.headers['content-disposition']
    assert response.headers['content-type'].endswith('spreadsheetml.sheet')
    assert response.headers['cache-control'] == 'no-store'
    with ZipFile(io.BytesIO(response.content)) as archive:
        sheet = ElementTree.fromstring(archive.read('xl/worksheets/sheet1.xml'))
    ns = {'x': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}

    def cell(ref):
        return sheet.find(f'.//x:c[@r="{ref}"]', ns)

    assert cell('A2').findtext('x:is/x:t', namespaces=ns) == 'ALPHA-2'
    assert cell('A3').findtext('x:is/x:t', namespaces=ns) == 'ALPHA-1'
    assert cell('A4') is None
    assert cell('D2').findtext('x:v', namespaces=ns) == '4'
    assert cell('E2').findtext('x:v', namespaces=ns) == '2'
    assert cell('J2').findtext('x:v', namespaces=ns) == '300000'
    assert cell('L2').findtext('x:is/x:t', namespaces=ns) == '000765'
    assert cell('M2').findtext('x:is/x:t', namespaces=ns) == '000123'
    assert 'internal-identifier' not in ElementTree.tostring(sheet, encoding='unicode')

    precise = web.get('/api/admin/orders/export', params={'q': 'PRECISE-ORDER'})
    assert precise.status_code == 200
    with ZipFile(io.BytesIO(precise.content)) as archive:
        sheet = ElementTree.fromstring(archive.read('xl/worksheets/sheet1.xml'))
    for ref in ('I2', 'J2'):
        assert cell(ref).findtext('x:is/x:t', namespaces=ns) == '1000000000000001'


def test_admin_bulk_products_previews_and_rejects_a_stale_batch_atomically(web, monkeypatch):
    from pymongo.errors import DuplicateKeyError

    preview_url = '/api/admin/products/bulk/preview'
    update_url = '/api/admin/products/bulk'
    second = {**PRODUCT, 'id': 'second-product', 'slug': 'second-product', 'sku': 'SECOND'}
    legacy = {key: value for key, value in PRODUCT.items() if key != 'pack'}
    legacy.update(id='legacy-product', slug='legacy-product', sku='LEGACY')
    db.products.insert_many([second, legacy])
    db.categories.insert_one({'id': 'bulk-target', 'slug': 'bulk-target', 'name': 'دستهٔ جدید', 'is_active': True})
    selections = [PRODUCT['id'], second['id']]
    changes = {'price': 125_000, 'compare_price': 140_000, 'category_id': 'bulk-target', 'active': False}
    request = {'product_ids': selections, 'changes': changes}
    assert web.post(preview_url, json=request).status_code == 401
    admin(web)
    assert web.post(preview_url, json={**request, 'changes': {'price': 125_000}}).status_code == 422
    assert web.post(preview_url, json={'product_ids': [legacy['id']], 'changes': {'price': 90_000}}).status_code == 422

    preview = web.post(preview_url, json=request)
    assert preview.status_code == 200, preview.text
    assert preview.json()[0]['before']['price'] == 100_000
    assert preview.json()[0]['after'] == changes

    def apply(rows, edits):
        return web.put(update_url, json={
            'products': [{'id': row['id'], 'revision': row['revision']} for row in rows], 'changes': edits,
        })

    db.products.update_one({'id': second['id']}, {'$inc': {'revision': 1, 'pack.stock': 1}})
    assert apply(preview.json(), changes).status_code == 409
    assert db.products.find_one({'id': PRODUCT['id']})['pack'] == PACK
    fresh = web.post(preview_url, json=request).json()

    original_write = type(db.products).bulk_write

    def interrupted_write(collection, operations, **kwargs):
        assert collection == db.products
        original_write(collection, operations[:1], **kwargs)
        raise DuplicateKeyError('Simulated batch write interruption')

    with monkeypatch.context() as patch:
        patch.setattr(type(db.products), 'bulk_write', interrupted_write)
        assert apply(fresh, changes).status_code == 409
    assert db.products.find_one({'id': PRODUCT['id']})['pack'] == PACK
    assert apply(fresh, changes).json() == {'updated': 2}
    for pid, stock in zip(selections, (3, 4)):
        saved = db.products.find_one({'id': pid})
        assert saved['pack'] == {**PACK, 'price': 125_000, 'compare_price': 140_000, 'stock': stock}
        assert saved['category_id'] == 'bulk-target' and saved['active'] is False
    assert apply(fresh, changes).status_code == 409

    legacy_change = {'active': False}
    rows = web.post(preview_url, json={'product_ids': [legacy['id']], 'changes': legacy_change}).json()
    assert apply(rows, legacy_change).json() == {'updated': 1}
    assert not db.products.find_one({'id': legacy['id']}).get('pack')


def upload_product_test_image(web, name):
    png = io.BytesIO()
    Image.new('RGB', (8, 8), 'teal').save(png, 'PNG')
    result = web.post('/api/admin/media', files={'file': (name + '.png', png.getvalue(), 'image/png')})
    assert result.status_code == 201, result.text
    return result.json()


def test_admin_bulk_deletion_purges_unused_uploads_and_preserves_shared_images(web):
    path = '/api/admin/products/bulk/delete'
    first = PRODUCT['id']
    targets = {'products': [{'id': first, 'revision': 1}, {'id': 'second-product', 'revision': 0}]}
    assert web.post(path, json=targets).status_code == 401
    admin(web)
    gallery, rack, shared, ordered, category = [
        upload_product_test_image(web, name) for name in ('gallery', 'rack', 'shared', 'order', 'category')
    ]
    db.products.update_one({'id': first}, {'$set': {
        'images': [gallery['url'], shared['url'], ordered['url'], '/media/test.webp'],
        'rack_image': rack['url'], 'rack_side_image': category['url'],
    }})
    db.products.insert_many([
        {**PRODUCT, 'id': 'second-product', 'slug': 'second-product', 'sku': 'SECOND', 'images': [gallery['url']]},
        {**PRODUCT, 'id': 'kept-product', 'slug': 'kept-product', 'sku': 'KEPT', 'rack_side_image': shared['url']},
    ])
    db.categories.update_one({'id': PRODUCT['category_id']}, {'$set': {'image': category['url']}})
    db.orders.insert_one({'id': 'old', 'number': 'OLD-1', 'status': 'delivered',
                          'items': [{'product_id': first, 'image': ordered['url']}]})

    assert web.delete('/api/admin/products/' + first).status_code == 200
    assert web.get(gallery['url']).status_code == 200
    assert web.get(rack['url']).status_code == 200
    deleted = web.post(path, json=targets)
    assert deleted.status_code == 200, deleted.text
    assert deleted.json() == {'deleted': 2}
    assert web.get('/api/admin/products/' + first).status_code == 404
    assert web.get('/api/admin/products/second-product').status_code == 404
    for removed in (gallery, rack):
        assert web.get(removed['url']).status_code == 404
        assert not list(storage.list_objects(config.minio_bucket, prefix=removed['key']))
        assert 'object_delete_pending' not in db.media.find_one({'id': removed['id']})
    for retained in (shared, ordered, category):
        assert web.get(retained['url']).status_code == 200
    assert db.orders.find_one({'id': 'old'})['items'][0]['image'] == ordered['url']
    assert web.post(path, json=targets).json() == {'deleted': 0}


def test_admin_bulk_deletion_does_not_partially_delete_products(web):
    admin(web)
    path = '/api/admin/products/bulk/delete'
    second = {**PRODUCT, 'id': 'second-product', 'slug': 'second-product', 'sku': 'SECOND', 'revision': 1}
    db.products.insert_one(second)
    products = [{'id': PRODUCT['id'], 'revision': 0}, {'id': second['id'], 'revision': 0}]
    assert web.post(path, json={'products': [products[0]] * 2}).status_code == 422
    assert web.post(path, json={'products': products}).json()['detail']['code'] == 'stale_products'
    products[1]['revision'] = 1
    db.orders.insert_one({'id': 'open', 'number': 'OPEN-1', 'status': 'verifying',
                          'items': [{'product_id': second['id']}]})
    assert web.post(path, json={'products': products}).status_code == 409
    assert db.products.count_documents({}) == 2


def test_concurrent_product_deletions_retry_shared_image_storage_cleanup(web, monkeypatch):
    import backend.admin_catalog as catalog
    from backend.media import purge_deleted_images

    admin(web)
    image = upload_product_test_image(web, 'shared-concurrent')
    db.products.update_one({'id': PRODUCT['id']}, {'$set': {'images': [image['url']]}})
    second = {**PRODUCT, 'id': 'second-product', 'slug': 'second-product', 'sku': 'SECOND', 'images': [image['url']]}
    db.products.insert_one(second)
    barrier = Barrier(2)
    request = local()
    queue_images = catalog.queue_unused_images

    def queue_together(images, *, session):
        if not getattr(request, 'reached_barrier', False):
            request.reached_barrier = True
            barrier.wait(timeout=10)
        return queue_images(images, session=session)

    def unavailable(*args, **kwargs):
        raise OSError('Simulated object storage failure')

    def delete(pid):
        response = web.post('/api/admin/products/bulk/delete', json={'products': [{'id': pid, 'revision': 0}]})
        assert response.status_code == 200, response.text
        assert response.json() == {'deleted': 1}

    with monkeypatch.context() as patch:
        patch.setattr(catalog, 'queue_unused_images', queue_together)
        patch.setattr(storage, 'remove_objects', unavailable)
        with ThreadPoolExecutor(max_workers=2) as pool:
            list(pool.map(delete, [PRODUCT['id'], second['id']]))
        assert web.get(image['url']).status_code == 404
        assert db.media.find_one({'id': image['id']})['object_delete_pending'] is True
        assert list(storage.list_objects(config.minio_bucket, prefix=image['key']))

    purge_deleted_images([image['id']])
    assert not list(storage.list_objects(config.minio_bucket, prefix=image['key']))
    assert 'object_delete_pending' not in db.media.find_one({'id': image['id']})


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


@pytest.mark.parametrize('endpoint,field', [('/api/admin/products', 'price'), ('/api/admin/orders', 'total')])
def test_admin_amount_filters_reject_values_outside_the_database_integer_range(web, endpoint, field):
    admin(web)
    for bound in ('min', 'max'):
        key = f'{bound}_{field}'
        assert web.get(endpoint, params={key: 2**63 - 1}).status_code == 200
        assert web.get(endpoint, params={key: 2**63}).status_code == 422


def test_admin_product_filters_category_counts_and_archived_items(web):
    admin(web)
    product={**PRODUCT,'id':'archived-low','sku':'LOW','slug':'archived-low','active':False,'featured':True,'pack':{**PACK,'stock':0,'price':50000,'compare_price':100000}}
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


def test_archiving_a_product_twice_keeps_the_first_archive_revision(web):
    admin(web)
    path = '/api/admin/products/test-product'
    assert web.delete(path).status_code == 200
    archived = web.get(path).json()
    assert archived['active'] is False
    assert archived['revision'] == PRODUCT['revision'] + 1
    assert web.delete(path).status_code == 200
    assert web.get(path).json()['revision'] == archived['revision']
    assert web.delete('/api/admin/products/missing-product').status_code == 404


def test_admin_stock_and_discount_filters_exclude_paused_packs_from_sale(web):
    admin(web)
    paused = {**PRODUCT, 'id': 'paused-pack', 'sku': 'PAUSE', 'slug': 'paused-pack',
              'pack': {**PACK, 'enabled': False}}
    no_pack = {**PRODUCT, 'id': 'without-pack', 'sku': 'NOPACK', 'slug': 'without-pack'}
    no_pack.pop('pack')
    db.products.insert_many([paused, no_pack])

    for query, expected in [
        ({'stock': 'in'}, {'test-product'}),
        ({'stock': 'out', 'q': 'آزمایشی'}, {'paused-pack', 'without-pack'}),
        ({'sale': 'true'}, {'test-product'}),
    ]:
        response = web.get('/api/admin/products', params={'page': 1, **query})
        assert response.status_code == 200
        assert {item['id'] for item in response.json()['items']} == expected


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


def test_sales_dashboard_groups_by_payment_day_and_preserves_legacy_orders(web):
    from datetime import datetime

    admin(web)
    start = datetime.fromisoformat('2026-03-20T20:30:00+00:00')
    end = start + timedelta(days=1)
    records = [
        ('paid-in-period', 'paid', start - timedelta(minutes=1), start, 100),
        ('paid-next-day', 'paid', start, end, 200),
        ('legacy', 'shipped', start, None, 300),
        ('unpaid', 'pending', start, None, 400),
    ]
    for key, status, created_at, paid_at, total in records:
        order = {
            'id': key, 'number': key, 'user_id': key, 'idempotency_key': key,
            'status': status, 'created_at': created_at, 'total': total,
            'items': [{'product_id': key, 'name': key, 'quantity': 1, 'price': total}],
        }
        if paid_at is not None:
            order['paid_at'] = paid_at
        db.orders.insert_one(order)

    period = {'date_from': '2026-03-21', 'date_to': '2026-03-21'}
    stats = web.get('/api/admin/stats', params=period).json()
    sales = web.get('/api/admin/dashboard/sales', params=period).json()
    assert stats['orders'] == 3
    assert stats['revenue'] == sales['revenue'] == 400
    assert stats['daily'] == sales['daily'] == [{'_id': '2026-03-21', 'revenue': 400, 'orders': 2}]
    assert sales['orders'] == 2 and sales['units'] == 2
    assert [row['_id'] for row in sales['top_products']] == ['legacy', 'paid-in-period']
    catalog = web.get('/api/admin/dashboard/catalog', params=period).json()
    assert catalog['top_products'] == sales['top_products']
    customers = web.get('/api/admin/dashboard/customers', params=period).json()
    assert [row['_id'] for row in customers['top_customers']] == ['legacy', 'paid-in-period']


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
    db.products.update_one({'id': PRODUCT['id']}, {'$set': {'pack.stock': 2}})
    catalog = web.get('/api/admin/dashboard/catalog').json()
    assert catalog['active_products'] == 1 and catalog['stock_packs'] == 2 and catalog['packs'] == 1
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
        db.products.update_one({'id': PRODUCT['id']}, {'$set': {'pack.stock': 0}})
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


@pytest.mark.parametrize('payload', ['[]', 'null', '{"objectsTotalSize":"100","objectsCount":1}'])
def test_system_metrics_keep_showing_database_health_when_storage_usage_is_invalid(web, monkeypatch, payload):
    from types import SimpleNamespace
    from backend import admin_dashboard

    admin(web)
    monkeypatch.setattr(admin_dashboard, '_checks', None)
    monkeypatch.setattr(admin_dashboard, '_checks_expire_at', 0)
    monkeypatch.setattr(admin_dashboard, '_probe', lambda *_: 'up')
    monkeypatch.setattr(admin_dashboard, '_minio_admin', lambda: SimpleNamespace(get_data_usage_info=lambda: payload))

    response = web.get('/api/admin/system/metrics')
    assert response.status_code == 200
    metrics = response.json()
    assert metrics['database']['status'] == 'ok'
    assert metrics['storage'] == {'status': 'unavailable', 'objects': None, 'bytes': None}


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
        {**PRODUCT, 'id': 'discount-high', 'slug': 'discount-high', 'sku': 'DH', 'pack': {**PACK, 'price': 50000, 'compare_price': 100000}},
        {**PRODUCT, 'id': 'discount-large-price', 'slug': 'discount-large-price', 'sku': 'DL', 'pack': {**PACK, 'price': 800000, 'compare_price': 1000000}},
        {**PRODUCT, 'id': 'discount-inactive', 'slug': 'discount-inactive', 'sku': 'DI', 'pack': {**PACK, 'price': 1, 'compare_price': 100000}, 'active': False},
        {**PRODUCT, 'id': 'discount-paused', 'slug': 'discount-paused', 'sku': 'DP', 'pack': {**PACK, 'price': 1, 'compare_price': 100000, 'enabled': False}},
        {**PRODUCT, 'id': 'discount-none', 'slug': 'discount-none', 'sku': 'DN', 'pack': {**PACK, 'price': 100000, 'compare_price': 0}},
    ])
    first = web.get('/api/products?sale=true&sort=discount-desc&limit=1').json()
    second = web.get('/api/products?sale=true&sort=discount-desc&limit=1&page=2').json()
    assert first['total'] == 3
    assert first['items'][0]['id'] == 'discount-high'
    assert second['items'][0]['id'] == 'discount-large-price'
    assert '_discount_ratio' not in first['items'][0]
    all_products = web.get('/api/products?sort=discount-desc')
    assert all_products.status_code == 200
    ids = [item['id'] for item in all_products.json()['items']]
    assert ids[:3] == ['discount-high', 'discount-large-price', PRODUCT['id']]
    assert 'discount-paused' in ids


def test_seed_demo_packs_preserves_admin_data(web):
    from backend.database import seed_demo_packs

    seed = json.loads((Path(__file__).resolve().parents[2] / 'data' / 'seed.json').read_text())
    offers = [product for product in seed['products'] if product['compare_price'] > product['price']]
    original, edited, configured = offers[:3]
    regular = next(product for product in seed['products'] if product['compare_price'] == product['price'])
    db.products.insert_many([
        {**original, 'revision': 5},
        {**edited, 'price': edited['price'] + 100, 'revision': 3},
        {**configured, 'pack': {**PACK, 'enabled': False}, 'revision': 4},
        {**regular, 'revision': 1},
    ])

    assert seed_demo_packs(seed['products']) == 2
    assert seed_demo_packs(seed['products']) == 0
    saved = db.products.find_one({'id': original['id']})
    expected_variant = max(original['variants'], key=lambda variant: variant['stock'])
    assert saved['revision'] == 6
    assert saved['pack']['price'] == original['price'] * 2
    assert saved['pack']['compare_price'] == original['compare_price'] * 2
    assert saved['pack']['stock'] == expected_variant['stock'] // 2
    assert saved['variants'] == original['variants']
    assert 'pack' not in db.products.find_one({'id': edited['id']})
    assert db.products.find_one({'id': configured['id']})['pack'] == {**PACK, 'enabled': False}

    discounted = web.get('/api/products?sale=true&sort=discount-desc').json()['items']
    discounted_ids = {product['id'] for product in discounted}
    assert original['id'] in discounted_ids and regular['id'] not in discounted_ids

    regular_pack = db.products.find_one({'id': regular['id']})['pack']
    assert regular_pack['compare_price'] == 0
    quote = web.post('/api/cart/quote', json={'items': [
        {'product_id': regular['id'], 'pack_id': regular_pack['id'], 'quantity': 1},
    ]})
    assert quote.status_code == 200, quote.text
    assert quote.json()['subtotal'] == 2 * regular['price']
