'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, post } from '@/lib/api';
import { digits, money } from '@/lib/types';
import { useStore } from './providers';

export function PasswordLogin({ admin = false, onSuccess }: { admin?: boolean; onSuccess?: () => void }) {
  const { refreshUser } = useStore();
  const [identifier, setIdentifier] = useState(''), [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError('');
    try {
      await post(admin ? '/auth/admin' : '/auth/login', { identifier: identifier.trim(), password });
      setPassword(''); await refreshUser(); onSuccess?.();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  };
  return <form className="form-stack" onSubmit={submit}>
    <fieldset className="admin-form-fields" disabled={busy}>
      <label>{admin ? 'نام کاربری، ایمیل یا شماره موبایل مدیر' : 'نام کاربری یا ایمیل'}<input name="username" value={identifier} onChange={event => setIdentifier(event.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} dir="ltr" maxLength={254} required /></label>
      <label>رمز عبور<input name="password" type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" dir="ltr" maxLength={256} required /></label>
      {error && <div className="error-inline" role="alert">{error}</div>}
      <button className="btn" disabled={busy}>{busy ? 'در حال بررسی…' : admin ? 'ورود به پنل' : 'ورود با رمز عبور'}</button>
    </fieldset>
  </form>;
}

export function CredentialsSettings() {
  const { user, refreshUser, toast } = useStore();
  const [username, setUsername] = useState(user?.username || ''), [email, setEmail] = useState(user?.email || '');
  const [currentPassword, setCurrentPassword] = useState(''), [newPassword, setNewPassword] = useState(''), [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => { setUsername(user?.username || ''); setEmail(user?.email || ''); }, [user?.username, user?.email]);
  if (!user) return null;
  const submit = async (event: FormEvent) => {
    event.preventDefault(); const submittedForm = event.currentTarget; if (busy) return;
    if (!username.trim() && !email.trim()) { setError('حداقل نام کاربری یا ایمیل را وارد کن.'); return; }
    if (newPassword !== confirm) { setError('تکرار رمز عبور یکسان نیست.'); return; }
    setBusy(true); setError('');
    try {
      await api('/me/credentials', { method: 'PUT', body: JSON.stringify({ username, email, current_password: currentPassword, new_password: newPassword }) });
      if (!active.current) return;
      setCurrentPassword(''); setNewPassword(''); setConfirm('');
      await refreshUser(); if (active.current) { submittedForm.dispatchEvent(new Event('admin:saved',{bubbles:true})); toast('اطلاعات ورود ذخیره شد'); }
    } catch (error) { if (active.current) setError((error as Error).message); }
    finally { if (active.current) setBusy(false); }
  };
  return <section className="panel" style={{ marginTop: 24 }}><h2>ورود با رمز عبور</h2><p>با نام کاربری یا ایمیل و رمز وارد حسابت شو.{user.role === 'customer' && ' ورود پیامکی هم در دسترس است.'}</p>
    <form className="form-stack" onSubmit={submit}>
      <fieldset className="admin-form-fields" disabled={busy}>
        <label>نام کاربری<input name="username" value={username} onChange={event => setUsername(event.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} dir="ltr" minLength={3} maxLength={32} pattern="[a-zA-Z][a-zA-Z0-9_.\-]{2,31}" /></label>
        <small className="muted">۳ تا ۳۲ کاراکتر؛ با حرف انگلیسی شروع شود. حداقل نام کاربری یا ایمیل را ثبت کن.</small>
        <label>ایمیل برای ورود<input name="email" type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" autoCapitalize="none" spellCheck={false} dir="ltr" maxLength={254} /></label>
        {user.has_password && <label>رمز عبور فعلی<input name="current_password" type="password" value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} autoComplete="current-password" dir="ltr" maxLength={256} required /></label>}
        <label>{user.has_password ? 'رمز عبور جدید (اختیاری)' : 'رمز عبور جدید'}<input name="new_password" type="password" value={newPassword} onChange={event => setNewPassword(event.target.value)} autoComplete="new-password" dir="ltr" minLength={12} maxLength={256} required={!user.has_password} /></label>
        <label>تکرار رمز عبور جدید<input name="confirm_password" type="password" value={confirm} onChange={event => setConfirm(event.target.value)} autoComplete="new-password" dir="ltr" minLength={12} maxLength={256} required={!!newPassword} /></label>
        <small className="muted">رمز حداقل ۱۲ کاراکتر است. با ذخیره، نشست‌های دیگر این حساب بسته می‌شوند.</small>
        {error && <div className="error-inline" role="alert">{error}</div>}
        <button className="btn" disabled={busy}>{busy ? 'در حال ذخیره…' : 'ذخیره اطلاعات ورود'}</button>
      </fieldset>
    </form>
    {user.role === 'customer' && user.has_password && <CustomerPasswordReset phone={user.phone} />}
  </section>;
}

function CustomerPasswordReset({ phone }: { phone: string }) {
  const { refreshUser, toast } = useStore();
  const [open, setOpen] = useState(false), [sent, setSent] = useState(false);
  const [code, setCode] = useState(''), [password, setPassword] = useState(''), [confirm, setConfirm] = useState('');
  const [developmentCode, setDevelopmentCode] = useState(''), [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');

  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setInterval(() => setCooldown(value => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown > 0]);

  const sendCode = async () => {
    if (busy || cooldown > 0) return;
    setBusy(true); setError(''); setCode(''); setDevelopmentCode('');
    try {
      const result = await post<{ development_code?: string; retry_after?: number }>('/auth/otp', { phone });
      setSent(true); setDevelopmentCode(result.development_code || ''); setCooldown(result.retry_after || 60);
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  };

  const begin = async () => { setOpen(true); if (!sent) await sendCode(); };
  const close = () => {
    setOpen(false);
    setCode('');
    setPassword('');
    setConfirm('');
    setError('');
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (password !== confirm) { setError('تکرار رمز عبور یکسان نیست.'); return; }
    setBusy(true); setError('');
    try {
      await api('/me/password/reset', { method: 'PUT', body: JSON.stringify({ code, new_password: password }) });
      close(); setSent(false); setDevelopmentCode('');
      await refreshUser(); toast('رمز عبور جدید ذخیره شد؛ نشست‌های دیگر حساب بسته شدند.');
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  };

  return <div className="password-reset-panel">
    {!open ? <button className="text-link" type="button" onClick={begin}>رمز فعلی را فراموش کرده‌اید؟ تغییر با کد پیامکی</button> : <form className="form-stack" onSubmit={submit}>
      <h3>تغییر رمز با تأیید پیامکی</h3>
      <p>کد تأیید را به شمارهٔ <bdi dir="ltr">{phone}</bdi> می‌فرستیم.</p>
      <small className="muted">کد دو دقیقه اعتبار دارد و با ارسال کد تازه، کد قبلی باطل می‌شود.</small>
      {sent && <label>کد پیامکی<input aria-label="کد پیامکی برای تغییر رمز" value={code} onChange={event => setCode(digits(event.target.value).replace(/[^0-9]/g, ''))} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} required disabled={busy} /></label>}
      {developmentCode && <div className="dev-code">محیط توسعه — ارسال پیامک واقعی غیرفعال است.<strong>{developmentCode}</strong></div>}
      <label>رمز عبور جدید<input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" minLength={12} maxLength={256} required disabled={busy} /></label>
      <label>تکرار رمز عبور جدید<input type="password" value={confirm} onChange={event => setConfirm(event.target.value)} autoComplete="new-password" minLength={12} maxLength={256} required disabled={busy} /></label>
      {error && <div className="error-inline" role="alert">{error}</div>}
      <div className="form-actions">
        <button className="btn" disabled={busy || !sent}>{busy ? 'در حال ذخیره…' : 'تأیید کد و تغییر رمز'}</button>
        <button className="btn outline" type="button" disabled={busy || cooldown > 0} onClick={sendCode}>{cooldown ? `ارسال دوباره (${money(cooldown)})` : 'ارسال دوباره کد'}</button>
        <button className="btn outline" type="button" disabled={busy} onClick={close}>بستن</button>
      </div>
    </form>}
  </div>;
}
