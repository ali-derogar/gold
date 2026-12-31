'use client';
import { useStore } from '@/components/providers';
import { Empty, ErrorState, Loading, useLoad } from '@/components/ui';
import { post } from '@/lib/api';
import type { Order, Store } from '@/lib/types';
import { money } from '@/lib/types';
import { Check, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { Login } from './login';

export function DevelopmentPayment({ id }: { id: string }) {
  const { user, authReady, toast } = useStore(),
    router = useRouter();
  const store = useLoad<Store>('/store');
  const { data: order, error, loading, refresh } = useLoad<Order>(user ? '/orders/' + id : null);
  const [busy, setBusy] = useState(false);
  const pending = order?.status === 'pending';
  const expiresAt = Date.parse(order?.expires_at ?? '');
  const hasDevelopmentPayment = order?.payment?.provider === 'development';

  useEffect(() => {
    const remaining = expiresAt - Date.now();
    if (!pending || !hasDevelopmentPayment || !(remaining > 0)) return;
    const timer = setTimeout(refresh, remaining);
    return () => clearTimeout(timer);
  }, [expiresAt, hasDevelopmentPayment, pending, refresh]);

  if (!authReady || store.loading) return <Loading />;
  if (!user) return <Login />;
  if (store.error) return <ErrorState message={store.error} retry={store.refresh} />;
  if (!store.data?.development || store.data.payment_provider !== 'development')
    return <Empty title="این صفحه در دسترس نیست" />;
  if (loading && !order) return <Loading />;
  if (error || !order) return <ErrorState message={error} retry={refresh} />;

  const canPay = pending && hasDevelopmentPayment && expiresAt > Date.now() && user.phone_verified;
  const paid = ['paid', 'processing', 'shipped', 'delivered'].includes(order.status);
  const expired = order.status === 'expired' || (pending && expiresAt <= Date.now());
  const status = paid ? 'این سفارش قبلاً پرداخت شده است'
    : order.status === 'cancelled' ? 'این سفارش لغو شده است'
    : expired ? 'مهلت پرداخت این سفارش تمام شده است'
    : 'وضعیت پرداخت را از جزئیات سفارش پیگیری کنید.';

  async function pay() {
    if (busy || !canPay || expiresAt <= Date.now()) return;
    setBusy(true);
    try {
      await post(`/payments/development/${id}`);
      router.replace(`/account/orders/${id}`);
    } catch (e) {
      toast((e as Error).message, true);
      refresh();
      setBusy(false);
    }
  }

  return (
    <main className="container page-content payment-page">
      <div className="payment-page-index">
        <span className="eyebrow">ZARRIN / SECURE CHECKOUT</span>
        <span dir="ltr">DEMO GATEWAY / 01</span>
      </div>
      <div className="panel payment-card">
        <div className="payment-card-seal">
          <ShieldCheck size={35} strokeWidth={1.2} />
        </div>
        <span className="eyebrow">DEVELOPMENT PAYMENT</span>
        <h1 className="payment-title">پرداخت آزمایشی zarrin</h1>
        <div className="notice">این صفحه فقط برای آزمایش است؛ پولی از حساب شما کسر نمی‌شود.</div>
        <div className="payment-order-summary">
          <div className="summary-row">
            <span>شماره سفارش</span>
            <strong dir="ltr">{order.number}</strong>
          </div>
          <div className="summary-row">
            <span>مبلغ سفارش</span>
            <strong>{money(order.total)} تومان</strong>
          </div>
        </div>
        {canPay ? (
          <button type="button" className="btn full green" disabled={busy} onClick={pay}>
            شبیه‌سازی پرداخت موفق <Check size={17} />
          </button>
        ) : <p className="notice" role="status">{status}</p>}
        <Link className="btn full outline" style={{ marginTop: 12 }} href={`/account/orders/${id}`}>
          {canPay ? 'انصراف و بازگشت' : 'مشاهدهٔ جزئیات سفارش'}
        </Link>
      </div>
    </main>
  );
}
