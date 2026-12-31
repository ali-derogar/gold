'use client';
import { LineContents } from '@/components/pack-contents';
import { useStore } from '@/components/providers';
import { Empty, ErrorState, Loading, Price, useLoad } from '@/components/ui';
import { api, ApiError, post } from '@/lib/api';
import { cartItems, cartLineKey, currentCartLines } from '@/lib/cart';
import { createClientId } from '@/lib/client-id';
import type { Address, Order, Quote, Store } from '@/lib/types';
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  MapPin,
  Pencil,
  ShieldCheck,
  ShoppingBag,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { AddressFields, emptyAddress } from './address-fields';
import { CheckoutNameField, isCheckoutNameComplete, saveCheckoutName } from './checkout-profile';
import { Totals } from './checkout-summary';
import { Login } from './login';

const CHECKOUT_STORAGE_KEY = 'zarrin-checkout';
type CheckoutAttempt = { userId: string; key: string };

function readCheckoutAttempt(): CheckoutAttempt | null {
  try {
    const stored = JSON.parse(sessionStorage.getItem(CHECKOUT_STORAGE_KEY) || 'null');
    const key: unknown = stored?.key;
    if (typeof key !== 'string' || !/^[\w-]{16,80}$/.test(key)) return null;
    const userId: unknown = stored.userId ?? (typeof stored.signature === 'string' ? JSON.parse(stored.signature)?.user : undefined);
    if (typeof userId !== 'string') return null;
    return { key, userId };
  } catch {
    return null;
  }
}

function clearCheckoutAttempt(key: string) {
  try {
    if (readCheckoutAttempt()?.key === key) sessionStorage.removeItem(CHECKOUT_STORAGE_KEY);
  } catch { /* Checkout also works with browser storage blocked. */ }
}

function reservationReleased(order: Order) {
  return order.status === 'cancelled' || order.status === 'expired';
}

