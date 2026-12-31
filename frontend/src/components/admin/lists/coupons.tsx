'use client';
import {
  AdminFilters,
  AdminResults,
  CopyButton,
  useAdminList,
  useAdminQuery,
} from '@/components/admin-tools';
import { Title } from '@/components/admin-widgets';
import { JalaliDateTime } from '@/components/jalali-date';
import { MoneyInput } from '@/components/money-input';
import { useStore } from '@/components/providers';
import { api } from '@/lib/api';
import { isISODate } from '@/lib/jalali';
import { date, money, type Coupon } from '@/lib/types';
import { Pencil, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { AdminStatusBadge, type AdminStatusTone } from '../status-badge';

export const couponStates = {
  usable: 'قابل‌استفاده',
  inactive: 'غیرفعال',
  expired: 'منقضی',
  exhausted: 'ظرفیت تکمیل',
};
const couponStatusTones: Record<keyof typeof couponStates, AdminStatusTone> = {
  usable: 'success', inactive: 'neutral', expired: 'neutral', exhausted: 'warning',
};

function CouponStatus({ coupon }: { coupon: Coupon }) {
  const status = coupon.effective_status ?? (coupon.active ? 'usable' : 'inactive');
  return <AdminStatusBadge label={couponStates[status]} tone={couponStatusTones[status]} />;
}

function couponExpiry(value: string | null) {
  if (typeof value !== 'string') return null;
  const iso = value.trim().replace(' ', 'T');
  if (!isISODate(iso.slice(0, 10))) return null;
  // Older coupons without a timezone are interpreted as UTC at checkout.
  const expiry = new Date(iso.length === 10 || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso) ? iso : iso + 'Z');
  return Number.isFinite(expiry.getTime()) ? expiry : null;
}

