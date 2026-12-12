'use client';
import { LineContents } from '@/components/pack-contents';
import { CopyButton, useAdminReturn } from '@/components/admin-tools';
import { Status, Title } from '@/components/admin-widgets';
import { useStore } from '@/components/providers';
import { ErrorState, Loading, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import { cartLineKey, orderItemImage } from '@/lib/cart';
import type { Order } from '@/lib/types';
import { date, money, statuses } from '@/lib/types';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';

export function AdminOrder({ id }: { id: string }) {
  const returnTo = useAdminReturn('/admin/orders', '/admin');
  const { data, loading, error, refresh } = useLoad<Order>('/admin/orders/' + id);
  const [saveError, setSaveError] = useState('');
  const [next, setNext] = useState(''),
    [tracking, setTracking] = useState(''),
    [busy, setBusy] = useState(false),
    { toast } = useStore();
  useEffect(() => {
    setNext('');
    setTracking('');
  }, [id]);
  if (loading) return <Loading />;
  const order = data;
  if (error || !order) return <ErrorState message={error || 'سفارش پیدا نشد'} retry={refresh} />;
  const allowed: Record<string, string[]> = {
    pending: ['cancelled'],
    paid: ['processing'],
    processing: ['shipped'],
    shipped: ['delivered'],
  };
  return (
    <>
      <Title title={'سفارش ' + order.number} subtitle={date(order.created_at)}>
        <Link className="btn outline" href={returnTo}>
          بازگشت <ArrowLeft size={15} />
        </Link>
      </Title>
      <div className="admin-order-copy">
        <span dir="ltr">{order.number}</span>
        <CopyButton value={order.number} label="کپی شماره سفارش" />
      </div>
      <div className="admin-grid">
        <div>
          <div className="admin-card">
            <div className="section-head">
              <h2 style={{ margin: 0 }}>اقلام سفارش</h2>
              <Status status={order.status} />
            </div>
            <div
              className="table-wrap"
              role="region"
              aria-label="جدول اقلام سفارش؛ برای دیدن همهٔ ستون‌ها پیمایش کنید"
              tabIndex={0}
            >
              <table className="data-table">
                <thead>
                  <tr>
                    <th>محصول</th>
                    <th>ترکیب و تعداد</th>
                    <th>مبلغ</th>
                  </tr>
                </thead>
                <tbody>
                  {order.items.map((l) => (
                    <tr key={cartLineKey(l)}>
                      <td>
                        <div className="table-product">
                          <img src={orderItemImage(l)} alt="" />
                          <span>{l.name}</span>
                        </div>
                      </td>
                      <td><LineContents line={l} /></td>
                      <td>{money(l.line_total ?? l.price * l.quantity)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="admin-card">
            <h2>اطلاعات مشتری و ارسال</h2>
            <p style={{ fontSize: 12 }}>
              {order.address.name}
              <br />
              {order.address.province}، {order.address.city}
              <br />
              {order.address.address}
              <br />
              کد پستی: {order.address.postal_code}
            </p>
            <a href={'tel:' + order.address.phone} dir="ltr">
              {order.address.phone}
            </a>
            <CopyButton value={order.address.phone} label="کپی موبایل" />
            {order.note && <p className="admin-note">یادداشت: {order.note}</p>}
            {order.tracking_code && (
              <p className="admin-note">
                کد مرسوله: <strong dir="ltr">{order.tracking_code}</strong>
                <CopyButton value={order.tracking_code} label="کپی کد مرسوله" />
              </p>
            )}
          </div>
        </div>
        <div>
          <div className="admin-card">
            <h2>خلاصه پرداخت</h2>
            <div className="summary-row">
              <span>مبلغ کالاها</span>
              <span>{money(order.subtotal)}</span>
            </div>
            <div className="summary-row">
              <span>ارسال</span>
              <span>{money(order.shipping)}</span>
            </div>
            <div className="summary-row">
              <span>تخفیف {order.coupon}</span>
              <span>{money(order.discount)}</span>
            </div>
            <div className="summary-row summary-total">
              <span>جمع (تومان)</span>
              <span>{money(order.total)}</span>
            </div>
            {order.payment?.ref_id && (
              <p className="admin-note">شماره پیگیری: {order.payment.ref_id}</p>
            )}
          </div>
          {allowed[order.status] && (
            <form
              className="admin-card form-stack"
              onSubmit={async (e) => {
                e.preventDefault();
                const submittedForm = e.currentTarget;
                if (busy) return;
                setBusy(true);
                setSaveError('');
                try {
                  await api('/admin/orders/' + id, {
                    method: 'PATCH',
                    body: JSON.stringify({
                      status: next,
                      ...(next === 'shipped' ? { tracking_code: tracking } : {}),
                    }),
                  });
                  refresh();
                  setNext('');
                  submittedForm.dispatchEvent(new Event('admin:saved', { bubbles: true }));
                  toast('وضعیت سفارش تغییر کرد');
                } catch (e) {
                  setSaveError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <fieldset className="admin-form-fields" disabled={busy}>
                <h2 style={{ margin: 0 }}>به‌روزرسانی وضعیت</h2>
                <label>
                  وضعیت جدید
                  <select value={next} onChange={(e) => setNext(e.target.value)} required>
                    <option value="">انتخاب کنید</option>
                    {allowed[order.status].map((s) => (
                      <option key={s} value={s}>
                        {statuses[s]}
                      </option>
                    ))}
                  </select>
                </label>
                {next === 'shipped' && (
                  <label>
                    کد مرسوله
                    <input
                      value={tracking}
                      onChange={(e) => setTracking(e.target.value)}
                      maxLength={100}
                      required
                      dir="ltr"
                    />
                  </label>
                )}
                <p className="error-inline" role="alert" hidden={!saveError}>
                  {saveError}
                </p>
                <button className="btn" disabled={busy || !next}>
                  {busy ? 'در حال ذخیره…' : 'ذخیره وضعیت'}
                </button>
              </fieldset>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
