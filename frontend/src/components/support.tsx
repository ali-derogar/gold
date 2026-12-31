'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, ChevronLeft, LifeBuoy, MessageSquare, Plus, RefreshCw, Send, X } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import type { Ticket } from '@/lib/types';
import { date, money } from '@/lib/types';
import { useStore } from './providers';
import { Breadcrumb, ErrorState, Loading, useLoad } from './ui';
import { Login } from './customer';
import { AdminFilters, AdminResults, useAdminList, useAdminQuery } from './admin-tools';
import { OrderPicker } from './order-picker';
import { useMarkAdminActivityOnView, type AdminActivityItem } from './admin/activity';
import { AdminStatusBadge, AdminUnreadBadge, ticketStatusTones } from './admin/status-badge';

const kinds = { question: 'راهنمایی خرید', order: 'پیگیری سفارش' };
const states = { open: 'در انتظار پاسخ', answered: 'پاسخ داده شده', closed: 'بسته شده' };

function TicketList({ items, select, active, admin = false, disabled = false }: {
  items: (Ticket & AdminActivityItem)[]; select: (id: string) => void; active: string; admin?: boolean; disabled?: boolean;
}) {
  return <div className="ticket-list">{items.map(t => <button
    type="button"
    className={`ticket-list-item ${active === t.id ? 'selected' : ''}`}
    data-discard-draft={admin && active !== t.id ? true : undefined}
    data-unread={admin && t.unread_version ? true : undefined}
    aria-pressed={active === t.id}
    disabled={disabled}
    key={t.id}
    onClick={() => { if (active !== t.id) select(t.id); }}
  >
    <span className="ticket-list-icon"><MessageSquare size={19} /></span>
    <span>
      <strong>{t.subject}</strong>
      <small>{kinds[t.kind]}{t.order_number && <> · <bdi>{t.order_number}</bdi></>}{admin && <> · <bdi>{t.phone}</bdi></>}</small>
      <small>{date(t.updated_at)}</small>
    </span>
    {admin ? (
      <span className="admin-status-group">
        {t.unread_version && <AdminUnreadBadge />}
        <AdminStatusBadge tone={ticketStatusTones[t.status]} label={states[t.status]} />
      </span>
    ) : <span className={`ticket-state ${t.status}`}>{states[t.status]}</span>}
    <ChevronLeft size={16} />
  </button>)}{!items.length && <div className="support-empty"><LifeBuoy size={34} /><h3>درخواستی در این بخش نیست</h3><p>گفتگوهای خرید و سفارش اینجا نگهداری می‌شوند.</p></div>}</div>;
}

