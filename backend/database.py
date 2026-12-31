"""MongoDB setup, storefront migration, and public document helpers."""

from datetime import datetime, timezone
from hashlib import sha1
from pathlib import Path
import json
import re
from uuid import uuid4

from argon2 import PasswordHasher
from pymongo import ASCENDING, MongoClient

from .config import get_settings
from .identity import identity_fields
from .schemas import HOME_CONTENT_DEFAULTS

settings = get_settings()
client = MongoClient(settings.mongo_uri, tz_aware=True, serverSelectionTimeoutMS=5000)
db = client[settings.mongo_db]
CATEGORY_TREE_ID = 'category-tree'
ADMIN_ACTIVITY = '_admin_activity'
ADMIN_ACTIVITY_COLLECTIONS = {
    'orders': 'orders', 'support': 'tickets', 'contact-messages': 'contact_messages',
    'reviews': 'reviews', 'customers': 'users',
}
GALLERY_ASSETS = {
    'name': 'گالری زرین',
    'announcement': 'زیورآلات طلا با وزن و مشخصات شفاف',
    'hero_image': '/media/zarrin-hero-new.png',
    'editorial_images': ['/media/zarrin-ring.webp', '/media/zarrin-necklace.webp'],
    'logo': '/brand/zarrin.svg',
    'contact_heading': 'ارتباط با گالری زرین',
    'contact_intro': 'برای راهنمایی دربارهٔ زیورآلات یا پیگیری سفارش با ما در ارتباط باشید.',
    'about': 'گالری زرین مجموعه‌ای از زیورآلات طلا با مشخصات و قیمت شفاف هر قطعه است.',
}
RETIRED_STATIC_MEDIA = r'^(?:/media/(?:zarrin-(?:product-|rack-|category-|street-|editorial-)|zarrin-hero(?:-oldschool)?\.webp$|category-artwork/)|/brand/(?:zarrin-street(?:-icon)?\.svg|zarrin_logo\.jpg)$)'


def now():
    return datetime.now(timezone.utc)


def new_admin_activity():
    return {'version': str(uuid4()), 'seen_by': []}


def public(doc, *, admin_id=None):
    if doc is None:
        return None
    payload = {key: value for key, value in doc.items() if key not in ('_id', ADMIN_ACTIVITY)}
    activity = doc.get(ADMIN_ACTIVITY, {})
    if admin_id and activity.get('version') and admin_id not in activity.get('seen_by', []):
        payload['unread_version'] = activity['version']
    return payload


def public_product_filter():
    query = {'active': True, 'catalog_kind': 'jewelry'}
    if not settings.seed_demo:
        query['demo'] = {'$ne': True}
    return query


def ensure_identity_indexes():
    for field in ('username', 'email'):
        db.users.create_index(field, unique=True, partialFilterExpression={field: {'$type': 'string'}})


def migrate_category_documents():
    rows = list(db.categories.find({}))
    used_slugs = set()
    for position, row in enumerate(rows):
        category_id = str(row.get('id', ''))
        slug = row.get('slug')
        if not isinstance(slug, str) or not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', slug) or slug in used_slugs:
            candidate = category_id.lower() if re.fullmatch(r'[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*', category_id) else 'category-' + sha1(category_id.encode()).hexdigest()[:12]
            slug, suffix = candidate, 2
            while slug in used_slugs:
                slug = f'{candidate}-{suffix}'
                suffix += 1
        used_slugs.add(slug)
        updates = {'slug': slug}
        if not isinstance(row.get('name'), str) or not row['name'].strip(): updates['name'] = slug[:120]
        updates.setdefault('parent_id', row.get('parent_id'))
        updates.setdefault('description', row.get('description'))
        updates.setdefault('is_active', row.get('is_active', True))
        updates.setdefault('sort_order', row.get('sort_order', position))
        updates.setdefault('created_at', row.get('created_at', now().isoformat()))
        updates.setdefault('updated_at', row.get('updated_at', now().isoformat()))
        db.categories.update_one({'id': row['id']}, {'$set': updates})


def migrate_verified_customer_phones():
    migration_id = 'customer-phone-verification-v1'
    if db.settings.find_one({'id': migration_id}, {'_id': 1}):
        return
    db.users.update_many(
        {'role': 'customer', 'verified_phone': {'$exists': False}, 'phone': {'$regex': r'^09[0-9]{9}$'}},
        [{'$set': {'verified_phone': '$phone'}}],
    )
    db.settings.update_one({'id': migration_id}, {'$setOnInsert': {'completed_at': now()}}, upsert=True)


