'use client';

import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { digits } from '@/lib/types';
import { Title } from '@/components/admin-widgets';
import { ErrorState, Loading, useLoad } from '@/components/ui';
import { CopyButton } from './tools/copy-button';
import { orderStatusTones } from './status-badge';

const orderVariableLengths = {
  recipient_name: 'حداکثر ۱۰۰ کاراکتر',
  order_number: '۱۴ کاراکتر در سفارش‌های جدید',
  amount: 'حداکثر ۱۶ رقم',
  customer_phone: 'حداکثر ۱۱ کاراکتر',
  item_count: 'حداکثر ۱۲ رقم',
  tracking_code: 'حداکثر ۱۰۰ کاراکتر',
};
const adminOrderDetails = 'گیرنده %recipient_name%، موبایل مشتری %customer_phone%، تعداد کالا %item_count%، مبلغ %amount% تومان.';
const stages = {
  paid: {
    label: 'پرداخت موفق',
    patternText: 'زرین | %recipient_name% عزیز،\nپرداخت %amount% تومان برای سفارش %order_number% تأیید شد.\nممنون که از ما خرید کردی!',
    adminPatternText: `زرین | پرداخت سفارش %order_number% تأیید شد. ${adminOrderDetails}`,
  },
  processing: {
    label: 'آماده‌سازی',
    patternText: 'زرین | %recipient_name% عزیز،\nداریم سفارش %order_number% رو برات آماده می‌کنیم.',
    adminPatternText: `زرین | سفارش %order_number% در حال آماده‌سازی است. ${adminOrderDetails}`,
  },
  shipped: {
    label: 'ارسال مرسوله',
    patternText: 'زرین | %recipient_name% عزیز،\nسفارش %order_number% در راهه!\nکد رهگیری %tracking_code%',
    adminPatternText: `زرین | سفارش %order_number% ارسال شد. ${adminOrderDetails} کد رهگیری %tracking_code%.`,
  },
  delivered: {
    label: 'تحویل',
    patternText: 'زرین | %recipient_name% عزیز،\nسفارش %order_number% تحویل شد.\nامیدواریم از خریدت لذت ببری!',
    adminPatternText: `زرین | سفارش %order_number% تحویل شد. ${adminOrderDetails} کد رهگیری %tracking_code%.`,
  },
};
type Stage = keyof typeof stages;
type PatternName = Stage | 'otp';
const audiences = { customer: 'مشتری', admin: 'مدیر' };
type Audience = keyof typeof audiences;

interface Pattern {
  code: string | null;
}

interface OrderPattern extends Pattern {
  admin_code: string | null;
}

interface Settings {
  admin_phones: string[];
  events: Record<Stage, Record<Audience, boolean>>;
  provider: 'development' | 'farazsms';
  otp_variable: string;
  patterns: { otp: Pattern } & Record<Stage, OrderPattern>;
}

function PatternTemplate({
  label,
  text,
  title = 'متن پیشنهادی پترن',
  variableLengths = orderVariableLengths,
}: { label: string; text: string; title?: string; variableLengths?: Record<string, string> }) {
  const variables = Object.entries(variableLengths).filter(([name]) => text.includes(`%${name}%`));
  return (
    <dl className="order-sms-pattern">
      <dt>{title}</dt>
      <dd className="order-sms-template">
        <span dir="rtl">{text}</span>
        <CopyButton value={text} label={`کپی متن پترن ${label}`} />
      </dd>
      <dt>نوع و طول متغیرها در فراز</dt>
      <dd>
        <dl className="order-sms-variables">
          {variables.map(([name, length]) => (
            <div key={name}>
              <dt><code dir="ltr">{name}</code></dt>
              <dd>رشته، {length}</dd>
            </div>
          ))}
        </dl>
      </dd>
    </dl>
  );
}