function TicketThread({ thread, refreshList, admin = false, draft, onBusyChange }: {
  thread: ReturnType<typeof useLoad<Ticket>>;
  refreshList: () => void;
  admin?: boolean;
  draft?: { value: string; onChange: (message: string) => void };
  onBusyChange?: (busy: boolean) => void;
}) {
  const [localMessage, setLocalMessage] = useState(''), [busy, setBusy] = useState(false);
  const message = draft?.value ?? localMessage;
  const setMessage = draft?.onChange ?? setLocalMessage;
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => {
    if (!pending.current) return;
    pending.current.abort();
    pending.current = null;
    onBusyChange?.(false);
  }, [onBusyChange]);
  const { toast } = useStore();
  const { data: ticket, error, loading, refresh, setData } = thread;
  if (!ticket) return loading ? <Loading /> : <ErrorState message={error} retry={refresh} />;

  const path = (admin ? '/admin/tickets/' : '/me/tickets/') + ticket.id;
  const closed = ticket.status === 'closed';
  function refreshConversation() {
    refresh();
    refreshList();
  }

  function startAction() {
    if (loading || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    onBusyChange?.(true);
    return request;
  }

  function finishAction(request: AbortController) {
    if (pending.current !== request) return;
    pending.current = null;
    setBusy(false);
    onBusyChange?.(false);
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const request = startAction();
    if (!request) return;
    const submittedForm = event.currentTarget;
    try {
      const updated = await api<Ticket>(path + '/messages', {
        method: 'POST', body: JSON.stringify({ message }), signal: request.signal,
      });
      if (request.signal.aborted) return;
      setData(updated);
      refreshList();
      setMessage('');
      submittedForm.dispatchEvent(new Event('admin:saved', { bubbles: true }));
      toast('پیام ثبت شد');
    } catch (e) {
      if (request.signal.aborted) return;
      toast((e as Error).message, true);
      if (e instanceof ApiError && e.status === 409) refreshConversation();
    } finally {
      finishAction(request);
    }
  }

  async function toggleStatus() {
    if (!closed && message.trim() && !window.confirm('پاسخ ذخیره نشده است. گفتگو بسته شود؟')) return;
    const request = startAction();
    if (!request) return;
    try {
      const updated = await api<Ticket>(path, {
        method: 'PATCH', body: JSON.stringify({ status: closed ? 'open' : 'closed' }), signal: request.signal,
      });
      if (request.signal.aborted) return;
      setData(updated);
      if (!closed) setMessage('');
      refreshList();
    } catch (e) {
      if (!request.signal.aborted) toast((e as Error).message, true);
    } finally {
      finishAction(request);
    }
  }

  return (
    <section className="panel ticket-thread">
      <div className="section-head">
        <div><span className="eyebrow">{kinds[ticket.kind]}</span><h2>{ticket.subject}</h2></div>
        {admin ? <AdminStatusBadge tone={ticketStatusTones[ticket.status]} label={states[ticket.status]} />
          : <span className={`ticket-state ${ticket.status}`}>{states[ticket.status]}</span>}
      </div>
      {ticket.order_number && <Link className="text-link" href={(admin ? '/admin/orders/' : '/account/orders/') + ticket.order_id}>سفارش <bdi>{ticket.order_number}</bdi><ArrowLeft size={14} /></Link>}
      {admin && <p className="muted">{ticket.name || 'مشتری'} · <bdi>{ticket.phone}</bdi></p>}
      <button type="button" className="text-link" onClick={refreshConversation} disabled={busy || loading}>
        <RefreshCw size={14} aria-hidden="true" /> دریافت پیام‌های تازه
      </button>
      {error && !loading && <p className="error-inline" role="alert">{error}</p>}
      <div className="ticket-messages" aria-busy={loading}>
        {ticket.messages.map(m => (
          <article key={m.id} className={`ticket-message ${m.author}`}>
            <div><strong>{m.author === 'admin' ? 'پشتیبانی zarrin' : 'مشتری'}</strong><time>{date(m.created_at)} · {new Date(m.created_at).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' })}</time></div>
            <p>{m.body}</p>
          </article>
        ))}
      </div>
      {closed ? (
        <div className="notice"><CheckCircle2 size={17} />این گفتگو بسته شده است.{!admin && ' برای موضوع جدید، درخواست تازه‌ای ثبت کن.'}</div>
      ) : ticket.messages.length >= 100 ? (
        <div className="notice">این گفتگو به سقف پیام رسیده است. درخواست تازه‌ای ثبت کنید.</div>
      ) : (
        <form className="form-stack" onSubmit={send}>
          <fieldset className="admin-form-fields" disabled={busy}>
            <label>پیام شما<textarea required minLength={2} maxLength={4000} value={message} onChange={e => setMessage(e.target.value)} placeholder="جزئیات بیشتری برای بررسی بنویس…" /></label>
            <button type="submit" className="btn" disabled={loading || message.trim().length < 2}>
              <Send size={16} />{busy ? 'در حال ارسال…' : 'ارسال پاسخ'}
            </button>
          </fieldset>
        </form>
      )}
      {admin && <button type="button" className="btn outline small" disabled={busy || loading} onClick={toggleStatus}>{closed ? 'بازگشایی گفتگو' : 'بستن گفتگو'}</button>}
    </section>
  );
}

export function SupportPage({ orderId = '' }: { orderId?: string }) {
  const { user, authReady, toast } = useStore();
  const [selected, setSelected] = useState(''), [composing, setComposing] = useState(!!orderId), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [form, setForm] = useState({ subject: '', message: '', kind: orderId ? 'order' : 'question', order_id: orderId });
  const [replyDrafts, setReplyDrafts] = useState(() => new Map<string, string>());
  const [replyBusy, setReplyBusy] = useState(false);
  const actionsBusy = busy || replyBusy;
  const createRequest = useRef<AbortController | null>(null);
  const tickets = useLoad<Ticket[]>(user ? '/me/tickets' : null);
  const thread = useLoad<Ticket>(user && selected ? '/me/tickets/' + selected : null);
  useEffect(() => () => createRequest.current?.abort(), []);

  function changeReply(message: string) {
    setReplyDrafts(previous => {
      const drafts = new Map(previous);
      if (message) drafts.set(selected, message);
      else drafts.delete(selected);
      return drafts;
    });
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (createRequest.current) return;
    const request = new AbortController();
    createRequest.current = request;
    setBusy(true);
    setError('');
    try {
      const ticket = await api<Ticket>('/me/tickets', {
        method: 'POST', body: JSON.stringify(form), signal: request.signal,
      });
      if (request.signal.aborted) return;
      setSelected(ticket.id);
      setComposing(false);
      tickets.refresh();
      setForm({ subject: '', message: '', kind: 'question', order_id: '' });
      toast('درخواست ثبت شد؛ پاسخ در همین صفحه نمایش داده می‌شود');
    } catch (e) {
      if (!request.signal.aborted) setError((e as Error).message);
    } finally {
      createRequest.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  if (!authReady) return <Loading />;
  return <main className="container page-content support-page"><Breadcrumb current="پشتیبانی" /><header className="page-heading store-page-heading support-masthead"><div><span className="eyebrow">ZARRIN / CUSTOMER CARE</span><h1>همراهت هستیم</h1><p>از انتخاب سایز تا پیگیری سفارش؛ درخواستت را بنویس و پاسخ را همین‌جا دنبال کن.</p></div><span className="page-heading-stamp" dir="ltr">ZARRIN<br />CARE</span></header>
    {!user ? <Login /> : <>
      <div className="support-intro"><div><LifeBuoy size={26} /><span><strong>پشتیبانی خرید و سفارش</strong><small>گفتگوها فقط برای تو و تیم فروشگاه قابل مشاهده‌اند.</small></span></div><button type="button" className="btn small" disabled={actionsBusy} onClick={() => { setComposing(true); setSelected(''); setError(''); }}><Plus size={16} />درخواست جدید</button></div>
      <div className="support-layout support-workspace"><section className="support-ticket-rail"><div className="section-head"><div><span className="eyebrow">YOUR CONVERSATIONS</span><h2>درخواست‌های من</h2></div><span className="ticket-count">{money(tickets.data?.length || 0)} درخواست</span></div>{tickets.loading ? <Loading /> : tickets.error ? <ErrorState message={tickets.error} retry={tickets.refresh} /> : <TicketList items={tickets.data || []} active={selected} disabled={actionsBusy} select={id => { setSelected(id); setComposing(false); }} />}</section>
        <section className="support-thread-panel">{composing ? <form className="panel form-stack" onSubmit={create}><fieldset className="admin-form-fields" disabled={busy}><div className="section-head"><div><span className="eyebrow">NEW MESSAGE / ZARRIN CARE</span><h2>درخواست جدید</h2></div><button type="button" className="icon-button" aria-label="بستن فرم درخواست" onClick={() => setComposing(false)}><X size={18} /></button></div><label>موضوع درخواست<select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })}>{Object.entries(kinds).map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select></label><OrderPicker value={form.order_id} required={form.kind !== 'question'} onChange={order_id => setForm({ ...form, order_id })} /><label>عنوان<input required minLength={3} maxLength={120} value={form.subject} onChange={e => setForm({ ...form, subject: e.target.value })} placeholder="مثلاً راهنمایی اندازه یا پیگیری ارسال" /></label><label>شرح درخواست<textarea required minLength={10} maxLength={4000} value={form.message} onChange={e => setForm({ ...form, message: e.target.value })} placeholder="جزئیات را بنویس تا بهتر راهنمایی‌ات کنیم." /></label>{error && <div className="error-inline" role="alert">{error}</div>}<button type="submit" className="btn" disabled={busy || form.message.trim().length < 10}><Send size={16} />{busy ? 'در حال ثبت…' : 'ثبت درخواست'}</button></fieldset></form> : selected ? (
          <TicketThread
            key={selected}
            thread={thread}
            refreshList={tickets.refresh}
            draft={{ value: replyDrafts.get(selected) ?? '', onChange: changeReply }}
            onBusyChange={setReplyBusy}
          />
        ) : <div className="support-empty panel"><MessageSquare size={38}/><h2>گفتگو را از اینجا شروع کن</h2><p>یک درخواست تازه ثبت کن یا گفتگوی قبلی را انتخاب کن.</p><Link className="text-link" href="/faq">پرسش‌های متداول <ArrowLeft size={15} /></Link></div>}</section>
      </div>
    </>}
  </main>;
}

export function AdminSupport() {
  const state=useAdminQuery('/admin/support',{sort:'newest'}), tickets=useAdminList<Ticket & AdminActivityItem>('/admin/tickets',state,'ticket');
  const selected=state.values.ticket || '', thread=useLoad<Ticket & AdminActivityItem>(selected?'/admin/tickets/'+selected:null);
  useMarkAdminActivityOnView('support', thread.error ? undefined : thread.data, tickets.refresh);
  const [threadBusy, setThreadBusy] = useState(false);
  const { kind, page } = state.values;
  const { update } = state;
  useEffect(() => {
    if (kind === 'return' || kind === 'exchange') update({ kind: 'order', page }, true);
  }, [kind, page, update]);
  return <><div className="admin-title"><div><h1>پشتیبانی</h1><p>گفتگوهای مشتری دربارهٔ خرید و پیگیری سفارش.</p></div></div>
    <div className="admin-card"><AdminFilters state={state} placeholder="موضوع، نام، موبایل یا سفارش…" dateLabel="آخرین فعالیت" fields={[{key:'status',label:'وضعیت درخواست',options:states},{key:'kind',label:'نوع درخواست',options:kinds}]} /></div>
    <div className="support-layout admin-support"><section className="admin-card"><AdminResults load={tickets} state={state} empty="هنوز درخواستی ثبت نشده است." keepResultsOnRefresh>{items=><TicketList items={items} active={selected} select={ticket=>state.update({ticket,page:state.values.page})} admin disabled={threadBusy} />}</AdminResults></section><div>{selected ? <TicketThread key={selected} thread={thread} refreshList={tickets.refresh} admin onBusyChange={setThreadBusy} /> : <div className="support-empty panel"><LifeBuoy size={36}/><h2>یک درخواست را انتخاب کنید</h2><p>پاسخ و بستن گفتگو از این بخش انجام می‌شود.</p></div>}</div></div></>;
}
