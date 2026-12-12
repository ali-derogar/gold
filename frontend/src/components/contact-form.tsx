'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, Send } from 'lucide-react';
import { api } from '@/lib/api';
import { useStore } from './providers';

type Receipt = { id: string; status: string };
const empty = { name: '', email: '', phone: '', subject: '', message: '' };

export function ContactForm() {
  const [form, setForm] = useState(empty), [busy, setBusy] = useState(false), [error, setError] = useState(''), [reference, setReference] = useState('');
  const { toast } = useStore();
  const mounted = useRef(false), submitting = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const change = (key: keyof typeof empty, value: string) => setForm(current => ({ ...current, [key]: value }));
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting.current) return;
    if (!form.email.trim() && !form.phone.trim()) { setError('برای پاسخ‌گویی، ایمیل یا شماره تماس را وارد کن.'); return; }
    submitting.current = true;
    setBusy(true); setError('');
    try {
      const receipt = await api<Receipt>('/contact', { method: 'POST', body: JSON.stringify(form) });
      if (mounted.current) { setReference(receipt.id); setForm(empty); toast('پیام شما ثبت شد.'); }
    } catch (e) { if (mounted.current) setError((e as Error).message); }
    finally { submitting.current = false; if (mounted.current) setBusy(false); }
  };
  if (reference) return <div className="contact-success" role="status"><CheckCircle2 size={34} /><h2>پیامت به دست ما رسید</h2><p>تیم گالری زرین در اولین فرصت با شما تماس می‌گیرد.</p><small>شماره پیگیری: <bdi dir="ltr">{reference.slice(0, 8).toUpperCase()}</bdi></small><button className="btn outline small" type="button" onClick={() => setReference('')}>ارسال پیام دیگر</button></div>;
  return <form className="contact-form form-stack" onSubmit={submit} aria-busy={busy}>
    <div className="contact-form-intro"><span className="eyebrow">واحد ارتباط با مشتری</span><h2>پیامت را برای ما بفرست</h2><p className="muted">اطلاعات تماس را برای پاسخ‌گویی وارد کن.</p></div>
    <div className="form-grid"><label>نام<input name="name" required minLength={2} maxLength={120} value={form.name} onChange={event => change('name', event.target.value)} autoComplete="name" disabled={busy} /></label><label>ایمیل<input name="email" type="email" maxLength={254} required={!form.phone.trim()} aria-describedby="contact-response-hint" value={form.email} onChange={event => change('email', event.target.value)} autoComplete="email" dir="ltr" disabled={busy} /></label><label>شماره تماس<input name="phone" type="tel" maxLength={40} required={!form.email.trim()} aria-describedby="contact-response-hint" value={form.phone} onChange={event => change('phone', event.target.value)} autoComplete="tel" dir="ltr" disabled={busy} /></label><label>موضوع<input name="subject" maxLength={200} value={form.subject} onChange={event => change('subject', event.target.value)} disabled={busy} /></label></div>
    <label>متن پیام<textarea name="message" required minLength={10} maxLength={4000} rows={6} value={form.message} onChange={event => change('message', event.target.value)} aria-describedby="contact-message-hint" disabled={busy} /></label>
    <small className="admin-note" id="contact-message-hint">برای بررسی بهتر، پیام را دست‌کم در ۱۰ نویسه بنویس.</small>
    <small className="admin-note" id="contact-response-hint">برای پاسخ‌گویی، ایمیل یا شماره تماس لازم است.</small>
    {error && <p className="error-inline" role="alert">{error}</p>}
    <button type="submit" className="btn" disabled={busy || (!form.email.trim() && !form.phone.trim()) || form.message.trim().length < 10}><Send size={16} />{busy ? 'در حال ارسال…' : 'ارسال پیام'}</button>
  </form>;
}
