'use client';
import {
  AdminFilters,
  AdminResults,
  chronological,
  useAdminList,
  useAdminQuery,
} from '@/components/admin-tools';
import { OrdersTable, Title } from '@/components/admin-widgets';
import { statuses, type Order } from '@/lib/types';
import { Download, CreditCard } from 'lucide-react';
import Link from 'next/link';
import type { AdminActivityItem } from '../activity';
import { PrivateMediaLink } from '../private-media-link';

export function AdminOrders() {
  const state = useAdminQuery('/admin/orders', { sort: 'newest', min_total: '', max_total: '' }),
    load = useAdminList<Order & AdminActivityItem>('/admin/orders', state);
  const exportQuery = new URLSearchParams(state.query);
  exportQuery.delete('page');
  exportQuery.delete('limit');
  const exportDisabled = Boolean(state.rangeError) || state.search !== (state.values.q || '');
  return (
    <>
      <Title
        title="سفارش‌ها"
        subtitle="جستجو در تمام سفارش‌ها بر اساس شماره، نام مشتری، موبایل یا کد مرسوله."
      >
        <Link className="btn outline" href={state.href('/admin/orders/payments')}><CreditCard size={16} />پرداخت‌های نامشخص</Link>
        {exportDisabled ? (
          <button type="button" className="btn" disabled><Download size={16} />خروجی اکسل</button>
        ) : (
          <PrivateMediaLink className="btn" href={'/api/admin/orders/export?' + exportQuery.toString()} filename="orders.xlsx">
            <Download size={16} />خروجی اکسل
          </PrivateMediaLink>
        )}
      </Title>
      <div className="admin-card">
        <AdminFilters
          state={state}
          placeholder="شماره، نام، موبایل یا کد مرسوله…"
          dateLabel="تاریخ ثبت"
          sorts={{ ...chronological, 'total-asc': 'کمترین مبلغ', 'total-desc': 'بیشترین مبلغ' }}
          fields={[
            { key: 'status', label: 'وضعیت سفارش', options: statuses },
            { key: 'min_total', label: 'حداقل مبلغ (تومان)', amount: true },
            { key: 'max_total', label: 'حداکثر مبلغ (تومان)', amount: true },
          ]}
        />
        <AdminResults load={load} state={state} empty="هنوز سفارشی ثبت نشده است.">
          {(items) => <OrdersTable orders={items} href={state.href} />}
        </AdminResults>
      </div>
    </>
  );
}
