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
import { date, money, type User } from '@/lib/types';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';

export function AdminCustomers() {
  const state = useAdminQuery('/admin/customers', { sort: 'newest' }),
    load = useAdminList<User & { created_at: string }>('/admin/customers', state);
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
        <AdminResults load={load} state={state} empty="هنوز مشتری ثبت نشده است.">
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
                    <tr key={c.id}>
                      <td>{c.name || 'نام ثبت نشده'}</td>
                      <td>
                        <bdi>{c.phone}</bdi>
                        <CopyButton value={c.phone} label="کپی موبایل مشتری" />
                      </td>
                      <td>
                        <bdi>{c.email || c.username || '—'}</bdi>
                      </td>
                      <td>{date(c.created_at)}</td>
                      <td>{money(c.addresses?.length || 0)}</td>
                      <td>
                        <Link
                          className="text-link"
                          href={'/admin/orders?q=' + encodeURIComponent(c.phone)}
                        >
                          مشاهده سفارش‌ها <ArrowLeft size={14} />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AdminResults>
      </div>
    </>
  );
}
