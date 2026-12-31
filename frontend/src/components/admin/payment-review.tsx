'use client';

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useStore } from '@/components/providers';
import { api } from '@/lib/api';
import type { PaymentReview } from '@/lib/types';
import { AdminStatusBadge, type AdminStatusTone } from './status-badge';

const outcomes: Record<PaymentReview['state'], { label: string; tone: AdminStatusTone }> = {
  waiting: { label: 'در انتظار بررسی', tone: 'neutral' },
  checking: { label: 'بررسی در جریان است', tone: 'progress' },
  unconfirmed: { label: 'نتیجه هنوز قطعی نیست', tone: 'warning' },
  unavailable: { label: 'بررسی درگاه انجام نشد', tone: 'warning' },
  confirmed: { label: 'پرداخت تأیید شد', tone: 'success' },
  failed: { label: 'پرداخت ناموفق تأیید شد', tone: 'danger' },
};
const gatewayStatuses: Record<string, string> = {
  VERIFIED: 'تأییدشده', PAID: 'پرداخت‌شده در انتظار تأیید', IN_BANK: 'در حال پرداخت در بانک',
  FAILED: 'ناموفق', REVERSED: 'بازگشت تراکنش',
};
const checkDate = new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', dateStyle: 'short', timeStyle: 'short' });

export function PaymentReviewStatus({ review }: { review: PaymentReview }) {
  const outcome = outcomes[review.state];
  return <div className="admin-payment-review">
    <AdminStatusBadge label={outcome.label} tone={outcome.tone} />
    {review.sandbox && <small className="muted">تراکنش آزمایشی</small>}
    <small className="muted">آخرین بررسی {review.last_checked_at ? checkDate.format(new Date(review.last_checked_at)) : '—'}</small>
    {review.gateway_status && <small>وضعیت درگاه {gatewayStatuses[review.gateway_status] || review.gateway_status}</small>}
    {review.gateway_code != null && <small>کد پاسخ درگاه <bdi>{review.gateway_code}</bdi></small>}
  </div>;
}

export function RecheckOrderPayment({ orderId, retryAt, onChecked }: {
  orderId: string; retryAt?: string | null; onChecked: () => void;
}) {
  const { toast } = useStore();
  const [busy, setBusy] = useState(false);
  const [lastRetry, setLastRetry] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const retryTime = Math.max(lastRetry, retryAt ? Date.parse(retryAt) || 0 : 0);
  const waiting = retryTime > elapsed && retryTime > Date.now();

  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setElapsed(retryTime), Math.max(0, retryTime - Date.now()));
    return () => window.clearTimeout(timer);
  }, [retryTime, waiting]);

  async function recheck() {
    if (busy || waiting) return;
    setBusy(true);
    try {
      const review = await api<PaymentReview>(`/admin/orders/${orderId}/verify-payment`, { method: 'POST' });
      setLastRetry(review.retry_at ? Date.parse(review.retry_at) || 0 : 0);
      onChecked();
      toast(outcomes[review.state].label, review.state === 'unavailable');
    } catch (error) {
      toast((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

  return <button type="button" className="btn outline small" onClick={recheck} disabled={busy || waiting}>
    <RefreshCw size={15} />{busy ? 'در حال بررسی…' : waiting ? 'در انتظار بررسی مجدد' : 'بررسی مجدد پرداخت'}
  </button>;
}
