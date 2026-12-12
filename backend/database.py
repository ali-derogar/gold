from datetime import datetime, timezone
from hashlib import sha1
from pathlib import Path
import json
import re
from argon2 import PasswordHasher
from pymongo import MongoClient, ASCENDING
from .config import get_settings
from .identity import identity_fields
from .schemas import HOME_CONTENT_DEFAULTS

settings = get_settings()
client = MongoClient(settings.mongo_uri, tz_aware=True, serverSelectionTimeoutMS=5000)
db = client[settings.mongo_db]


def now(): return datetime.now(timezone.utc)


def public(doc):
    if doc is None: return None
    return {k: v for k, v in doc.items() if k != '_id'}


def ensure_identity_indexes():
    for field in ['username', 'email']:
        db.users.create_index(field, unique=True, partialFilterExpression={field: {'$type': 'string'}})


def migrate_category_documents():
    """Backfill the recursive category fields without changing existing ids or products."""
    rows = list(db.categories.find({}))
    used_slugs = set()
    for position, row in enumerate(rows):
        category_id = str(row.get('id', ''))
        slug = row.get('slug')
        if not isinstance(slug, str) or not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', slug) or slug in used_slugs:
            if re.fullmatch(r'[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*', category_id):
                candidate = category_id.lower()
            else:
                candidate = 'category-' + sha1(category_id.encode('utf-8')).hexdigest()[:12]
            slug = candidate
            suffix = 2
            while slug in used_slugs:
                slug = f'{candidate}-{suffix}'
                suffix += 1
        used_slugs.add(slug)

        updates = {'slug': slug}
        name = row.get('name')
        if not isinstance(name, str) or not name.strip():
            updates['name'] = slug[:120]
        if 'parent_id' not in row:
            updates['parent_id'] = None
        if 'description' not in row:
            updates['description'] = None
        if 'is_active' not in row or row['is_active'] is None:
            updates['is_active'] = True
        if 'sort_order' not in row or row['sort_order'] is None:
            updates['sort_order'] = position
        if 'created_at' not in row:
            updates['created_at'] = now().isoformat()
        if 'updated_at' not in row:
            updates['updated_at'] = now().isoformat()
        db.categories.update_one({'id': row['id']}, {'$set': updates})


GALLERY_ASSETS = {
    'name': 'گالری زرین', 'announcement': '', 'logo': '/brand/zarrin.svg',
    'hero_image': '/media/zarrin-velvet.webp',
    'editorial_images': ['/media/zarrin-necklace.webp', '/media/zarrin-ring.webp'],
    'contact_heading': 'ارتباط با گالری زرین',
    'contact_intro': 'برای راهنمایی دربارهٔ زیورآلات یا پیگیری سفارش با ما در ارتباط باشید.',
    'about': 'گالری زرین مجموعه‌ای از زیورآلات طلا با مشخصات و قیمت شفاف هر قطعه است.',
    **HOME_CONTENT_DEFAULTS,
}


def public_product_filter():
    query = {'active': True, 'catalog_kind': 'jewelry'}
    if not settings.seed_demo:
        query['demo'] = {'$ne': True}
    return query


def initialize_gallery():
    data = json.loads((Path(__file__).resolve().parents[1] / 'data' / 'jewelry.json').read_text())
    stamp = now()

    def migrate(session):
        migration_id = 'zarrin-gallery-v1'
        if db.settings.find_one({'id': migration_id}, session=session):
            return
        db.products.update_many(
            {'catalog_kind': {'$exists': False}},
            {'$set': {'active': False, 'catalog_kind': 'legacy'}, '$inc': {'revision': 1}},
            session=session,
        )
        db.categories.update_many(
            {'catalog_kind': {'$exists': False}},
            {'$set': {'is_active': False, 'catalog_kind': 'legacy'}},
            session=session,
        )
        db.about_sections.update_many({'id': {'$ne': 'zarrin-introduction'}}, {'$set': {'is_active': False}}, session=session)
        db.settings.update_one(
            {'id': 'store'},
            {'$set': GALLERY_ASSETS, '$setOnInsert': {
                'shipping_fee': 85000, 'free_shipping_threshold': 0,
                'support_phone': settings.admin_phone, 'address': '',
            }, '$unset': {'stories': ''}},
            upsert=True, session=session,
        )
        db.about_sections.update_one({'id': 'zarrin-introduction'}, {'$setOnInsert': {
            'type': 'text', 'label': 'معرفی گالری',
            'is_active': True, 'sort_order': 0,
            'config': {'title': 'درباره گالری زرین', 'body': GALLERY_ASSETS['about']},
            'created_at': stamp.isoformat(), 'updated_at': stamp.isoformat(),
        }}, upsert=True, session=session)
        for position, category in enumerate(data['categories']):
            db.categories.update_one({'id': category['id']}, {'$setOnInsert': {
                **category, 'catalog_kind': 'jewelry', 'parent_id': None,
                'sort_order': position, 'is_active': True,
                'created_at': stamp.isoformat(), 'updated_at': stamp.isoformat(),
            }}, upsert=True, session=session)
        db.settings.insert_one({'id': migration_id, 'completed_at': stamp}, session=session)

    with client.start_session() as session:
        session.with_transaction(migrate)

    if settings.seed_demo:
        for product in data['products']:
            db.products.update_one({'id': product['id']}, {'$setOnInsert': {
                **product, 'catalog_kind': 'jewelry', 'demo': True, 'active': True,
                'revision': 0, 'created_at': stamp.isoformat(),
            }}, upsert=True)


