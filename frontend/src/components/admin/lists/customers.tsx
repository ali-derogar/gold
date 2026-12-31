'use client';
import {
  AdminFilters,
  AdminResults,
  CopyButton,
  chronological,
  useAdminList,
  useAdminQuery,
} from '@/components/admin-tools';
import { Title } from '@/components/admin-widgets';
import { date, money, type Address } from '@/lib/types';
import { ArrowLeft, Eye, Pencil, X } from 'lucide-react';
import Link from 'next/link';
import { useId, useState } from 'react';
import { MarkAdminActivitySeen } from '../activity';
import { CustomerEditor, type AdminCustomer } from '../customer-editor';
import { AdminUnreadBadge } from '../status-badge';

function joinDate(value?: string) {
  return value && Number.isFinite(Date.parse(value)) ? date(value) : '—';
}

function CustomerDetails({ customer, onClose, onSaved }: {
  customer: AdminCustomer;
  onClose: () => void;
  onSaved: (customer: AdminCustomer) => void;
}) {
  const titleId = useId();
  const addresses = customer.addresses ?? [];
  const [editing, setEditing] = useState<'profile' | Address | null>(null);

  return (
    <div className="overlay">
      <section
        className="modal admin-customer-details"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="drawer-head">
          <h3 id={titleId}>اطلاعات مشتری</h3>
          <button type="button" className="icon-button" aria-label="بستن" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <dl className="admin-customer-fields">
          <div>
            <dt>نام مشتری</dt>
            <dd><bdi>{customer.name || '—'}</bdi></dd>
          </div>
          <div>
            <dt>شماره موبایل</dt>
            <dd><bdi>{customer.phone || '—'}</bdi></dd>
          </div>
          <div>
            <dt>ایمیل</dt>
            <dd><bdi>{customer.email || '—'}</bdi></dd>
          </div>
          <div>
            <dt>نام کاربری</dt>
            <dd><bdi>{customer.username || '—'}</bdi></dd>
          </div>
          <div>
            <dt>تاریخ عضویت</dt>
            <dd>{joinDate(customer.created_at)}</dd>
          </div>
        </dl>
        <button type="button" className="btn outline small" aria-haspopup="dialog" onClick={() => setEditing('profile')}>
          <Pencil size={14} aria-hidden="true" /> ویرایش اطلاعات
        </button>
        <h4>آدرس‌های ذخیره‌شده</h4>
        {!addresses.length && <p className="admin-note">آدرسی برای این مشتری ثبت نشده است.</p>}
        {addresses.map((address, index) => (
          <div className="address-card" key={address.id ?? index}>
            <div className="address-title">
              <strong>گیرنده <bdi>{address.name || '—'}</bdi></strong>
              {address.id && address.id === customer.default_address_id && (
                <span className="address-default">پیش‌فرض</span>
              )}
            </div>
            <p>{[address.province, address.city, address.address].filter(Boolean).join('، ') || '—'}</p>
            <dl className="admin-customer-fields">
              <div>
                <dt>شماره گیرنده</dt>
                <dd><bdi>{address.phone || '—'}</bdi></dd>
              </div>
              <div>
                <dt>کد پستی</dt>
                <dd><bdi>{address.postal_code || '—'}</bdi></dd>
              </div>
            </dl>
            {address.id && (
              <div className="address-actions">
                <button
                  type="button"
                  className="text-link"
                  aria-label={`ویرایش آدرس ${address.name}`}
                  aria-haspopup="dialog"
                  onClick={() => setEditing(address)}
                >
                  <Pencil size={14} aria-hidden="true" /> ویرایش آدرس
                </button>
              </div>
            )}
          </div>
        ))}
      </section>
      {editing && (
        <CustomerEditor
          customer={customer}
          address={editing === 'profile' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            setEditing(null);
            onSaved(updated);
          }}
        />
      )}
    </div>
  );
}

export function AdminCustomers() {
  const [selected, setSelected] = useState<AdminCustomer | null>(null);
  const state = useAdminQuery('/admin/customers', { sort: 'newest' });
  const load = useAdminList<AdminCustomer>('/admin/customers', state);
  return (
    <>
      <Title title="مشتریان" subtitle="حساب‌های ثبت‌شده، اطلاعات تماس و دسترسی به سفارش‌ها." />
      <div className="admin-card">
        <AdminFilters
          state={state}
          placeholder="نام، موبایل، ایمیل یا نام کاربری…"
          dateLabel="تاریخ عضویت"
          sorts={{ ...chronological, name: 'نام مشتری' }}
          fields={[
            {
              key: 'has_address',
              label: 'آدرس ذخیره‌شده',
              options: { true: 'دارای آدرس', false: 'بدون آدرس' },
            },
          ]}
        />
        <AdminResults load={load} state={state} empty="هنوز مشتری ثبت نشده است." keepResultsOnRefresh>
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
                    <th>نام مشتری</th>
                    <th>شماره موبایل</th>
                    <th>ایمیل / نام کاربری</th>
                    <th>تاریخ عضویت</th>
                    <th>آدرس‌ها</th>
                    <th>سفارش‌ها</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((c) => (
                    <tr key={c.id} data-unread={c.unread_version ? true : undefined}>
                      <td>
                        <div className="admin-status-group">
                          {c.name || 'نام ثبت نشده'}
                          {c.unread_version && <AdminUnreadBadge label="مشتری جدید" />}
                        </div>
                        <button
                          type="button"
                          className="text-link"
                          aria-label={`مشاهده اطلاعات ${c.name || c.phone}`}
                          aria-haspopup="dialog"
                          onClick={() => setSelected(c)}
                        >
                          مشاهده اطلاعات <Eye size={14} aria-hidden="true" />
                        </button>
                      </td>
                      <td>
                        <bdi>{c.phone}</bdi>
                        <CopyButton value={c.phone} label="کپی موبایل مشتری" />
                      </td>
                      <td>
                        <bdi>{c.email || c.username || '—'}</bdi>
                      </td>
                      <td>{joinDate(c.created_at)}</td>
                      <td>{money(c.addresses?.length || 0)}</td>
                      <td>
                        <div className="table-actions">
                          <Link
                            className="text-link"
                            href={'/admin/orders?customer_id=' + encodeURIComponent(c.id)}
                          >
                            مشاهده سفارش‌ها <ArrowLeft size={14} />
                          </Link>
                          <MarkAdminActivitySeen section="customers" item={c} onChange={load.refresh} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AdminResults>
      </div>
      {selected && (
        <CustomerDetails
          customer={selected}
          onClose={() => setSelected(null)}
          onSaved={(updated) => {
            setSelected(updated);
            load.refresh();
          }}
        />
      )}
    </>
  );
}