function PatternCodeInput({ label, code, onChange }: { label: string; code: string | null; onChange: (code: string) => void }) {
  return (
    <label className="order-sms-code">
      {label}
      <input
        dir="ltr"
        autoComplete="off"
        spellCheck={false}
        value={code ?? ''}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function OrderSmsForm({ initial }: { initial: Settings }) {
  const [settings, setSettings] = useState(initial);
  const [phoneInput, setPhoneInput] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const updateStage = (stage: Stage, audience: Audience, enabled: boolean) => {
    setSettings((current) => ({
      ...current,
      events: { ...current.events, [stage]: { ...current.events[stage], [audience]: enabled } },
    }));
    setSaved(false);
  };

  const updatePattern = <Name extends PatternName>(name: Name, changes: Partial<Settings['patterns'][Name]>) => {
    setSettings((current) => ({
      ...current,
      patterns: { ...current.patterns, [name]: { ...current.patterns[name], ...changes } },
    }));
    setSaved(false);
  };

  const phonesWithDraft = () => {
    if (!phoneInput) return settings.admin_phones;
    const phone = phoneInput.replace(/^\+98/, '0');
    if (!/^09[0-9]{9}$/.test(phone)) {
      setPhoneError('شماره موبایل معتبر نیست.');
      return null;
    }
    return settings.admin_phones.includes(phone) ? settings.admin_phones : [...settings.admin_phones, phone];
  };

  const addPhone = () => {
    const phones = phonesWithDraft();
    if (!phones) return;
    setSettings((current) => ({ ...current, admin_phones: phones }));
    setPhoneInput('');
    setPhoneError('');
    setSaved(false);
  };

  const removePhone = (phone: string) => {
    setSettings((current) => ({ ...current, admin_phones: current.admin_phones.filter((number) => number !== phone) }));
    setSaved(false);
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (busy) return;
    const admin_phones = phonesWithDraft();
    if (!admin_phones) return;
    setBusy(true);
    setSaved(false);
    setError('');
    try {
      const { events, patterns } = settings;
      const updated = await api<Settings>('/admin/order-sms', {
        method: 'PUT',
        body: JSON.stringify({ admin_phones, events, patterns }),
      });
      setSettings(updated);
      setPhoneInput('');
      setSaved(true);
      form.dispatchEvent(new Event('admin:saved', { bubbles: true }));
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="form-stack" onSubmit={save}>
      <section className="order-sms-section" aria-labelledby="order-sms-shared">
        <h2 id="order-sms-shared">تنظیمات مشترک</h2>
        {settings.provider === 'development' && <p className="notice">سرویس پیامک در حالت آزمایشی است.</p>}
        <fieldset className="order-sms-stage" disabled={busy}>
          <legend>ورود پیامکی</legend>
          <PatternTemplate
            label="ورود پیامکی"
            text={`زرین | کد ورود شما %${settings.otp_variable}% است.`}
            variableLengths={{ [settings.otp_variable]: '۶ کاراکتر (کد ۶ رقمی)' }}
          />
          <PatternCodeInput label="کد پترن فراز" code={settings.patterns.otp.code} onChange={(code) => updatePattern('otp', { code })} />
        </fieldset>
      </section>
      {(Object.keys(audiences) as Audience[]).map((audience) => {
        const name = audiences[audience];
        const isAdmin = audience === 'admin';
        const headingId = `order-sms-${audience}`;
        return (
          <section className="order-sms-section" key={audience} aria-labelledby={headingId}>
            <h2 id={headingId}>پیامک‌های {name}</h2>
            {isAdmin ? (
              <>
                <div className="order-sms-phones">
                  <div className="order-sms-phone-entry">
                    <label>
                      شماره موبایل اعلان‌های مدیر
                      <input
                        type="tel"
                        dir="ltr"
                        inputMode="tel"
                        autoComplete="off"
                        placeholder="09123456789"
                        value={phoneInput}
                        disabled={busy}
                        aria-invalid={Boolean(phoneError)}
                        aria-describedby={phoneError ? 'order-sms-phone-error' : undefined}
                        onChange={(event) => {
                          setPhoneInput(digits(event.target.value).replace(/[\s-]/g, ''));
                          setPhoneError('');
                          setSaved(false);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && phoneInput) {
                            event.preventDefault();
                            addPhone();
                          }
                        }}
                      />
                    </label>
                    <button className="btn small outline" type="button" disabled={busy || !phoneInput} onClick={addPhone}>
                      افزودن شماره
                    </button>
                  </div>
                  {phoneError && <p className="error-inline" id="order-sms-phone-error" role="alert">{phoneError}</p>}
                  {settings.admin_phones.length > 0 && (
                    <ul className="order-sms-phone-list" aria-label="شماره‌های دریافت‌کننده اعلان مدیر">
                      {settings.admin_phones.map((phone) => (
                        <li key={phone}>
                          <bdi dir="ltr">{phone}</bdi>
                          <button
                            className="btn small outline"
                            type="button"
                            aria-label={`حذف شماره ${phone}`}
                            data-draft-change
                            disabled={busy}
                            onClick={() => removePhone(phone)}
                          >
                            حذف
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <small>اعلان‌های مدیر فقط به شماره‌های ذخیره‌شده در این بخش ارسال می‌شوند.</small>
                </div>
                <small>اگر کد پترن مدیر خالی باشد، پترن مشتری برای همان مرحله استفاده می‌شود.</small>
              </>
            ) : <small>نام گیرنده همیشه از آدرس ارسال سفارش به پترن مشتری فرستاده می‌شود.</small>}
            <div className="order-sms-stages">
              {(Object.keys(stages) as Stage[]).map((stage) => {
                const { label, patternText, adminPatternText } = stages[stage];
                const pattern = settings.patterns[stage];
                return (
                  <fieldset className="order-sms-stage" key={stage} disabled={busy} data-status-tone={orderStatusTones[stage]}>
                    <legend>{label}</legend>
                    <PatternTemplate label={`${label} ${name}`} text={isAdmin ? adminPatternText : patternText} title={`متن پیشنهادی ${name}`} />
                    <PatternCodeInput
                      label={`کد پترن ${name}`}
                      code={isAdmin ? pattern.admin_code : pattern.code}
                      onChange={(code) => updatePattern(stage, isAdmin ? { admin_code: code } : { code })}
                    />
                    <label className="inline-check order-sms-send">
                      <input
                        type="checkbox"
                        aria-label={`${label} برای ${name}`}
                        checked={settings.events[stage][audience]}
                        onChange={(event) => updateStage(stage, audience, event.target.checked)}
                      />
                      ارسال به {name}
                    </label>
                  </fieldset>
                );
              })}
            </div>
          </section>
        );
      })}
      {error && <div className="error-inline" role="alert">{error}</div>}
      {saved && <p className="notice" role="status">تنظیمات پیامک ذخیره شد.</p>}
      <div><button className="btn small" disabled={busy}>{busy ? 'در حال ذخیره…' : 'ذخیره تنظیمات پیامک'}</button></div>
    </form>
  );
}

export function OrderSmsPanel() {
  const { data, error, loading, refresh } = useLoad<Settings>('/admin/order-sms');
  return (
    <>
      <Title title="تنظیمات پیامک" />
      <section className="admin-card" aria-label="تنظیمات پیامک">
        {loading ? <Loading /> : error || !data ? <ErrorState message={error} retry={refresh} /> : <OrderSmsForm initial={data} />}
      </section>
    </>
  );
}
