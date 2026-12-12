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

export function AdminOrders() {
  const state = useAdminQuery('/admin/orders', { sort: 'newest', min_total: '', max_total: '' }),
    load = useAdminList<Order>('/admin/orders', state);
  return (
    <>
      <Title
        title="سفارش‌ها"
        subtitle="جستجو در تمام سفارش‌ها بر اساس شماره، نام مشتری، موبایل یا کد مرسوله."
      />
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