function CouponExpiry({ value }: { value: Coupon['expires_at'] }) {
  if (!value) return 'بدون انقضا';
  const expiry = couponExpiry(value);
  if (!expiry) return <span className="muted">تاریخ انقضا نامعتبر است</span>;
  return <>
    {date(expiry.toISOString())}
    <small className="muted">
      {expiry.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' })} ایران
    </small>
  </>;
}

type CouponDraft = Omit<Coupon, 'min_total' | 'max_discount'> & {
  min_total: string;
  max_discount: string;
};

export function AdminCoupons() {
  const state = useAdminQuery('/admin/coupons', { sort: 'code' }),
    load = useAdminList<Coupon>('/admin/coupons', state),
    { toast } = useStore();
  const [edit, setEdit] = useState<CouponDraft | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const invalidExpiry = Boolean(edit?.expires_at && !couponExpiry(edit.expires_at));
  const open = (c: Coupon) => {
    setError('');
    setEdit({
      ...c,
      min_total: String(c.min_total ?? ''),
      max_discount: String(c.max_discount ?? ''),
      expires_at: couponExpiry(c.expires_at)?.toISOString() ?? (c.expires_at || null),
    });
  };
  return (
    <>
      <Title title="کدهای تخفیف" subtitle="اعتبار واقعی، ظرفیت استفاده و تاریخ انقضای تخفیف‌ها.">
        <button
          className="btn"
          onClick={() =>
            open({
              id: '',
              code: '',
              percent: 10,
              min_total: 0,
              max_discount: 1000000,
              usage_limit: 100,
              used: 0,
              active: true,
              expires_at: null,
            })
          }
        >
          <Plus size={16} />
          کد جدید
        </button>
      </Title>
      <div className="admin-card">
        <AdminFilters
          state={state}
          placeholder="جستجوی کد تخفیف…"
          sorts={{
            code: 'کد تخفیف',
            'percent-desc': 'بیشترین درصد',
            'usage-desc': 'بیشترین استفاده',
          }}
          fields={[{ key: 'status', label: 'اعتبار تخفیف', options: couponStates }]}
        />
        <AdminResults load={load} state={state} empty="هنوز کد تخفیفی ثبت نشده است.">
          {(items) => (
            <div
              className="table-wrap"
              role="region"
              aria-label="جدول قابل پیمایش افقی"
              tabIndex={0}
            >
              <table className="data-table">
                <thead>
                  <tr>
                    <th>کد</th>
                    <th>درصد</th>
                    <th>حداقل سبد</th>
                    <th>سقف تخفیف</th>
                    <th>استفاده / ظرفیت</th>
                    <th>انقضا</th>
                    <th>وضعیت</th>
                    <th>عملیات</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <bdi>{c.code}</bdi>
                        <CopyButton value={c.code} label="کپی کد تخفیف" />
                      </td>
                      <td>{money(c.percent)}٪</td>
                      <td>{money(c.min_total)}</td>
                      <td>{money(c.max_discount)}</td>
                      <td>
                        {money(c.used)} / {money(c.usage_limit)}
                        <small className="muted">
                          {money(Math.max(0, c.usage_limit - c.used))} باقی‌مانده
                        </small>
                      </td>
                      <td><CouponExpiry value={c.expires_at} /></td>
                      <td>
                        <CouponStatus coupon={c} />
                      </td>
                      <td>
                        <button
                          className="icon-button"
                          onClick={() => open(c)}
                          aria-label="ویرایش کد تخفیف"
                        >
                          <Pencil size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AdminResults>
      </div>
      {edit && (
        <div className="overlay">
          <form
            className="modal"
            onSubmit={async (e) => {
              e.preventDefault();
              const submittedForm = e.currentTarget;
              if (busy || invalidExpiry) return;
              setBusy(true);
              setError('');
              try {
                await api('/admin/coupons' + (edit.id ? '/' + edit.id : ''), {
                  method: edit.id ? 'PUT' : 'POST',
                  body: JSON.stringify({
                    ...edit, min_total: Number(edit.min_total), max_discount: Number(edit.max_discount),
                  }),
                });
                load.refresh();
                setEdit(null);
                submittedForm.dispatchEvent(new Event('admin:saved', { bubbles: true }));
                toast('کد تخفیف ذخیره شد');
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <fieldset className="admin-form-fields" disabled={busy}>
              <div className="drawer-head">
                <h3>کد تخفیف</h3>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="بستن"
                  disabled={busy}
                  onClick={() => setEdit(null)}
                >
                  <X />
                </button>
              </div>
              <div className="form-grid">
                <label>
                  کد
                  <input
                    dir="ltr"
                    required
                    pattern="[A-Za-z0-9_\-]{3,30}"
                    value={edit.code}
                    readOnly={edit.used > 0}
                    onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase() })}
                  />
                  {edit.used > 0 && (
                    <small className="muted">کد استفاده‌شده قابل تغییر نیست.</small>
                  )}
                </label>
                <label>
                  درصد تخفیف
                  <input
                    type="number"
                    min="1"
                    max="90"
                    required
                    value={edit.percent}
                    onChange={(e) => setEdit({ ...edit, percent: Number(e.target.value) })}
                  />
                </label>
                <label>
                  حداقل سبد (تومان)
                  <MoneyInput
                    required
                    value={edit.min_total}
                    onValueChange={(min_total) => setEdit({ ...edit, min_total })}
                  />
                </label>
                <label>
                  سقف تخفیف (تومان)
                  <MoneyInput
                    min={1}
                    required
                    value={edit.max_discount}
                    onValueChange={(max_discount) => setEdit({ ...edit, max_discount })}
                  />
                </label>
                <label>
                  ظرفیت استفاده
                  <input
                    type="number"
                    min="1"
                    required
                    value={edit.usage_limit}
                    onChange={(e) => setEdit({ ...edit, usage_limit: Number(e.target.value) })}
                  />
                </label>
                <JalaliDateTime
                  label="انقضا (اختیاری)"
                  value={invalidExpiry ? null : edit.expires_at}
                  onChange={(expires_at) => setEdit({ ...edit, expires_at })}
                />
                {invalidExpiry && <div className="error-inline" role="alert">
                  <p>تاریخ انقضای ذخیره‌شده معتبر نیست. تاریخ جدیدی انتخاب کنید یا انقضا را بردارید.</p>
                  <button type="button" className="btn outline small" data-draft-change onClick={() => setEdit({ ...edit, expires_at: null })}>حذف تاریخ انقضا</button>
                </div>}
                <label className="inline-check">
                  <input
                    type="checkbox"
                    checked={edit.active}
                    onChange={(e) => setEdit({ ...edit, active: e.target.checked })}
                  />
                  فعال
                </label>
              </div>
              {error && (
                <p className="error-inline" role="alert">
                  {error}
                </p>
              )}
              <button className="btn" disabled={busy || invalidExpiry}>
                {busy ? 'در حال ذخیره…' : 'ذخیره کد'}
              </button>
            </fieldset>
          </form>
        </div>
      )}
    </>
  );
}
