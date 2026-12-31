'use client';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { addDays, fromJalali, iranLocal, iranToday, iranToISO, isISODate, jalaliParts, jalaliText, MAX_JALALI_YEAR, MIN_JALALI_YEAR } from '@/lib/jalali';
import { money } from '@/lib/types';

function calendarMonth(value: string) {
  if (isISODate(value)) {
    const [year] = jalaliParts(value);
    if (year >= MIN_JALALI_YEAR && year <= MAX_JALALI_YEAR) return value;
  }
  return iranToday();
}

export function JalaliDate({ label, value, onChange, required = false }: { label: string; value: string; onChange: (v: string) => void; required?: boolean }) {
  const id = useId(), [text, setText] = useState(jalaliText(value)), [open, setOpen] = useState(false), [month, setMonth] = useState(() => calendarMonth(value)), [touched, setTouched] = useState(false);
  const input = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Keep the user's text when the parent reflects a date they are still typing.
    setText(draft => fromJalali(draft) === value ? draft : jalaliText(value));
    input.current?.setCustomValidity('');
    if (isISODate(value)) setMonth(calendarMonth(value));
  }, [value]);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', close); return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  const [year, monthNumber, day] = jalaliParts(month), start = addDays(month, 1 - day);
  const nextMonth = addDays(start, 32), [, , nextDay] = jalaliParts(nextMonth);
  const nextStart = addDays(nextMonth, 1 - nextDay);
  const count = Math.round((Date.parse(nextStart) - Date.parse(start)) / 86400000), offset = (new Date(start + 'T12:00:00Z').getUTCDay() + 1) % 7;
  const parsed = fromJalali(text);
  const invalid = !!text && !parsed;
  const today = iranToday();
  const choose = (iso: string) => {
    setText(jalaliText(iso));
    input.current?.setCustomValidity('');
    onChange(iso);
    setOpen(false);
    input.current?.focus();
  };
  return <div className="jalali-field" ref={box} onKeyDown={e => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); input.current?.focus(); } }}>
    <label htmlFor={id}>{label}</label>
    <div className="jalali-input">
      <input ref={input} id={id} value={text} placeholder="۱۴۰۵/۰۱/۰۱" dir="ltr" required={required}
        autoComplete="off" aria-invalid={touched && invalid} aria-describedby={id + '-hint'}
        onBlur={() => {
          setTouched(true);
          if (parsed) setText(jalaliText(parsed));
        }}
        onChange={e => {
          const draft = e.target.value;
          const iso = fromJalali(draft);
          setText(draft);
          e.target.setCustomValidity(draft && !iso ? 'تاریخ شمسی معتبر وارد کنید؛ مانند ۱۴۰۵/۰۱/۰۱' : '');
          if (!draft || iso) onChange(iso || '');
        }} />
      <button type="button" className="icon-button" aria-label={'تقویم ' + label} aria-expanded={open} onClick={() => setOpen(!open)}><CalendarDays size={18} /></button>
    </div>
    <small id={id + '-hint'} className="muted">شمسی، سال/ماه/روز</small>
    {touched && invalid && <small className="field-error" role="alert">تاریخ شمسی معتبر وارد کنید.</small>}
    {open && <div className="jalali-calendar" role="dialog" aria-label={'انتخاب ' + label}>
      <div className="calendar-heading">
        <button type="button" className="icon-button" aria-label="ماه قبل" disabled={year === MIN_JALALI_YEAR && monthNumber === 1} onClick={() => setMonth(addDays(start, -1))}><ChevronRight size={18} /></button>
        <strong>{new Date(month + 'T12:00:00Z').toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', timeZone: 'UTC' })}</strong>
        <button type="button" className="icon-button" aria-label="ماه بعد" disabled={year === MAX_JALALI_YEAR && monthNumber === 12} onClick={() => setMonth(nextStart)}><ChevronLeft size={18} /></button>
      </div>
      <div className="calendar-days">{['ش','ی','د','س','چ','پ','ج'].map((d, i) => <small key={i}>{d}</small>)}{Array.from({ length: offset }, (_, i) => <span key={'blank'+i} />)}{Array.from({ length: count }, (_, i) => { const iso = addDays(start, i); return <button type="button" key={iso} className={iso === value ? 'selected' : iso === today ? 'today' : ''} aria-pressed={iso === value} aria-label={jalaliText(iso)} data-draft-change={iso !== value || undefined} onClick={() => choose(iso)}>{money(i + 1)}</button>; })}</div>
      <div className="calendar-actions"><button type="button" data-draft-change={today !== value || undefined} onClick={() => choose(today)}>امروز</button><button type="button" data-draft-change={value ? true : undefined} onClick={() => choose('')}>پاک‌کردن</button><button type="button" aria-label="بستن تقویم" onClick={() => { setOpen(false); input.current?.focus(); }}><X size={16} /></button></div>
    </div>}
  </div>;
}
export function JalaliDateTime({ label, value, onChange }: { label: string; value: string | null; onChange: (v: string | null) => void }) {
  const date = value ? new Date(value) : null;
  const local = date && Number.isFinite(date.getTime()) ? iranLocal(date) : '';
  const [day, setDay] = useState(local.slice(0, 10));
  const [clock, setClock] = useState(local.slice(11) || '23:59');
  const [timeError, setTimeError] = useState('');
  const timeInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setDay(local.slice(0, 10));
    if (local) setClock(local.slice(11));
    setTimeError('');
  }, [local]);
  useLayoutEffect(() => { timeInput.current?.setCustomValidity(timeError); }, [timeError]);

  function update(day: string, time: string) {
    setDay(day);
    setClock(time);
    const iso = day && time ? iranToISO(day, time) : null;
    setTimeError(day && time && !iso ? 'این ساعت در تاریخ انتخاب‌شده در ایران وجود ندارد.' : '');
    if (!day || iso) onChange(iso);
  }

  return <div className="jalali-datetime">
    <JalaliDate label={label} value={day} onChange={value => update(value, clock || '23:59')} />
    <label>ساعت ایران<input ref={timeInput} type="time" required={!!day} value={clock} aria-invalid={!!timeError} onChange={e => {
      if (day) update(day, e.target.value);
      else setClock(e.target.value);
    }} /></label>
    {timeError && <small className="field-error" role="alert">{timeError}</small>}
  </div>;
}
