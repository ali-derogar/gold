"""Public about/contact content and the administrator's contact-message inbox."""
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException

from .admin_lists import ListOptions, choice, listing, search
from .database import db, now, public, public_product_filter
from .schemas import AboutSectionInput, AboutSectionReorder, ContactMessageInput, ContactMessageStatusInput
from .security import admin_user, limit

router = APIRouter(prefix='/api')


def _about_sections(active_only=False):
    query = {'is_active': {'$ne': False}} if active_only else {}
    return list(db.about_sections.find(query).sort([('sort_order', 1), ('id', 1)]))


def _about_statistics():
    return [
        {'label': 'محصول فعال', 'value': db.products.count_documents(public_product_filter())},
        {'label': 'دسته‌بندی فعال', 'value': db.categories.count_documents({'is_active': {'$ne': False}})},
        {'label': 'سفارش ارسال‌شده', 'value': db.orders.count_documents({'status': {'$in': ['shipped', 'delivered']}})},
    ]


@router.get('/about')
def public_about():
    sections = []
    for row in _about_sections(active_only=True):
        item = public(row)
        if item.get('type') == 'statistics':
            item.setdefault('config', {})['values'] = _about_statistics()
        sections.append(item)
    return {'sections': sections}


@router.get('/contact')
def public_contact():
    settings = db.settings.find_one({'id': 'store'}) or {}
    phone = settings.get('support_phone', '')
    email = settings.get('support_email', '')
    hours = [line.strip() for line in (settings.get('working_hours') or '').splitlines() if line.strip()]
    return {
        'contact_info': {
            'heading': settings.get('contact_heading') or 'ارتباط با گالری زرین',
            'intro': settings.get('contact_intro') or '',
            'address': settings.get('address') or '',
            'phones': [phone] if phone else [],
            'emails': [email] if email else [],
            'working_hours': [
                {'day': line.split(':', 1)[0].strip(), 'hours': line.split(':', 1)[1].strip()}
                if ':' in line else {'day': line, 'hours': ''}
                for line in hours
            ],
            'map_url': settings.get('map_url') or '',
            'map_latitude': settings.get('map_latitude'),
            'map_longitude': settings.get('map_longitude'),
        },
        'social_links': {'instagram': settings.get('instagram') or ''},
    }


@router.post('/contact', status_code=201)
def submit_contact_message(data: ContactMessageInput):
    # Key by the supplied reply address so users behind a shared Next/proxy IP
    # do not consume one another's allowance.
    limit('public-contact:' + (data.email or data.phone), 5, 3600)
    stamp = now()
    message = {
        'id': str(uuid4()), 'name': data.name, 'email': data.email or '', 'phone': data.phone or '',
        'subject': data.subject or '', 'message': data.message, 'status': 'new', 'admin_note': '',
        'created_at': stamp, 'updated_at': stamp,
    }
    db.contact_messages.insert_one(message)
    return {'id': message['id'], 'status': message['status'], 'created_at': stamp}


def _about_label(data: AboutSectionInput):
    if data.label:
        return data.label
    return data.config.title or {
        'text': 'متن درباره ما', 'image': 'تصویر', 'team_members': 'تیم ما', 'statistics': 'آمار فروشگاه',
    }[data.type]


@router.get('/admin/about/sections')
def admin_about_sections(user=Depends(admin_user)):
    return [public(row) for row in _about_sections()]


@router.post('/admin/about/sections', status_code=201)
def create_about_section(data: AboutSectionInput, user=Depends(admin_user)):
    timestamp = now().isoformat()
    row = {
        'id': str(uuid4()), 'type': data.type, 'label': _about_label(data), 'is_active': data.is_active,
        'sort_order': db.about_sections.count_documents({}), 'config': data.config.model_dump(),
        'created_at': timestamp, 'updated_at': timestamp,
    }
    db.about_sections.insert_one(row)
    return public(row)


@router.put('/admin/about/sections/reorder')
def reorder_about_sections(data: AboutSectionReorder, user=Depends(admin_user)):
    rows = _about_sections()
    ids = [str(row['id']) for row in rows]
    if len(set(data.ordered_ids)) != len(data.ordered_ids) or set(data.ordered_ids) != set(ids):
        raise HTTPException(400, 'ترتیب باید همهٔ بخش‌ها را یک بار شامل شود')
    stamp = now().isoformat()
    for position, section_id in enumerate(data.ordered_ids):
        db.about_sections.update_one({'id': section_id}, {'$set': {'sort_order': position, 'updated_at': stamp}})
    return [public(db.about_sections.find_one({'id': section_id})) for section_id in data.ordered_ids]


@router.put('/admin/about/sections/{section_id}')
def update_about_section(section_id: str, data: AboutSectionInput, user=Depends(admin_user)):
    if not db.about_sections.find_one({'id': section_id}):
        raise HTTPException(404, 'بخش درباره ما پیدا نشد')
    updates = {
        'type': data.type, 'label': _about_label(data), 'is_active': data.is_active,
        'config': data.config.model_dump(), 'updated_at': now().isoformat(),
    }
    db.about_sections.update_one({'id': section_id}, {'$set': updates})
    return public(db.about_sections.find_one({'id': section_id}))


@router.delete('/admin/about/sections/{section_id}')
def delete_about_section(section_id: str, user=Depends(admin_user)):
    result = db.about_sections.delete_one({'id': section_id})
    if not result.deleted_count:
        raise HTTPException(404, 'بخش درباره ما پیدا نشد')
    return {'ok': True}


@router.get('/admin/contact-messages')
def admin_contact_messages(status: str = '', options: ListOptions = Depends(), user=Depends(admin_user)):
    choice(status, ['new', 'read', 'replied'], 'وضعیت پیام')
    query = {**search(options.q, ['name', 'email', 'phone', 'subject', 'message']), **options.dates()}
    if status:
        query['status'] = status
    return listing(
        db.contact_messages, query, options,
        sorts={'newest': ('created_at', -1), 'oldest': ('created_at', 1), 'status': ('status', 1), 'name': ('name', 1)},
        default='newest',
    )


@router.get('/admin/contact-messages/{message_id}')
def admin_contact_message(message_id: str, user=Depends(admin_user)):
    message = db.contact_messages.find_one({'id': message_id})
    if not message:
        raise HTTPException(404, 'پیام پیدا نشد')
    return public(message)


@router.patch('/admin/contact-messages/{message_id}')
def update_contact_message(message_id: str, data: ContactMessageStatusInput, user=Depends(admin_user)):
    if not db.contact_messages.find_one({'id': message_id}):
        raise HTTPException(404, 'پیام پیدا نشد')
    db.contact_messages.update_one({'id': message_id}, {'$set': {
        'status': data.status, 'admin_note': data.admin_note, 'updated_at': now(),
    }})
    return public(db.contact_messages.find_one({'id': message_id}))


@router.delete('/admin/contact-messages/{message_id}')
def delete_contact_message(message_id: str, user=Depends(admin_user)):
    result = db.contact_messages.delete_one({'id': message_id})
    if not result.deleted_count:
        raise HTTPException(404, 'پیام پیدا نشد')
    return {'ok': True}
