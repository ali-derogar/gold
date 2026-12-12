'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { addDays, fromJalali, iranLocal, iranToday, iranToISO, isISODate, jalaliParts, jalaliText } from '@/lib/jalali';
import { money } from '@/lib/types';

export function JalaliDate({ label, value, onChange, required = false }: { label: string; value: string; onChange: (v: string) => void; required?: boolean }) {
  const id = useId(), [text, setText] = useState(jalaliText(value)), [open, setOpen] = useState(false), [month, setMonth] = useState(isISODate(value) ? value : iranToday()), [touched, setTouched] = useState(false);
  const input = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null);
  useEffect(() => { setText(jalaliText(value)); input.current?.setCustomValidity(''); if (isISODate(value)) setMonth(value); }, [value]);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', close); return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  const [y, m, day] = jalaliParts(month), start = addDays(month, 1 - day);
  const next = addDays(start, 32), [ny, nm] = jalaliParts(next), nextStart = fromJalali(`${ny}/${nm}/1`)!;
  const count = Math.round((Date.parse(nextStart) - Date.parse(start)) / 86400000), offset = (new Date(start + 'T12:00:00Z').getUTCDay() + 1) % 7;
  const choose = (iso: string) => { onChange(iso); setOpen(false); input.current?.focus(); };
  return <div className="jalali-field" ref={box} onKeyDown={e => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); input.current?.focus(); } }}>
    <label htmlFor={id}>{label}</label><div className="jalali-input"><input ref={input} id={id} value={text} placeholder="۱۴۰۵/۰۱/۰۱" dir="ltr" required={required} autoComplete="off" onBlur={() => setTouched(true)} aria-invalid={touched && !!text && !fromJalali(text)} aria-describedby={id + '-hint'} onChange={e => { const t = e.target.value; setText(t); const iso = fromJalali(t); e.target.setCustomValidity(t && !iso ? 'تاریخ شمسی معتبر وارد کنید؛ مانند ۱۴۰۵/۰۱/۰۱' : ''); if (!t || iso) onChange(iso || ''); }} /><button type="button" className="icon-button" aria-label={'تقویم ' + label} aria-expanded={open} onClick={() => setOpen(!open)}><CalendarDays size={18} /></button></div><small id={id + '-hint'} className="muted">شمسی، سال/ماه/روز</small>{touched && text && !fromJalali(text) && <small className="field-error" role="alert">تاریخ شمسی معتبر وارد کنید.</small>}
    {open && <div className="jalali-calendar" role="dialog" aria-label={'انتخاب ' + label}>
      <div className="calendar-heading"><button type="button" className="icon-button" aria-label="ماه قبل" onClick={() => setMonth(addDays(start, -1))}><ChevronRight size={18} /></button><strong>{new Date(month + 'T12:00:00Z').toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', timeZone: 'UTC' })}</strong><button type="button" className="icon-button" aria-label="ماه بعد" onClick={() => setMonth(nextStart)}><ChevronLeft size={18} /></button></div>
      <div className="calendar-days">{['ش','ی','د','س','چ','پ','ج'].map((d, i) => <small key={i}>{d}</small>)}{Array.from({ length: offset }, (_, i) => <span key={'blank'+i} />)}{Array.from({ length: count }, (_, i) => { const iso = addDays(start, i); return <button type="button" key={iso} className={iso === value ? 'selected' : iso === iranToday() ? 'today' : ''} aria-pressed={iso === value} aria-label={jalaliText(iso)} onClick={() => choose(iso)}>{money(i + 1)}</button>; })}</div>
      <div className="calendar-actions"><button type="button" onClick={() => choose(iranToday())}>امروز</button><button type="button" onClick={() => choose('')}>پاک‌کردن</button><button type="button" aria-label="بستن تقویم" onClick={() => { setOpen(false); input.current?.focus(); }}><X size={16} /></button></div>
    </div>}
  </div>;
}
export function JalaliDateTime({ label, value, onChange }: { label: string; value: string | null; onChange: (v: string | null) => void }) {
  const local = value ? iranLocal(new Date(value)) : '', [clock, setClock] = useState(local.slice(11) || '23:59');
  useEffect(() => { if (local) setClock(local.slice(11)); }, [local]);
  return <div className="jalali-datetime"><JalaliDate label={label} value={local.slice(0,10)} onChange={d => { const time=clock||'23:59'; setClock(time); onChange(d ? iranToISO(d, time) : null); }} /><label>ساعت ایران<input type="time" required={!!value} value={clock} onChange={e => { setClock(e.target.value); if (local && e.target.value) onChange(iranToISO(local.slice(0,10), e.target.value)); }} /></label></div>;
}