def migrate_gallery_catalog():
    """Archive the old catalogue and initialize jewelry without touching order history."""
    migration_id = 'jewelry-retail-catalog-v2'
    migration_needed = not bool(db.settings.find_one({'id': migration_id}, {'_id': 1}))
    seed_path = Path(__file__).resolve().parents[1] / 'data' / 'seed.json'
    data = json.loads(seed_path.read_text(encoding='utf-8'))
    stamp = now().isoformat()
    category_ids = {category['id'] for category in data['categories']}

    def migrate(session):
        db.products.update_many(
            {'catalog_kind': {'$ne': 'jewelry'}},
            {'$set': {'active': False, 'catalog_kind': 'legacy'}, '$inc': {'revision': 1}},
            session=session,
        )
        for product in db.products.find({'catalog_kind': 'jewelry'}, session=session):
            variants = product.get('variants') or []
            valid = bool(variants) and all(
                all(key in item for key in ('id', 'size', 'weight_mg', 'karat', 'price', 'stock'))
                for item in variants
            ) and not product.get('pack')
            if not valid:
                db.products.update_one(
                    {'id': product['id']},
                    {'$set': {'active': False, 'catalog_kind': 'legacy'}, '$inc': {'revision': 1}},
                    session=session,
                )
        db.categories.update_many(
            {'id': {'$nin': list(category_ids)}},
            {'$set': {'is_active': False, 'catalog_kind': 'legacy'}},
            session=session,
        )
        for position, category in enumerate(data['categories']):
            db.categories.update_one(
                {'id': category['id']},
                {'$setOnInsert': {
                    **category, 'catalog_kind': 'jewelry', 'parent_id': None,
                    'sort_order': position, 'is_active': True,
                    'created_at': stamp, 'updated_at': stamp,
                }},
                upsert=True,
                session=session,
            )
            db.categories.update_one({'id': category['id']}, {'$set': {'catalog_kind': 'jewelry', 'is_active': True}}, session=session)
        db.settings.update_one(
            {'id': 'store'},
            {'$set': {**GALLERY_ASSETS, **HOME_CONTENT_DEFAULTS}, '$setOnInsert': {
                'shipping_fee': 85000, 'free_shipping_threshold': 0,
                'support_phone': settings.admin_phone, 'support_email': '',
                'address': '', 'instagram': '', 'working_hours': '', 'map_url': '',
            }},
            upsert=True,
            session=session,
        )
        db.about_sections.update_many({'id': {'$ne': 'zarrin-introduction'}}, {'$set': {'is_active': False}}, session=session)
        db.about_sections.update_one(
            {'id': 'zarrin-introduction'},
            {'$setOnInsert': {
                'type': 'text', 'label': 'معرفی گالری', 'is_active': True, 'sort_order': 0,
                'config': {'title': 'درباره گالری زرین', 'body': GALLERY_ASSETS['about']},
                'created_at': stamp, 'updated_at': stamp,
            }},
            upsert=True,
            session=session,
        )
        db.settings.insert_one({'id': migration_id, 'completed_at': now()}, session=session)

    if migration_needed:
        with client.start_session() as session:
            session.with_transaction(migrate)

    if settings.seed_demo:
        for product in data['products']:
            db.products.update_one(
                {'id': product['id']},
                {'$setOnInsert': {
                    **product, 'catalog_kind': 'jewelry', 'demo': True,
                    'active': True, 'revision': 0, 'created_at': stamp,
                }},
                upsert=True,
            )
        db.coupons.update_one(
            {'code': 'ZARRIN10'},
            {'$setOnInsert': {
                'id': str(uuid4()), 'code': 'ZARRIN10', 'percent': 10, 'min_total': 0,
                'max_discount': 1000000, 'usage_limit': 1000, 'used': 0,
                'active': True, 'expires_at': None,
            }},
            upsert=True,
        )


def migrate_retired_clothing_media():
    """Remove old clothing images from catalog content without changing orders."""
    migration_id = 'retired-clothing-media-v1'
    if db.settings.find_one({'id': migration_id}, {'_id': 1}):
        return

    def migrate(session):
        db.products.update_many(
            {'images': {'$regex': RETIRED_STATIC_MEDIA}},
            {'$pull': {'images': {'$regex': RETIRED_STATIC_MEDIA}}, '$inc': {'revision': 1}},
            session=session,
        )
        db.categories.update_many(
            {'image': {'$regex': RETIRED_STATIC_MEDIA}},
            {'$set': {'image': ''}},
            session=session,
        )
        db.category_artworks.update_many(
            {'image': {'$regex': RETIRED_STATIC_MEDIA}},
            {'$set': {'image': ''}},
            session=session,
        )
        db.about_sections.update_many(
            {'config.image_url': {'$regex': RETIRED_STATIC_MEDIA}},
            {'$set': {'config.image_url': ''}},
            session=session,
        )
        db.about_sections.update_many(
            {'config.members.image_url': {'$regex': RETIRED_STATIC_MEDIA}},
            {'$set': {'config.members.$[member].image_url': ''}},
            array_filters=[{'member.image_url': {'$regex': RETIRED_STATIC_MEDIA}}],
            session=session,
        )
        db.settings.update_many(
            {'editorial_images': {'$regex': RETIRED_STATIC_MEDIA}},
            {'$pull': {'editorial_images': {'$regex': RETIRED_STATIC_MEDIA}}},
            session=session,
        )
        db.settings.update_many(
            {'logo': {'$regex': RETIRED_STATIC_MEDIA}},
            {'$set': {'logo': '/brand/zarrin.svg'}},
            session=session,
        )
        db.settings.update_many(
            {'hero_image': {'$regex': RETIRED_STATIC_MEDIA}},
            {'$set': {'hero_image': GALLERY_ASSETS['hero_image']}},
            session=session,
        )
        db.settings.insert_one({'id': migration_id, 'completed_at': now()}, session=session)

    with client.start_session() as session:
        session.with_transaction(migrate)


