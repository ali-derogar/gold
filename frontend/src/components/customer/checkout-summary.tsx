'use client';
import type { Quote } from '@/lib/types';
import { money } from '@/lib/types';
import { ShieldCheck } from 'lucide-react';

type Summary = Pick<Quote, 'subtotal' | 'shipping' | 'discount' | 'total'>;
export function Totals({ quote, review, children }: { quote: Summary | null; review?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <aside className="summary">
      <h2>خلاصه سفارش</h2>
      {review}
      {quote && (
        <>
          <div className="summary-row">
            <span>مبلغ محصولات</span>
            <span>{money(quote.subtotal)} تومان</span>
          </div>
          <div className="summary-row">
            <span>هزینه ارسال</span>
            <span>{quote.shipping ? `${money(quote.shipping)} تومان` : 'رایگان'}</span>
          </div>
          {quote.discount > 0 && (
            <div className="summary-row" style={{ color: 'var(--green)' }}>
              <span>تخفیف</span>
              <span>− {money(quote.discount)} تومان</span>
            </div>
          )}
          <div className="summary-row summary-total">
            <span>مبلغ قابل پرداخت</span>
            <span>
              {money(quote.total)} <small style={{ display: 'inline' }}>تومان</small>
            </span>
          </div>
        </>
      )}
      {children}
      {quote && (
        <small>
          <ShieldCheck size={12} style={{ display: 'inline', verticalAlign: 'middle' }} /> پرداخت امن
          از درگاه بانکی
        </small>
      )}
    </aside>
  );
}
