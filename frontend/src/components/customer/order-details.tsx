'use client';
import { LineContents } from '@/components/pack-contents';
import { useStore } from '@/components/providers';
import { Breadcrumb, ErrorState, Loading, Price, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import { orderLineKey } from '@/lib/cart';
import { fallbackToPlaceholder } from '@/lib/image-fallback';
import type { Order } from '@/lib/types';
import { date, money, statuses } from '@/lib/types';
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Package,
  RefreshCw,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { CheckoutNameField, isCheckoutNameComplete, saveCheckoutName } from './checkout-profile';
import { Totals } from './checkout-summary';
import { Login } from './login';

export function OrderDetails({ id }: { id: string }) {
  const { user, authReady, refreshUser, toast } = useStore();
  const {
    data: order,
    loading,
    error,
    refresh,
    setData,
  } = useLoad<Order>(user ? '/orders/' + id : null);
  const expiresAt = Date.parse(order?.expires_at ?? '');
  const status = order?.status;
  const [busy, setBusy] = useState(false);
  const [accountName, setAccountName] = useState('');
  const pendingAction = useRef<AbortController | null>(null);
  useEffect(() => {
    setBusy(false);
    return () => {
      pendingAction.current?.abort();
      pendingAction.current = null;
    };
  }, [id, user?.id]);
  useEffect(() => {
    if (loading || (status !== 'pending' && status !== 'starting' && status !== 'verifying')) return;
    const remaining = expiresAt - Date.now();
    const timer = setTimeout(refresh, status === 'pending' && remaining > 0 ? remaining : 15000);
    return () => clearTimeout(timer);
  }, [status, expiresAt, loading, refresh]);
  const needsAccountName = !!user && !isCheckoutNameComplete(user.name);
  const nameReady = !needsAccountName || isCheckoutNameComplete(accountName);

  function startOrderAction() {
    if (pendingAction.current) return;
    const request = new AbortController();
    pendingAction.current = request;
    setBusy(true);
    return request;
  }

  function finishOrderAction(request: AbortController) {
    if (pendingAction.current !== request) return;
    pendingAction.current = null;
    setBusy(false);
  }

  const pay = async (event: FormEvent) => {
    event.preventDefault();
    if (!user?.phone_verified || !nameReady || order?.status !== 'pending' || expiresAt <= Date.now()) return;
    const request = startOrderAction();
    if (!request) return;
    const { signal } = request;
    try {
      if (needsAccountName) {
        await saveCheckoutName(accountName);
        if (signal.aborted) return;
        void refreshUser();
      }
      const result = await api<{ url: string }>(`/orders/${id}/pay`, { method: 'POST', signal });
      if (!signal.aborted) window.location.assign(result.url);
    } catch (e) {
      if (signal.aborted) return;
      toast((e as Error).message, true);
      refresh();
      finishOrderAction(request);
    }
  };
  const verify = async () => {
    const request = startOrderAction();
    if (!request) return;
    const { signal } = request;
    try {
      const result = await api<Order>(`/orders/${id}/verify-payment`, { method: 'POST', signal });
      if (!signal.aborted) setData(result);
    } catch (e) {
      if (!signal.aborted) toast((e as Error).message, true);
    } finally {
      finishOrderAction(request);
    }
  };
  const cancel = async () => {
    const request = startOrderAction();
    if (!request) return;
    const { signal } = request;
    try {
      await api(`/orders/${id}/cancel`, { method: 'POST', signal });
      if (!signal.aborted) toast('سفارش لغو شد');
    } catch (e) {
      if (!signal.aborted) toast((e as Error).message, true);
    } finally {
      if (!signal.aborted) refresh();
      finishOrderAction(request);
    }
  };
  const copyTrackingCode = async (code: string) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(code);
      toast('کد مرسوله کپی شد');
    } catch {
      toast('کد مرسوله را دستی کپی کنید', true);
    }
  };
  if (!authReady) return <Loading />;
  if (!user)
    return (
      <main className="container page-content">
        <Login />
      </main>
    );
  if (loading && !order) return <Loading />;
  if (error || !order) return <ErrorState message={error || 'سفارش یافت نشد'} retry={refresh} />;
  const steps = ['paid', 'processing', 'shipped', 'delivered'],
    progress = steps.indexOf(order.status);
  const expired = expiresAt <= Date.now();
  const canCheck =
    ['pending', 'verifying'].includes(order.status) && order.payment?.provider === 'zarinpal';
  return (
    <main className="container page-content order-detail-page">
      <Breadcrumb current="جزئیات سفارش" />
      <header className="section-head order-detail-masthead">
        <div>
          <span className="eyebrow">YOUR ORDER / ZARRIN DELIVERY</span>
          <h1 className="order-heading">
            سفارش <b dir="ltr">{order.number}</b>
          </h1>
        </div>
        <span className={`status ${order.status}`}>{statuses[order.status]}</span>
      </header>
      {order.status === 'pending' && !expired && user.role === 'customer' && !user.phone_verified && (
        <Login verificationPhone={user.phone} />
      )}
      {(progress >= 0 ||
        ['verifying', 'starting'].includes(order.status) ||
        (order.status === 'pending' && order.payment?.retryable) ||
        ['expired', 'cancelled'].includes(order.status)) && (
        <section className="order-status-stack" aria-label="وضعیت پرداخت و ارسال">
          {progress >= 0 && (
            <div className="payment-result success" role="status">
              <CheckCircle2 size={27} />
              <div>
                <strong>پرداخت سفارش تأیید شده است</strong>
                <p>
                  {order.payment?.ref_id
                    ? `شماره پیگیری پرداخت: ${order.payment.ref_id}`
                    : 'وضعیت آماده‌سازی و ارسال را از همین صفحه دنبال کن.'}
                </p>
              </div>
            </div>
          )}
          {order.status === 'verifying' && (
            <div className="payment-result pending" role="status">
              <RefreshCw className="spin" size={25} />
              <div>
                <strong>در حال بررسی نتیجه پرداخت</strong>
                <p>
                  سفارش و موجودی محفوظ هستند. دوباره پرداخت نکن؛ نتیجه از درگاه بررسی می‌شود و این
                  صفحه به‌روز خواهد شد.
                </p>
              </div>
            </div>
          )}
          {order.status === 'starting' && (
            <div className="payment-result pending" role="status">
              <RefreshCw className="spin" size={25} />
              <div>
                <strong>در حال آماده‌سازی پرداخت</strong>
                <p>اگر اتصال قطع شده باشد، سفارش برای ادامه پرداخت به‌روز می‌شود.</p>
              </div>
            </div>
          )}
          {order.status === 'pending' && order.payment?.retryable && (
            <div className="payment-result failed" role="status">
              <X size={25} />
              <div>
                <strong>پرداخت قبلی تکمیل نشده است</strong>
                <p>
                  تأیید موفقی از درگاه دریافت نشده. تا پایان مهلت رزرو می‌توانی دوباره پرداخت کنی.
                </p>
              </div>
            </div>
          )}
          {['expired', 'cancelled'].includes(order.status) && (
            <div className="payment-result pending">
              <Package size={25} />
              <div>
                <strong>
                  {order.status === 'expired'
                    ? 'مهلت پرداخت این سفارش تمام شده است'
                    : 'سفارش لغو شده است'}
                </strong>
                <p>برای خرید دوباره، موجودی و قیمت فعلی محصول‌ها را بررسی کن.</p>
                <Link className="text-link" href="/shop">
                  بازگشت به فروشگاه <ArrowLeft size={15} />
                </Link>
              </div>
            </div>
          )}
        </section>
      )}
      {progress >= 0 && (
        <section className="order-progress-panel" aria-label="مراحل سفارش">
          <div className="section-head">
            <div>
              <span className="eyebrow">ZARRIN / DELIVERY</span>
              <h2>مسیر سفارش</h2>
            </div>
            <span className="muted">{statuses[order.status]}</span>
          </div>
          <div className="order-timeline">
            {steps.map((s, i) => (
              <span key={s} className={i <= progress ? 'done' : ''}>
                <CheckCircle2 size={25} />
                {statuses[s]}
              </span>
            ))}
          </div>
        </section>
      )}
      <div className="two-column">
        <div>
          <section className="panel order-items-panel">
            <header className="section-head">
              <div>
                <span className="eyebrow">ORDER CONTENTS</span>
                <h2>محصولات سفارش</h2>
              </div>
              <span className="muted">{money(order.items.length)} قلم</span>
            </header>
            {order.items.map((line) => {
              const name = line.name || 'مشاهدهٔ محصول';
              return (
                <Link
                  className="cart-line order-item-line"
                  key={orderLineKey(line)}
                  href={'/product/id/' + encodeURIComponent(line.product_id)}
                  aria-label={name}
                  prefetch={false}
                >
                  <img src={line.image || '/placeholder.svg'} alt="" onError={fallbackToPlaceholder} />
                  <div>
                    <h3>{name}</h3>
                    <LineContents line={line} />
                  </div>
                  <Price value={line.line_total ?? line.price * line.quantity} />
                </Link>
              );
            })}
          </section>
          <div className="order-details-grid">
            <section className="panel">
              <span className="eyebrow">DELIVERY ADDRESS</span>
              <h3>آدرس تحویل</h3>
              <p>
                {order.address.name}
                <br />
                {order.address.province}، {order.address.city}
                <br />
                {order.address.address}
                <br />
                کد پستی: {order.address.postal_code}
                <br />
                <bdi>{order.address.phone}</bdi>
              </p>
            </section>
            <section className="panel">
              <span className="eyebrow">ORDER RECORD</span>
              <h3>اطلاعات سفارش</h3>
              <p>
                تاریخ ثبت: {date(order.created_at)}
                <br />
                {order.payment?.ref_id && (
                  <>
                    شماره پیگیری پرداخت: <bdi>{order.payment.ref_id}</bdi>
                    <br />
                  </>
                )}
                {order.note && <>یادداشت: {order.note}</>}
              </p>
              {order.tracking_code && (
                <div className="shipment-tracking">
                  <strong>کد مرسوله</strong>
                  <bdi>{order.tracking_code}</bdi>
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => copyTrackingCode(order.tracking_code!)}
                  >
                    کپی کد <Copy size={14} />
                  </button>
                  <a
                    className="text-link"
                    href="https://tracking.post.ir/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    سامانه رهگیری پست <ExternalLink size={14} />
                  </a>
                </div>
              )}
            </section>
          </div>
        </div>
        <Totals quote={order}>
          {order.status === 'pending' && !expired && (
            <>
              <form className="form-stack" onSubmit={pay}>
                {user.phone_verified && needsAccountName && (
                  <CheckoutNameField name={accountName} onChange={setAccountName} disabled={busy} />
                )}
                <button type="submit" className="btn" disabled={busy || !user.phone_verified || !nameReady}>
                  {busy ? 'لطفاً صبر کنید…' : 'پرداخت سفارش'}
                  <CreditCard size={17} />
                </button>
              </form>
              <button
                type="button"
                className="btn outline"
                disabled={busy}
                onClick={cancel}
              >
                لغو سفارش
              </button>
              <small>
                مهلت پرداخت:{' '}
                {new Date(order.expires_at).toLocaleTimeString('fa-IR', {
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZone: 'Asia/Tehran',
                })}
              </small>
            </>
          )}
          {canCheck && (
            <button type="button" className="btn outline" disabled={busy} onClick={verify}>
              <RefreshCw size={16} />
              بررسی مجدد نتیجه پرداخت
            </button>
          )}
          {order.status === 'pending' && expired && (
            <small>مهلت پرداخت تمام شده؛ نتیجه نهایی پرداخت و رزرو در حال بررسی است.</small>
          )}
          {progress >= 0 && (
            <button
              type="button"
              className="btn outline print-order"
              onClick={() => window.print()}
            >
              چاپ رسید سفارش
            </button>
          )}
        </Totals>
      </div>
      <div className="order-bottom-links">
        <Link href="/account" className="text-link">
          همه سفارش‌های من <ArrowLeft size={16} />
        </Link>
        <Link href={'/support?order=' + encodeURIComponent(order.id)} className="text-link">
          پشتیبانی این سفارش
        </Link>
      </div>
    </main>
  );
}
