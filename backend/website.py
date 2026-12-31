"""Public about/contact content and the administrator's contact-message inbox."""
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from pymongo import ReturnDocument

from .admin_lists import ListOptions, choice, listing, search
from .database import ADMIN_ACTIVITY, client, db, new_admin_activity, now, public
from .media import validate_uploaded_images
from .schemas import AboutSectionFooterInput, AboutSectionInput, AboutSectionReorder, ContactMessageInput, ContactMessageStatusInput
from .security import admin_user, limit

router = APIRouter(prefix='/api')
ABOUT_IMAGE_ERROR = 'تصویر عمومی بخش درباره ما در کتابخانه رسانه پیدا نشد'


def _about_sections(*, active_only=False, footer=False):
    query = {'is_active': {'$ne': False}} if active_only else {}
    if footer:
        query['show_in_footer'] = True
    return list(db.about_sections.find(query).sort([('sort_order', 1), ('id', 1)]))


def _about_statistics():
    return [
        {'label': 'محصول فعال', 'value': db.products.count_documents({'active': True})},
        {'label': 'دسته‌بندی فعال', 'value': db.categories.count_documents({'is_active': {'$ne': False}})},
        {'label': 'سفارش ارسال‌شده', 'value': db.orders.count_documents({'status': {'$in': ['shipped', 'delivered']}})},
    ]


@router.get('/about')
def public_about(footer: bool = False):
    sections = [public(row) for row in _about_sections(active_only=True, footer=footer)]
    statistics = [section for section in sections if section.get('type') == 'statistics']
    if statistics:
        values = _about_statistics()
        for section in statistics:
            section.setdefault('config', {})['values'] = values
    return {'sections': sections}


