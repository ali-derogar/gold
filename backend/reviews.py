"""Moderated product reviews from customers with delivered purchases."""
from uuid import uuid4
from fastapi import APIRouter, Depends, HTTPException, Query
from pymongo import ReturnDocument
from .admin_activity import unread_activity
from .database import ADMIN_ACTIVITY, db, new_admin_activity, now, public
from .security import current_user, admin_user, limit
from .schemas import ReviewInput, ReviewStatus
from .admin_lists import ListOptions, listing, search, choice

router=APIRouter(prefix='/api')


def eligible(product_id,user_id):
    return bool(db.orders.find_one({'user_id':user_id,'status':'delivered','items.product_id':product_id},{'_id':1}))


@router.get('/products/{product_id}/reviews')
def reviews(product_id:str):
    if not db.products.find_one({'id':product_id,'active':True}):raise HTTPException(404,'محصول پیدا نشد')
    query={'product_id':product_id,'status':'approved'}
    aggregate=list(db.reviews.aggregate([{'$match':query},{'$group':{'_id':None,'count':{'$sum':1},'average':{'$avg':'$rating'}}}]))
    summary=aggregate[0] if aggregate else {'count':0,'average':0}
    items=[{k:r[k] for k in ['id','name','rating','message','created_at']} for r in db.reviews.find(query).sort('created_at',-1).limit(50)]
    return {'items':items,'count':summary['count'],'average':round(summary['average'],1)}


@router.get('/me/reviews/{product_id}')
def own_review(product_id:str,user=Depends(current_user)):
    review=db.reviews.find_one({'product_id':product_id,'user_id':user['id']})
    return {'can_review':eligible(product_id,user['id']),'review':public(review)}


@router.put('/products/{product_id}/review')
def save_review(product_id:str,data:ReviewInput,user=Depends(current_user)):
    limit('review:'+user['id'],10,3600)
    product=db.products.find_one({'id':product_id,'active':True})
    if not product:raise HTTPException(404,'محصول پیدا نشد')
    if not eligible(product_id,user['id']):raise HTTPException(403,'ثبت دیدگاه پس از تحویل خرید این محصول فعال می‌شود')
    stamp = now()
    content = data.model_dump()
    changed = {'$or': [
        {'$ne': [{'$ifNull': [f'${field}', None]}, {'$literal': value}]}
        for field, value in content.items()
    ]}
    fields = {
        **content, 'status': 'pending', 'updated_at': stamp, 'product_name': product['name'],
        'name': (user.get('name', '').split() or ['خریدار zarrin'])[0],
        ADMIN_ACTIVITY: new_admin_activity(),
    }
    # Compare against the stored review in the same write to preserve moderation on retries.
    replacement = {'$mergeObjects': ['$$ROOT', {'$literal': fields}, {
        'id': {'$ifNull': ['$id', str(uuid4())]},
        'created_at': {'$ifNull': ['$created_at', stamp]},
        'revision': {'$add': [{'$ifNull': ['$revision', 0]}, 1]},
    }]}
    review = db.reviews.find_one_and_update(
        {'product_id': product_id, 'user_id': user['id']},
        [{'$replaceWith': {'$cond': [changed, replacement, '$$ROOT']}}],
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    return public(review)


@router.get('/admin/reviews')
def admin_reviews(status:str='',product_id:str='',rating:int|None=Query(None,ge=1,le=5),options:ListOptions=Depends(),user=Depends(admin_user)):
    choice(status,['pending','approved','rejected','unread'],'وضعیت دیدگاه')
    query={**search(options.q,['message','name','product_name']),**options.dates()}
    if status == 'unread':
        query.update(unread_activity(user['id']))
    elif status:
        query['status'] = status
    if product_id:query['product_id']=product_id
    if rating is not None:query['rating']=rating
    return listing(db.reviews,query,options,sorts={'newest':('updated_at',-1),'oldest':('updated_at',1),'rating-asc':('rating',1),'rating-desc':('rating',-1)},admin_id=user['id'])


@router.patch('/admin/reviews/{review_id}')
def moderate_review(review_id:str,data:ReviewStatus,user=Depends(admin_user)):
    stamp = now()
    updated = db.reviews.find_one_and_update(
        {'id': review_id, 'revision': data.revision},
        {'$set': {'status': data.status, 'moderated_at': stamp, 'updated_at': stamp}, '$inc': {'revision': 1},
         '$addToSet': {f'{ADMIN_ACTIVITY}.seen_by': user['id']}},
        return_document=ReturnDocument.AFTER,
    )
    if updated:
        return public(updated)
    if not db.reviews.find_one({'id': review_id}, {'_id': 1}):
        raise HTTPException(404, 'دیدگاه پیدا نشد')
    raise HTTPException(409, 'متن یا وضعیت دیدگاه تغییر کرده؛ دوباره دریافت و بررسی کنید')