def initialize():
    client.admin.command('ping')
    for collection in (
        'products', 'categories', 'users', 'orders', 'coupons', 'media', 'music_tracks',
        'settings', 'shipment_reports', 'tickets', 'reviews', 'category_artworks',
        'about_sections', 'contact_messages', 'admin_dashboard_settings',
    ):
        db[collection].create_index('id', unique=True)
    version = f'{ADMIN_ACTIVITY}.version'
    for collection in ADMIN_ACTIVITY_COLLECTIONS.values():
        db[collection].create_index(version, partialFilterExpression={version: {'$exists': True}})
    db.settings.update_one(
        {'_id': CATEGORY_TREE_ID},
        {'$setOnInsert': {'id': CATEGORY_TREE_ID, 'revision': 0}},
        upsert=True,
    )
    db.admin_dashboard_settings.update_one(
        {'id': 'system-thresholds'},
        {'$setOnInsert': {'thresholds': {
            'cpu_warning': 85, 'cpu_critical': 95, 'memory_warning': 80,
            'memory_critical': 90, 'disk_warning': 80, 'disk_critical': 90,
            'low_stock': 2,
        }}},
        upsert=True,
    )
    db.products.create_index('slug', unique=True)
    db.products.create_index('sku', unique=True)
    db.products.create_index([('active', ASCENDING), ('category_id', ASCENDING)])
    db.users.create_index('phone', unique=True)
    ensure_identity_indexes()
    migrate_verified_customer_phones()
    db.orders.create_index([('user_id', ASCENDING), ('idempotency_key', ASCENDING)], unique=True)
    db.orders.create_index('number', unique=True)
    db.orders.create_index([('status', ASCENDING), ('expires_at', ASCENDING)])
    db.orders.create_index([('user_id', ASCENDING), ('created_at', -1), ('id', -1)])
    db.orders.create_index([('status', ASCENDING), ('created_at', -1), ('id', -1)])
    db.orders.create_index([('created_at', -1), ('id', -1)])
    db.order_sms.create_index([('order_id', ASCENDING), ('event', ASCENDING), ('recipient', ASCENDING)], unique=True)
    db.order_sms.create_index([('state', ASCENDING), ('next_attempt_at', ASCENDING)])
    db.order_sms.create_index([('state', ASCENDING), ('claim_until', ASCENDING)])
    db.coupons.create_index('code', unique=True)
    db.refresh_tokens.create_index('expires_at', expireAfterSeconds=0)
    db.otps.create_index('phone', unique=True)
    db.otps.create_index('expires_at', expireAfterSeconds=0)
    db.limits.create_index('expires_at', expireAfterSeconds=0)
    db.wishlists.create_index('user_id', unique=True)
    db.tickets.create_index([('user_id', ASCENDING), ('updated_at', ASCENDING)])
    db.tickets.create_index([('status', ASCENDING), ('updated_at', ASCENDING)])
    db.reviews.create_index([('product_id', ASCENDING), ('user_id', ASCENDING)], unique=True)
    db.reviews.create_index([('product_id', ASCENDING), ('status', ASCENDING)])
    db.products.create_index([('category_id', ASCENDING), ('created_at', -1), ('id', -1)])
    db.users.create_index([('role', ASCENDING), ('created_at', -1), ('id', -1)])
    db.media.create_index([('created_at', -1), ('id', -1)])
    db.media.create_index('url')
    db.media.create_index('object_delete_pending', sparse=True)
    db.shipment_reports.create_index([('published', ASCENDING), ('date', -1), ('id', -1)])
    db.tickets.create_index([('status', ASCENDING), ('updated_at', -1), ('id', -1)])
    db.reviews.create_index([('status', ASCENDING), ('updated_at', -1), ('id', -1)])
    if settings.admin_phone and settings.admin_password:
        admin = db.users.find_one({'$or': [{'id': 'admin'}, {'phone': settings.admin_phone}]})
        if not admin:
            db.users.insert_one({
                'id': 'admin', 'phone': settings.admin_phone, 'name': 'مدیر فروشگاه',
                'role': 'admin', 'password_hash': PasswordHasher().hash(settings.admin_password),
                'created_at': now(), **identity_fields(settings.admin_username, settings.admin_email),
            })
    migrate_gallery_catalog()
    migrate_retired_clothing_media()
    migrate_category_documents()
    db.categories.create_index('slug', unique=True)
    db.categories.create_index([('parent_id', ASCENDING), ('sort_order', ASCENDING), ('name', ASCENDING)])
    db.about_sections.create_index([('is_active', ASCENDING), ('sort_order', ASCENDING), ('id', ASCENDING)])
    db.contact_messages.create_index([('status', ASCENDING), ('created_at', -1), ('id', -1)])
    db.products.update_many({'revision': {'$exists': False}}, {'$set': {'revision': 0}})
