"""Private customer conversations about purchases and orders."""
from uuid import uuid4
from fastapi import APIRouter, Depends, HTTPException
from .database import ADMIN_ACTIVITY, db, new_admin_activity, now, public
from .security import current_user, admin_user, limit
from .schemas import TicketInput, TicketReply, TicketStatus
from .admin_lists import ListOptions, listing, search, choice

router=APIRouter(prefix='/api')
LEGACY_ORDER_KINDS = ['return', 'exchange']
SUPPORT_KIND_STAGE = {'$set': {'kind': {'$cond': [
    {'$in': ['$kind', LEGACY_ORDER_KINDS]}, 'order', '$kind',
]}}}


def support_kind(kind):
    return 'order' if kind in LEGACY_ORDER_KINDS else kind


def ticket_payload(ticket, *, admin_id=None):
    payload = public(ticket, admin_id=admin_id)
    payload['kind'] = support_kind(payload['kind'])
    return payload


def find_ticket(ticket_id,user):
    query={'id':ticket_id}
    if user['role']!='admin':query['user_id']=user['id']
    ticket=db.tickets.find_one(query)
    if not ticket:raise HTTPException(404,'درخواست پیدا نشد')
    return ticket_payload(ticket, admin_id=user['id'] if user['role'] == 'admin' else None)


@router.get('/me/tickets')
def customer_tickets(user=Depends(current_user)):
    return [ticket_payload(t) for t in db.tickets.find({'user_id':user['id']},{'messages':0}).sort('updated_at',-1).limit(200)]


@router.post('/me/tickets',status_code=201)
def create_ticket(data:TicketInput,user=Depends(current_user)):
    limit('ticket-create:'+user['id'],5,3600)
    order=None
    if data.order_id:
        order=db.orders.find_one({'id':data.order_id,'user_id':user['id']})
        if not order:raise HTTPException(404,'سفارش پیدا نشد')
    if data.kind == 'order' and not order:
        raise HTTPException(422,'سفارش مربوط به درخواست را انتخاب کنید')
    stamp=now()
    ticket={'id':str(uuid4()),'user_id':user['id'],'phone':user['phone'],'name':user.get('name',''),
        'kind':data.kind,'subject':data.subject,'order_id':data.order_id,'order_number':order['number'] if order else '',
        'status':'open','created_at':stamp,'updated_at':stamp,
        'messages':[{'id':str(uuid4()),'author':'customer','body':data.message,'created_at':stamp}],
        ADMIN_ACTIVITY: new_admin_activity()}
    db.tickets.insert_one(ticket)
    return public(ticket)


@router.get('/me/tickets/{ticket_id}')
def customer_ticket(ticket_id:str,user=Depends(current_user)):
    # Customer endpoints are always scoped, even when an administrator shops.
    ticket=db.tickets.find_one({'id':ticket_id,'user_id':user['id']})
    if not ticket:raise HTTPException(404,'درخواست پیدا نشد')
    return ticket_payload(ticket)


def reply(ticket,data,user,author):
    limit('ticket-reply:'+user['id'],30,3600)
    stamp = now()
    message={'id':str(uuid4()),'author':author,'body':data.message,'created_at':stamp}
    changes = {'status': 'answered' if author == 'admin' else 'open', 'updated_at': stamp}
    if author == 'customer':
        changes[ADMIN_ACTIVITY] = new_admin_activity()
    result=db.tickets.update_one({'id':ticket['id'],'status':{'$ne':'closed'},'messages.99':{'$exists':False}},
        {'$push':{'messages':message},'$set':changes})
    if not result.modified_count:raise HTTPException(409,'درخواست بسته شده یا گفتگو به سقف ۱۰۰ پیام رسیده است؛ درخواست تازه‌ای ثبت کنید')
    return ticket_payload(db.tickets.find_one({'id':ticket['id']}), admin_id=user['id'] if author == 'admin' else None)


@router.post('/me/tickets/{ticket_id}/messages')
def customer_reply(ticket_id:str,data:TicketReply,user=Depends(current_user)):
    ticket=customer_ticket(ticket_id,user)
    return reply(ticket,data,user,'customer')


@router.get('/admin/tickets')
def admin_tickets(status:str='',kind:str='',options:ListOptions=Depends(),user=Depends(admin_user)):
    choice(status,['open','answered','closed'],'وضعیت درخواست')
    kind = choice(support_kind(kind), ['question', 'order'], 'نوع درخواست')
    query={**search(options.q,['subject','name','phone','order_number']),**options.dates('updated_at')}
    if status:query['status']=status
    if kind:query['kind']=kind
    return listing(db.tickets,query,options,sorts={'newest':('updated_at',-1),'oldest':('updated_at',1)},projection={'messages':0},stages=[SUPPORT_KIND_STAGE],admin_id=user['id'])


@router.get('/admin/tickets/{ticket_id}')
def admin_ticket(ticket_id:str,user=Depends(admin_user)):
    return find_ticket(ticket_id,user)


@router.post('/admin/tickets/{ticket_id}/messages')
def admin_reply(ticket_id:str,data:TicketReply,user=Depends(admin_user)):
    return reply(find_ticket(ticket_id,user),data,user,'admin')


@router.patch('/admin/tickets/{ticket_id}')
def change_status(ticket_id:str,data:TicketStatus,user=Depends(admin_user)):
    find_ticket(ticket_id,user)
    db.tickets.update_one({'id':ticket_id},{'$set':{'status':data.status,'updated_at':now()}})
    return ticket_payload(db.tickets.find_one({'id':ticket_id}), admin_id=user['id'])
