'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { RefreshCw } from 'lucide-react';
import { AdminFilters, AdminResults, chronological, useAdminList, useAdminQuery, useAdminReturn } from '@/components/admin-tools';
import { Title } from '@/components/admin-widgets';
import { date, money, type PaymentReview } from '@/lib/types';
import { PaymentReviewStatus, RecheckOrderPayment } from '../payment-review';

type QueuedPayment = {
  id: string; number: string; total: number; created_at: string; payment_review: PaymentReview;
};

export function AdminPaymentQueue() {
  const state = useAdminQuery('/admin/orders/payments', { sort: 'oldest' });
  const load = useAdminList<QueuedPayment>('/admin/orders/payment-queue', state);
  const { refresh } = load;
  const returnTo = useAdminReturn('/admin/orders');

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  return <>
    <Title title="پرداخت‌های نامشخص" subtitle="سفارش‌هایی که نتیجهٔ پرداخت درگاه برای آن‌ها هنوز قطعی نشده است.">
      <Link className="btn outline" href={returnTo}>بازگشت به سفارش‌ها</Link>
      <button type="button" className="btn outline" onClick={refresh} disabled={load.loading || !!state.rangeError}>
        <RefreshCw size={16} />به‌روزرسانی فهرست
      </button>
    </Title>
    <div className="admin-card">
      <AdminFilters state={state} placeholder="شماره سفارش، نام یا موبایل…" dateLabel="تاریخ ثبت" sorts={chronological} />
      <AdminResults load={load} state={state} empty="پرداخت نامشخصی در این فهرست نیست." keepResultsOnRefresh>
        {items => <div className="table-wrap" role="region" aria-label="جدول پرداخت‌های نامشخص" tabIndex={0}>
          <table className="data-table">
            <thead><tr><th>سفارش</th><th>تاریخ ثبت</th><th>مبلغ (تومان)</th><th>نتیجهٔ آخرین بررسی</th><th>عملیات</th></tr></thead>
            <tbody>{items.map(order => <tr key={order.id}>
              <td><Link href={state.href('/admin/orders/' + order.id)}>{order.number}</Link></td>
              <td>{date(order.created_at)}</td>
              <td>{money(order.total)}</td>
              <td><PaymentReviewStatus review={order.payment_review} /></td>
              <td>{order.payment_review.can_recheck && <RecheckOrderPayment orderId={order.id} retryAt={order.payment_review.retry_at} onChecked={refresh} />}</td>
            </tr>)}</tbody>
          </table>
        </div>}
      </AdminResults>
    </div>
  </>;
}
