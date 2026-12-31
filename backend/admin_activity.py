"""Unread activity for the authenticated administrator."""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, UUID4

from .database import ADMIN_ACTIVITY, ADMIN_ACTIVITY_COLLECTIONS, db
from .security import admin_user

router = APIRouter(prefix='/api/admin')
ActivitySection = Literal['orders', 'support', 'contact-messages', 'reviews', 'customers']


def unread_activity(admin_id):
    return {
        f'{ADMIN_ACTIVITY}.version': {'$exists': True},
        f'{ADMIN_ACTIVITY}.seen_by': {'$ne': admin_id},
    }


def section_scope(section):
    return {'role': 'customer'} if section == 'customers' else {}


class ActivityReceipt(BaseModel):
    version: UUID4


@router.get('/activity-counts')
def activity_counts(user=Depends(admin_user)):
    return {
        section: db[collection].count_documents({**section_scope(section), **unread_activity(user['id'])})
        for section, collection in ADMIN_ACTIVITY_COLLECTIONS.items()
    }


@router.post('/activity/{section}/{item_id}/seen', status_code=204)
def mark_activity_seen(section: ActivitySection, item_id: str, receipt: ActivityReceipt, user=Depends(admin_user)):
    collection = db[ADMIN_ACTIVITY_COLLECTIONS[section]]
    item = {'id': item_id, **section_scope(section)}
    result = collection.update_one(
        {**item, f'{ADMIN_ACTIVITY}.version': str(receipt.version)},
        {'$addToSet': {f'{ADMIN_ACTIVITY}.seen_by': user['id']}},
    )
    if result.matched_count:
        return
    if not collection.find_one(item, {'_id': 1}):
        raise HTTPException(404, 'مورد پیدا نشد')
    raise HTTPException(409, 'محتوای تازه‌ای رسیده است؛ دوباره بررسی کنید')