export function Checkout({ coupon }: { coupon: string }) {
  const { user, authReady, cart, cartReady, removePurchased, toast, refreshUser } = useStore();
  const router = useRouter(),
    store = useLoad<Store>('/store');
  const [addressDraft, setAddressDraft] = useState<Address>(emptyAddress),
    [addressId, setAddressId] = useState('');
  const [accountName, setAccountName] = useState('');
  const [note, setNote] = useState(''),
    [saveAddress, setSaveAddress] = useState(true),
    [quoteState, setQuoteState] = useState<{ signature: string; value: Quote } | null>(null),
    [quoteIssue, setQuoteIssue] = useState<{ signature: string; message: string } | null>(null);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [agreed, setAgreed] = useState(false);
  const [quoteRevision, setQuoteRevision] = useState(0);
  const [recoveryCheck, setRecoveryCheck] = useState<{ userId: string; key: string | null } | null>(null);
  const pendingAttempt = useRef<CheckoutAttempt | null>(null);
  const active = useRef(true),
    submitting = useRef(false),
    checkoutExitAllowed = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    if (!busy) return;
    const message = 'در حال ثبت سفارش هستیم؛ تا پایان فرایند از صفحه خارج نشو.';
    const guardClick = (event: MouseEvent) => {
      if (checkoutExitAllowed.current || event.defaultPrevented) return;
      const link = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[href]');
      if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
      const destination = new URL(link.href, window.location.href),
        current = new URL(window.location.href);
      if (
        destination.origin !== current.origin ||
        (destination.pathname === current.pathname && destination.search === current.search)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      toast(message, true);
    };
    const guardNavigation = (event: Event) => {
      if (checkoutExitAllowed.current || !event.cancelable) return;
      const destination = (event as Event & { destination?: { url: string } }).destination;
      if (!destination) return;
      const next = new URL(destination.url),
        current = new URL(window.location.href);
      if (
        next.origin === current.origin &&
        (next.pathname !== current.pathname || next.search !== current.search)
      ) {
        event.preventDefault();
        toast(message, true);
      }
    };
    const guardUnload = (event: BeforeUnloadEvent) => {
      if (checkoutExitAllowed.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const navigation = (window as unknown as { navigation?: EventTarget }).navigation;
    document.addEventListener('click', guardClick, true);
    navigation?.addEventListener('navigate', guardNavigation);
    window.addEventListener('beforeunload', guardUnload);
    return () => {
      document.removeEventListener('click', guardClick, true);
      navigation?.removeEventListener('navigate', guardNavigation);
      window.removeEventListener('beforeunload', guardUnload);
    };
  }, [busy, toast]);
  const items = cartItems(cart);
  const request = JSON.stringify(items);
  const userId = user?.id;
  const recoveryKey = recoveryCheck?.userId === userId ? recoveryCheck?.key : null;
  const recovery = useLoad<Order | null>(recoveryKey ? `/orders/checkout/${encodeURIComponent(recoveryKey)}` : null);
  const recoveredOrder = recovery.data && !reservationReleased(recovery.data) ? recovery.data : null;
  const checkingCheckout = !!userId && (recoveryCheck?.userId !== userId || recovery.loading);
  const quotingAllowed = !checkingCheckout && !recovery.error && !recoveredOrder;
  const quoteSignature = JSON.stringify([user?.id, request, coupon]);
  const quote = quoteState?.signature === quoteSignature ? quoteState.value : null;
  const quoteError = quoteIssue?.signature === quoteSignature ? quoteIssue.message : '';
  const savedAddresses = user?.addresses ?? [];
  const selectedAddress = savedAddresses.find((saved) => saved.id === addressId);
  const address = selectedAddress ?? addressDraft;
  const addressRemoved = Boolean(addressId && !selectedAddress);
  const canSaveAddress = !selectedAddress && savedAddresses.length < 10;
  const shouldSaveAddress = canSaveAddress && saveAddress;
  useEffect(() => {
    setError('');
  }, [userId, request, coupon, address, note, shouldSaveAddress]);
  useEffect(() => {
    if (!userId) return;
    const attempt = readCheckoutAttempt();
    setRecoveryCheck({ userId, key: attempt?.userId === userId ? attempt.key : null });
  }, [userId]);
  useEffect(() => {
    if (!cartReady || !recovery.data || !recoveryKey || readCheckoutAttempt()?.key !== recoveryKey) return;
    if (recoveredOrder) removePurchased(currentCartLines(recoveredOrder.items));
    else if (userId) setRecoveryCheck({ userId, key: null });
    if (pendingAttempt.current?.key === recoveryKey) pendingAttempt.current = null;
    clearCheckoutAttempt(recoveryKey);
  }, [cartReady, recovery.data, recoveredOrder, recoveryKey, removePurchased, userId]);
  useEffect(() => {
    if (!user) return;
    const saved =
      user.addresses?.find((a) => a.id === user.default_address_id) || user.addresses?.[0];
    setAddressId(saved?.id || '');
    setAddressDraft({ ...emptyAddress, name: user.name, phone: user.phone });
  }, [user?.id]);
  useEffect(() => {
    setQuoteState(null);
    setQuoteIssue(null);
    setAgreed(false);
    if (!quotingAllowed || !cart.length || !user?.phone_verified) return;
    let active = true;
    const controller = new AbortController();
    api<Quote>('/cart/quote', {
      method: 'POST',
      body: JSON.stringify({ items: JSON.parse(request), coupon }),
      signal: controller.signal,
    })
      .then((value) => {
        if (active) setQuoteState({ signature: quoteSignature, value });
      })
      .catch((e) => {
        if (active) setQuoteIssue({ signature: quoteSignature, message: e.message });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [cart.length, request, coupon, user?.phone_verified, quoteSignature, quoteRevision, quotingAllowed]);
  if (!authReady || !cartReady) return <Loading />;
  if (checkingCheckout) return <Loading label="در حال بررسی سفارش قبلی…" />;
  if (recovery.error) return <ErrorState message={recovery.error} retry={recovery.refresh} />;
  if (recoveredOrder) return <Empty title="سفارش قبلی ثبت شده است" text="مبلغ و وضعیت را در جزئیات سفارش بررسی کنید." action="مشاهدهٔ سفارش" href={`/account/orders/${recoveredOrder.id}`} icon={<CheckCircle2 size={42} />} />;
  if (!cart.length && !busy) return <Empty title="سبد خرید خالی است" />;
  if (!user)
    return (
      <main className="container page-content checkout-page">
        <header className="checkout-masthead">
          <span className="eyebrow">CHECKOUT / 01</span>
          <h1>تکمیل خرید</h1>
          <p>برای ادامه، وارد حساب کاربری شوید.</p>
          <div className="checkout-steps">
            <span className="active">۱. ورود به حساب</span>
            <i />
            <span>۲. اطلاعات ارسال</span>
            <i />
            <span>۳. پرداخت</span>
          </div>
        </header>
        <Login />
      </main>
    );
  if (user.role !== 'customer')
    return <Empty title="برای خرید وارد حساب مشتری شو" action="حساب کاربری" href="/account" />;
  if (!user.phone_verified)
    return <main className="container page-content checkout-page"><Login verificationPhone={user.phone} /></main>;
  const needsAccountName = !isCheckoutNameComplete(user.name);
  const nameReady = !needsAccountName || isCheckoutNameComplete(accountName);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting.current || !quote || !agreed || !store.data || !nameReady || addressRemoved) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    let attempt: CheckoutAttempt | null = null;
    let retrying = false;
    try {
      if (needsAccountName) {
        await saveCheckoutName(accountName);
        if (!active.current) return;
        void refreshUser();
      }
      const previous = pendingAttempt.current ?? readCheckoutAttempt();
      const existingAttempt = previous?.userId === user.id ? previous : null;
      retrying = existingAttempt !== null;
      attempt = existingAttempt ?? { userId: user.id, key: createClientId() };
      pendingAttempt.current = attempt;
      try {
        sessionStorage.setItem(CHECKOUT_STORAGE_KEY, JSON.stringify(attempt));
      } catch { /* Continue checkout when browser storage is blocked. */ }
      const order = await post<Order>('/orders', {
        items: JSON.parse(request),
        coupon,
        address,
        note,
        save_address: shouldSaveAddress,
        idempotency_key: attempt.key,
        expected_total: quote.total,
      });
      if (!active.current) return;
      if (!reservationReleased(order)) removePurchased(currentCartLines(order.items));
      clearCheckoutAttempt(attempt.key);
      pendingAttempt.current = null;
      refreshUser();
      // A retry can return the original order even if the buyer edited the form.
      if (retrying || order.total !== quote.total || order.status !== 'pending') {
        checkoutExitAllowed.current = true;
        toast('سفارش ثبت شده است. وضعیت و مبلغ آن را در جزئیات سفارش بررسی کنید.');
        router.push(`/account/orders/${order.id}`);
        return;
      }
      try {
        const payment = await post<{ url: string }>(`/orders/${order.id}/pay`);
        if (active.current) {
          checkoutExitAllowed.current = true;
          window.location.assign(payment.url);
        }
      } catch (e) {
        if (active.current) {
          toast((e as Error).message, true);
          checkoutExitAllowed.current = true;
          router.push(`/account/orders/${order.id}`);
        }
      }
    } catch (e) {
      if (attempt && !retrying && e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408) {
        clearCheckoutAttempt(attempt.key);
        pendingAttempt.current = null;
      }
      if (active.current) {
        submitting.current = false;
        setError((e as Error).message);
        if (e instanceof ApiError && e.status === 409) {
          setQuoteState(null);
          setQuoteRevision((value) => value + 1);
        }
        setBusy(false);
      }
    }
  };
  return (
    <main className="container page-content checkout-page">
      <header className="checkout-masthead">
        <div>
          <span className="eyebrow">CHECKOUT / 02</span>
          <h1>چند قدم تا انتخابت</h1>
          <p>آدرس و روش پرداخت را بررسی کن تا سفارش ثبت شود.</p>
        </div>
        <div className="checkout-steps">
          <Link href="/cart">۱. سبد خرید</Link>
          <i />
          <span className="active">۲. اطلاعات ارسال</span>
          <i />
          <a className="underlined" href="#checkout-agreement">۳. پرداخت</a>
        </div>
      </header>
      <form onSubmit={submit} className="two-column checkout-workspace">
        <div className="checkout-form-column">
          <div className="panel checkout-section form-stack">
            <h2><ShieldCheck size={19} />اطلاعات حساب</h2>
            {needsAccountName && <CheckoutNameField name={accountName} onChange={setAccountName} disabled={busy} />}
            <p>شماره حساب برای پیامک سفارش <bdi>{user.phone}</bdi></p>
          </div>
          <div className="panel">
            <h2>
              <MapPin size={19} />
              سفارش را کجا بفرستیم؟
            </h2>
            {savedAddresses.length > 0 && (
              <label style={{ marginBottom: 20 }}>
                انتخاب آدرس ذخیره‌شده
                <select
                  disabled={busy}
                  value={selectedAddress?.id ?? ''}
                  onChange={(e) => {
                    setAddressId(e.target.value);
                    setAddressDraft({ ...emptyAddress, name: user.name, phone: user.phone });
                  }}
                >
                  <option value="">آدرس جدید</option>
                  {savedAddresses.map((a) => (
                    <option value={a.id} key={a.id}>
                      {user.default_address_id === a.id ? 'پیش‌فرض — ' : ''}
                      {a.name} — {a.city} — {a.address.slice(0, 40)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {addressRemoved && (
              <p className="error-inline" role="alert">
                آدرس انتخاب‌شده حذف شده است. آدرس دیگری انتخاب کن یا آدرس جدید وارد کن.
              </p>
            )}
            <AddressFields
              value={address}
              disabled={busy}
              onChange={(value) => {
                setAddressDraft(value);
                setAddressId('');
              }}
            />
            {canSaveAddress && (
              <label className="inline-check checkout-save-address">
                <input
                  type="checkbox"
                  checked={saveAddress}
                  disabled={busy}
                  onChange={(e) => setSaveAddress(e.target.checked)}
                />
                این آدرس برای خریدهای بعدی ذخیره شود.
              </label>
            )}
          </div>
          <div className="panel checkout-section">
            <h2>
              <ShoppingBag size={19} />
              مرور سفارش
            </h2>
            <div className="checkout-items">
              {(quote?.items || cart).map((l) => (
                <div key={cartLineKey(l)}>
                  <img
                    src={quote ? l.image || '/placeholder.svg' : '/placeholder.svg'}
                    alt={l.name}
                  />
                  <div>
                    <strong>{l.name}</strong>
                    <LineContents line={l} />
                  </div>
                  {quote ? (
                    <Price value={l.price * l.quantity} />
                  ) : (
                    <small className="muted">قیمت پس از بررسی</small>
                  )}
                </div>
              ))}
            </div>
            <Link href="/cart" className="text-link">
              ویرایش سبد خرید <Pencil size={14} />
            </Link>
          </div>
          <div className="panel checkout-section">
            <h2>
              <CreditCard size={19} />
              روش پرداخت
            </h2>
            {store.loading ? (
              <Loading label="دریافت روش پرداخت…" />
            ) : store.error || !store.data ? (
              <ErrorState message={store.error} retry={store.refresh} />
            ) : (
              <div className="payment-method">
                <span className="payment-method-icon">
                  <ShieldCheck size={25} />
                </span>
                <div>
                  <strong>
                    {store.data.payment_provider === 'development'
                      ? 'پرداخت آزمایشی'
                      : 'پرداخت آنلاین با زرین‌پال'}
                  </strong>
                  <p>
                    {store.data.payment_provider === 'development'
                      ? 'در محیط آزمایشی مبلغی از حساب کسر نمی‌شود.'
                      : store.data.payment_sandbox
                        ? 'درگاه در حالت تست قرار دارد؛ پرداخت واقعی انجام نمی‌شود.'
                        : 'پس از ثبت سفارش به درگاه امن منتقل می‌شوی.'}
                  </p>
                </div>
                <CheckCircle2 size={19} />
              </div>
            )}
            <p className="checkout-payment-note">
              اطلاعات کارت فقط در درگاه بانکی وارد می‌شود. اگر اتصال قطع شد، از بخش سفارش‌های حساب
              کاربری ادامه بده.
            </p>
          </div>
          <div className="panel checkout-section">
            <label>
              توضیحات سفارش (اختیاری)
              <textarea
                value={note}
                disabled={busy}
                maxLength={1000}
                placeholder="نکته‌ای برای آماده‌سازی یا ارسال داری؟"
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          </div>
        </div>
        <div className="checkout-summary-column">
          {error && <div className="error-inline" role="alert">{error}</div>}
          <Totals quote={quote}>
            {!quote && (
              <div className="notice" role={quoteError ? 'alert' : 'status'}>
                {quoteError || 'در حال محاسبه سفارش…'}
                {quoteError && (
                  <>
                    {' '}
                    <button
                      type="button"
                      className="text-link"
                      onClick={() => {
                        if (recoveryKey) recovery.refresh();
                        setQuoteRevision((value) => value + 1);
                      }}
                    >
                      تلاش دوباره
                    </button>
                  </>
                )}
              </div>
            )}
            <label className="inline-check checkout-agreement">
              <input
                id="checkout-agreement"
                type="checkbox"
                checked={agreed}
                disabled={busy || !quote}
                onChange={(e) => setAgreed(e.target.checked)}
                required
              />
              <span>
                <Link className="underlined" href="/policies" target="_blank" rel="noreferrer">
                  قوانین خرید
                </Link>{' '}
                و شرایط ارسال را خوانده‌ام و می‌پذیرم.
              </span>
            </label>
            {quote && (
              <>
                <button
                  className="btn"
                  type="submit"
                  disabled={busy || !agreed || !store.data || !nameReady || addressRemoved}
                >
                  {busy
                    ? 'در حال ثبت سفارش…'
                    : store.data?.payment_provider === 'development'
                      ? 'ثبت سفارش و پرداخت آزمایشی'
                      : 'ثبت سفارش و پرداخت'}
                  <ArrowLeft size={16} />
                </button>
                <small>محصولات به مدت ۳۰ دقیقه برای پرداخت رزرو می‌شوند.</small>
              </>
            )}
          </Totals>
        </div>
      </form>
    </main>
  );
}
