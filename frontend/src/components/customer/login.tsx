'use client';
import { PasswordLogin } from '@/components/credentials';
import { useStore } from '@/components/providers';
import { StoreLogo } from '@/components/store-logo';
import { post } from '@/lib/api';
import type { User } from '@/lib/types';
import { digits, money, normalizeMobile } from '@/lib/types';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';

export function Login({
  onSuccess,
  allowRegistration = false,
  verificationPhone,
}: {
  onSuccess?: () => void;
  allowRegistration?: boolean;
  verificationPhone?: string;
}) {
  const [method, setMethod] = useState<'sms' | 'password'>('sms'),
    [intent, setIntent] = useState<'login' | 'register'>('login');
  const [enteredPhone, setPhone] = useState(''),
    [name, setName] = useState(''),
    [code, setCode] = useState(''),
    [showCode, setShowCode] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState<{ phone: string; developmentCode: string; retryAt: number; expiresAt: number } | null>(null);
  const [clock, setClock] = useState(0);
  const phone = normalizeMobile(verificationPhone ?? enteredPhone);
  const currentChallenge = challenge?.phone === phone ? challenge : null;
  const sent = showCode && currentChallenge !== null;
  const expired = sent && currentChallenge.expiresAt <= clock;
  const canReuse = !sent && currentChallenge !== null && currentChallenge.expiresAt > clock;
  const cooldown = Math.max(0, Math.ceil(((currentChallenge?.retryAt ?? 0) - clock) / 1000));
  const timingChallenge = challenge !== null && clock < Math.max(challenge.retryAt, challenge.expiresAt);
  const verifyingPhone = verificationPhone !== undefined;
  const sendLabel = verifyingPhone ? 'دریافت کد تأیید' : intent === 'register' ? 'دریافت کد ساخت حساب' : 'دریافت کد ورود';
  const verifyLabel = verifyingPhone ? 'تأیید شماره موبایل' : intent === 'register' ? 'تأیید کد و ساخت حساب' : 'تأیید و ورود';
  const { refreshUser } = useStore();
  useEffect(() => {
    if (!timingChallenge) return;
    const update = () => setClock(Date.now());
    const id = window.setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', update);
    };
  }, [timingChallenge]);
  const send = async () => {
    if (busy || (currentChallenge && currentChallenge.retryAt > Date.now())) return;
    setBusy(true);
    setError('');
    try {
      const result = await post<{ development_code?: string; retry_after?: number; expires_in?: number }>('/auth/otp', {
        phone,
      });
      const receivedAt = Date.now();
      setChallenge({
        phone,
        developmentCode: result.development_code ?? '',
        retryAt: receivedAt + (result.retry_after ?? 60) * 1000,
        expiresAt: receivedAt + (result.expires_in ?? 120) * 1000,
      });
      setClock(receivedAt);
      setShowCode(true);
      setCode('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const submittedAt = Date.now();
    if (!sent) {
      if (currentChallenge && currentChallenge.expiresAt > submittedAt) {
        setShowCode(true);
        setError('');
        return;
      }
      return send();
    }
    if (currentChallenge.expiresAt <= submittedAt) {
      setClock(submittedAt);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await post<User>(
        intent === 'register' ? '/auth/register' : '/auth/verify',
        intent === 'register' ? { phone, code, name: name.trim() } : { phone, code },
      );
      await refreshUser();
      onSuccess?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="login-card gallery-customer-login">
      <Link href="/" className="customer-login-logo" aria-label="بازگشت به گالری زرین">
        <StoreLogo alt="گالری زرین" placement="login" />
      </Link>
      <h1>
        {verifyingPhone
          ? 'تأیید شماره موبایل حساب'
          : method === 'sms' && sent
          ? intent === 'register'
            ? 'کد ساخت حساب را وارد کن'
            : 'کد ورود را وارد کن'
          : intent === 'register'
            ? 'ساخت حساب در گالری زرین'
            : 'ورود به حساب گالری زرین'}
      </h1>
      {!verifyingPhone && <div
        className="summary-row login-method-tabs"
        aria-label={allowRegistration ? 'ورود یا ساخت حساب' : 'روش ورود'}
      >
        <button
          type="button"
          className="underlined"
          aria-pressed={intent === 'login' && method === 'sms'}
          disabled={busy}
          onClick={() => {
            setIntent('login');
            setMethod('sms');
            setError('');
          }}
        >
          ورود پیامکی
        </button>
        <button
          type="button"
          className="underlined"
          aria-pressed={method === 'password'}
          disabled={busy}
          onClick={() => {
            setIntent('login');
            setMethod('password');
            setError('');
          }}
        >
          ورود با رمز
        </button>
        {allowRegistration && (
          <button
            type="button"
            className="underlined"
            aria-pressed={intent === 'register'}
            disabled={busy}
            onClick={() => {
              setIntent('register');
              setMethod('sms');
              setError('');
            }}
          >
            ساخت حساب
          </button>
        )}
      </div>}
      {method === 'password' ? (
        <>
          <PasswordLogin onSuccess={onSuccess} />
          <p style={{ marginTop: 16 }}>
            برای فعال‌سازی ورود با رمز، ابتدا با پیامک وارد شو و در «اطلاعات حساب» نام کاربری یا
            ایمیل و رمز را ثبت کن.
          </p>
        </>
      ) : (
        <>
          <p>
            {sent
              ? `کد ۶ رقمی به ${phone} ارسال شده است.`
              : verifyingPhone
                ? 'برای ادامه به پرداخت، کد تأیید شماره موبایل حسابت را دریافت کن.'
                : intent === 'register'
                ? 'نام و شماره موبایلت را وارد کن تا حساب بسازیم.'
                : 'برای ورود، شماره موبایلت را وارد کن.'}
          </p>
          <form className="form-stack" onSubmit={submit}>
            {intent === 'register' && (
              <label>
                نام و نام خانوادگی
                <input
                  name="name"
                  disabled={busy}
                  autoComplete="name"
                  minLength={2}
                  maxLength={100}
                  pattern=".*\S.*"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </label>
            )}
            {sent ? (
              <input
                name="one-time-code"
                disabled={busy || expired}
                autoFocus
                className="otp-field"
                aria-label={verifyingPhone ? 'کد تأیید شماره حساب' : intent === 'register' ? 'کد ساخت حساب' : 'کد ورود'}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                minLength={6}
                maxLength={6}
                value={code}
                onChange={(e) => setCode(digits(e.target.value).replace(/[^0-9]/g, ''))}
                required
              />
            ) : (
              <label>
                شماره موبایل
                <input
                  name="tel"
                  disabled={busy}
                  type="tel"
                  inputMode="tel"
                  placeholder="09123456789"
                  dir="ltr"
                  autoComplete="tel"
                  pattern="(09[0-9]{9}|[+]989[0-9]{9})"
                  value={verifyingPhone ? phone : enteredPhone}
                  readOnly={verifyingPhone}
                  onChange={(e) => setPhone(digits(e.target.value).replace(/[\s-]+/g, ''))}
                  required
                />
              </label>
            )}
            {sent && !expired && currentChallenge.developmentCode && (
              <div className="dev-code">
                محیط توسعه — ارسال پیامک واقعی غیرفعال است.<strong>{currentChallenge.developmentCode}</strong>
              </div>
            )}
            {error && (
              <div className="error-inline" role="alert">
                {error}
              </div>
            )}
            {expired && <p className="notice" role="status">مهلت استفاده از این کد تمام شده است.</p>}
            <button className="btn" disabled={busy || expired}>
              {busy ? 'لطفاً صبر کنید…' : sent ? verifyLabel : canReuse ? 'ادامه با کد دریافت‌شده' : sendLabel}
              <ArrowLeft size={16} />
            </button>
            {sent && (
              <div className="summary-row">
                {!verifyingPhone && <button
                  type="button"
                  className="underlined"
                  disabled={busy}
                  onClick={() => {
                    setShowCode(false);
                    setCode('');
                    setError('');
                  }}
                >
                  ویرایش شماره
                </button>}
                <button
                  type="button"
                  className="underlined"
                  disabled={busy || cooldown > 0}
                  onClick={send}
                >
                  {cooldown ? `ارسال مجدد (${money(cooldown)})` : 'ارسال مجدد کد'}
                </button>
              </div>
            )}
          </form>
        </>
      )}
      <p style={{ fontSize: 10, marginTop: 24, marginBottom: 0 }}>
        ورود به حساب به معنای پذیرش{' '}
        <Link className="underlined" href="/policies">
          قوانین فروشگاه
        </Link>{' '}
        است.
      </p>
    </div>
  );
}