@router.get('/contact')
def public_contact():
    settings = db.settings.find_one({'id': 'store'}) or {}
    phone = settings.get('support_phone', '')
    email = settings.get('support_email', '')
    hours = [line.strip() for line in (settings.get('working_hours') or '').splitlines() if line.strip()]
    return {
        'contact_info': {
            'heading': settings.get('contact_heading') or 'ارتباط با zarrin',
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
def submit_contact_message(data: ContactMessageInput, request: Request):
    # Keep a wider allowance for shared IPs while limiting submissions across reply addresses.
    limit('public-contact-ip:' + request.client.host, 30, 3600)
    limit('public-contact:' + (data.email or data.phone), 5, 3600)
    stamp = now()
    message = {
        'id': str(uuid4()), 'name': data.name, 'email': data.email or '', 'phone': data.phone or '',
        'subject': data.subject or '', 'message': data.message, 'status': 'new', 'admin_note': '',
        'created_at': stamp, 'updated_at': stamp, 'revision': 0,
        ADMIN_ACTIVITY: new_admin_activity(),
    }
    db.contact_messages.insert_one(message)
    return {'id': message['id'], 'status': message['status'], 'created_at': stamp}


def _about_label(data: AboutSectionInput):
    if data.label:
        return data.label
    return data.config.title or {
        'text': 'متن درباره ما', 'image': 'تصویر', 'team_members': 'تیم ما', 'statistics': 'آمار فروشگاه',
    }[data.type]


def _about_image_urls(config):
    return {config.get('image_url'), *(member.get('image_url') for member in config.get('members') or [])}


@router.get('/admin/about/sections')
def admin_about_sections(user=Depends(admin_user)):
    return [public(row) for row in _about_sections()]


@router.post('/admin/about/sections', status_code=201)
def create_about_section(data: AboutSectionInput, user=Depends(admin_user)):
    config = data.config.model_dump()
    last = db.about_sections.find_one({'sort_order': {'$type': 'number'}}, {'sort_order': 1}, sort=[('sort_order', -1)]) or {}
    timestamp = now().isoformat()
    row = {
        'id': str(uuid4()), 'type': data.type, 'label': _about_label(data), 'is_active': data.is_active,
        'sort_order': last.get('sort_order', -1) + 1, 'config': config,
        'created_at': timestamp, 'updated_at': timestamp,
    }
    def commit(session):
        validate_uploaded_images(_about_image_urls(config), ABOUT_IMAGE_ERROR, session=session)
        db.about_sections.insert_one(row, session=session)

    with client.start_session() as session:
        session.with_transaction(commit)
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
    config = data.config.model_dump()
    updates = {
        'type': data.type, 'label': _about_label(data), 'is_active': data.is_active,
        'config': config, 'updated_at': now().isoformat(),
    }
    def commit(session):
        current = db.about_sections.find_one({'id': section_id}, session=session)
        if not current:
            raise HTTPException(404, 'بخش درباره ما پیدا نشد')
        validate_uploaded_images(
            _about_image_urls(config) - _about_image_urls(current.get('config') or {}), ABOUT_IMAGE_ERROR, session=session,
        )
        return public(db.about_sections.find_one_and_update(
            {'id': section_id}, {'$set': updates}, return_document=ReturnDocument.AFTER, session=session,
        ))

    with client.start_session() as session:
        return session.with_transaction(commit)


@router.delete('/admin/about/sections/{section_id}')
def delete_about_section(section_id: str, user=Depends(admin_user)):
    result = db.about_sections.delete_one({'id': section_id})
    if not result.deleted_count:
        raise HTTPException(404, 'بخش درباره ما پیدا نشد')
    return {'ok': True}


@router.patch('/admin/about/sections/{section_id}/footer')
def update_about_section_footer(section_id: str, data: AboutSectionFooterInput, user=Depends(admin_user)):
    updated = db.about_sections.find_one_and_update(
        {'id': section_id},
        {'$set': {'show_in_footer': data.show_in_footer, 'updated_at': now().isoformat()}},
        return_document=ReturnDocument.AFTER,
    )
    if not updated:
        raise HTTPException(404, 'بخش درباره ما پیدا نشد')
    return public(updated)


@router.get('/admin/contact-messages')
def admin_contact_messages(status: str = '', options: ListOptions = Depends(), user=Depends(admin_user)):
    choice(status, ['new', 'read', 'replied'], 'وضعیت پیام')
    query = {**search(options.q, ['name', 'email', 'phone', 'subject', 'message']), **options.dates()}
    if status:
        query['status'] = status
    return listing(
        db.contact_messages, query, options,
        sorts={'newest': ('created_at', -1), 'oldest': ('created_at', 1), 'status': ('status', 1), 'name': ('name', 1)},
        default='newest', admin_id=user['id'],
    )


@router.get('/admin/contact-messages/{message_id}')
def admin_contact_message(message_id: str, user=Depends(admin_user)):
    message = db.contact_messages.find_one({'id': message_id})
    if not message:
        raise HTTPException(404, 'پیام پیدا نشد')
    return public(message, admin_id=user['id'])


@router.patch('/admin/contact-messages/{message_id}')
def update_contact_message(message_id: str, data: ContactMessageStatusInput, user=Depends(admin_user)):
    query = {'id': message_id}
    if data.revision == 0:
        query['$or'] = [{'revision': 0}, {'revision': {'$exists': False}}]
    elif data.revision is not None:
        query['revision'] = data.revision
    updated = db.contact_messages.find_one_and_update(
        query,
        {'$set': {'status': data.status, 'admin_note': data.admin_note, 'updated_at': now()},
         '$inc': {'revision': 1}},
        return_document=ReturnDocument.AFTER,
    )
    if updated:
        return public(updated, admin_id=user['id'])
    if not db.contact_messages.find_one({'id': message_id}, {'_id': 1}):
        raise HTTPException(404, 'پیام پیدا نشد')
    raise HTTPException(409, 'وضعیت یا یادداشت پیام تغییر کرده است. آخرین نسخه را دریافت کنید.')


@router.delete('/admin/contact-messages/{message_id}')
def delete_contact_message(message_id: str, user=Depends(admin_user)):
    result = db.contact_messages.delete_one({'id': message_id})
    if not result.deleted_count:
        raise HTTPException(404, 'پیام پیدا نشد')
    return {'ok': True}
