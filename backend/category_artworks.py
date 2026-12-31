"""Reusable category artwork backed by the existing public image library."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from pymongo import ReturnDocument
from typing import Literal

from .admin_lists import ListOptions, choice, listing, search
from .database import client, db, now, public
from .security import admin_user

router = APIRouter(prefix='/api/admin/category-artworks', tags=['category artwork'])


class ArtworkInput(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    kind: Literal['icon', 'avatar']
    media_id: str = Field(min_length=1, max_length=80)
    prompt: str = Field(default='', max_length=4000)

    @field_validator('name', mode='before')
    @classmethod
    def strip_name(cls, value):
        return value.strip() if isinstance(value, str) else value


@router.get('')
def artworks(kind: str = '', options: ListOptions = Depends(), user=Depends(admin_user)):
    choice(kind, ['icon', 'avatar'], 'سبک تصویر')
    query = search(options.q, ['name'])
    if kind:
        query['kind'] = kind
    return listing(db.category_artworks, query, options, sorts={'newest': ('updated_at', -1), 'name': ('name', 1)})


@router.post('', status_code=201)
def save_artwork(data: ArtworkInput, user=Depends(admin_user)):
    def commit(session):
        media = db.media.find_one_and_update(
            {'id': data.media_id, 'deleted': {'$ne': True}, 'public': True, 'type': {'$regex': '^image/'}},
            {'$inc': {'reference_revision': 1}}, session=session,
        )
        if not media:
            raise HTTPException(422, 'یک تصویر عمومی از کتابخانه رسانه انتخاب یا بارگذاری کنید')
        # Reusing the same upload updates its label instead of creating duplicate tiles.
        return public(db.category_artworks.find_one_and_update({'id': data.media_id}, {
            '$set': {'name': data.name, 'kind': data.kind, 'media_id': data.media_id, 'image': media['url'], 'prompt': data.prompt, 'updated_at': now()},
            '$setOnInsert': {'created_at': now()},
        }, upsert=True, return_document=ReturnDocument.AFTER, session=session))

    with client.start_session() as session:
        return session.with_transaction(commit)