def migrate_verified_customer_phones():
    migration_id = 'customer-phone-verification-v1'
    if db.settings.find_one({'id': migration_id}, {'_id': 1}):
        return
    # Before this release, the application only created customer accounts
    # after successfully consuming an OTP for their account phone.
    db.users.update_many(
        {'role': 'customer', 'verified_phone': {'$exists': False}, 'phone': {'$regex': r'^09[0-9]{9}$'}},
        [{'$set': {'verified_phone': '$phone'}}],
    )
    db.settings.update_one({'id': migration_id}, {'$setOnInsert': {'completed_at': now()}}, upsert=True)


def initialize():
    client.admin.command('ping')
    for collection in ['products','categories','users','orders','coupons','media','music_tracks','settings','shipment_reports','tickets','reviews','about_sections','contact_messages','admin_dashboard_settings']:
        db[collection].create_index('id', unique=True)
    db.admin_dashboard_settings.update_one(
        {'id': 'system-thresholds'},
        {'$setOnInsert': {'thresholds': {
            'cpu_warning': 85, 'cpu_critical': 95,
            'memory_warning': 80, 'memory_critical': 90,
            'disk_warning': 80, 'disk_critical': 90, 'low_stock': 2,
        }}}, upsert=True,
    )
    db.products.create_index('slug', unique=True)
    db.products.create_index('sku', unique=True)
    db.products.create_index([('active',ASCENDING),('category_id',ASCENDING)])
    db.users.create_index('phone',unique=True)
    ensure_identity_indexes()
    migrate_verified_customer_phones()
    db.orders.create_index([('user_id',ASCENDING),('idempotency_key',ASCENDING)],unique=True)
    db.orders.create_index('number',unique=True)
    db.orders.create_index([('status',ASCENDING),('expires_at',ASCENDING)])
    db.orders.create_index([('user_id',ASCENDING),('created_at',-1),('id',-1)])
    db.orders.create_index([('status',ASCENDING),('created_at',-1),('id',-1)])
    db.orders.create_index([('created_at',-1),('id',-1)])
    db.order_sms.create_index([('order_id', ASCENDING), ('event', ASCENDING), ('recipient', ASCENDING)], unique=True)
    db.order_sms.create_index([('state', ASCENDING), ('next_attempt_at', ASCENDING)])
    db.order_sms.create_index([('state', ASCENDING), ('claim_until', ASCENDING)])
    db.coupons.create_index('code',unique=True)
    db.sessions.create_index('token_hash',unique=True)
    db.sessions.create_index('expires_at',expireAfterSeconds=0)
    db.otps.create_index('phone',unique=True)
    db.otps.create_index('expires_at',expireAfterSeconds=0)
    db.limits.create_index('expires_at',expireAfterSeconds=0)
    db.wishlists.create_index('user_id',unique=True)
    db.tickets.create_index([('user_id',ASCENDING),('updated_at',ASCENDING)])
    db.tickets.create_index([('status',ASCENDING),('updated_at',ASCENDING)])
    db.reviews.create_index([('product_id',ASCENDING),('user_id',ASCENDING)],unique=True)
    db.reviews.create_index([('product_id',ASCENDING),('status',ASCENDING)])
    db.products.create_index([('category_id',ASCENDING),('created_at',-1),('id',-1)])
    db.users.create_index([('role',ASCENDING),('created_at',-1),('id',-1)])
    db.media.create_index([('created_at',-1),('id',-1)])
    db.shipment_reports.create_index([('published',ASCENDING),('date',-1),('id',-1)])
    db.tickets.create_index([('status',ASCENDING),('updated_at',-1),('id',-1)])
    db.reviews.create_index([('status',ASCENDING),('updated_at',-1),('id',-1)])
    if settings.admin_phone and settings.admin_password:
        admin = db.users.find_one({'$or':[{'id':'admin'},{'phone':settings.admin_phone}]})
        if not admin:
            db.users.insert_one({'id':'admin','phone':settings.admin_phone,'name':'مدیر فروشگاه','role':'admin','password_hash':PasswordHasher().hash(settings.admin_password),'created_at':now(),**identity_fields(settings.admin_username,settings.admin_email)})
    db.products.update_many({'revision': {'$exists': False}}, {'$set': {'revision': 0}})
    migrate_category_documents()
    db.categories.create_index('slug', unique=True)
    db.categories.create_index([('parent_id', ASCENDING), ('sort_order', ASCENDING), ('name', ASCENDING)])
    db.about_sections.create_index([('is_active', ASCENDING), ('sort_order', ASCENDING), ('id', ASCENDING)])
    db.contact_messages.create_index([('status', ASCENDING), ('created_at', -1), ('id', ASCENDING)])
    db.products.create_index([('catalog_kind', ASCENDING), ('active', ASCENDING), ('category_id', ASCENDING)])
    initialize_gallery()
