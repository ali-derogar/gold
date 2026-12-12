'use client';
import {
  AdminFilters,
  AdminResults,
  chronological,
  useAdminList,
  useAdminQuery,
} from '@/components/admin-tools';
import { Confirm, Title } from '@/components/admin-widgets';
import { useStore } from '@/components/providers';
import { useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import { categoryLabel, flattenCategories, money, type Category, type Product } from '@/lib/types';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

export function AdminProducts() {
  const state = useAdminQuery('/admin/products', { sort: 'newest', min_price: '', max_price: '' }),
    load = useAdminList<Product>('/admin/products', state),
    categories = useLoad<Category[]>('/admin/categories/tree');
  const { toast } = useStore(),
    [archive, setArchive] = useState<Product | null>(null),
    [busy, setBusy] = useState(false);
  return (
    <>
      <Title title="محصولات" subtitle="قیمت، موجودی و نمایش محصولات را مدیریت کن.">
        <Link className="btn" href={state.href('/admin/products/new')}>
          <Plus size={16} />
          محصول جدید
        </Link>
      </Title>
      <div className="admin-card">
        <AdminFilters
          state={state}
          placeholder="جستجوی نام یا کد محصول…"
          sorts={{
            ...chronological,
            name: 'نام محصول',
            'price-asc': 'ارزان‌ترین',
            'price-desc': 'گران‌ترین',
          }}
          fields={[
            {
              key: 'category',
              label: 'دسته‌بندی',
              options: Object.fromEntries(
                flattenCategories(categories.data || []).map((c) => [
                  c.id,
                  categoryLabel(categories.data || [], c.id) || c.name,
                ]),
              ),
            },
            { key: 'active', label: 'وضعیت محصول', options: { true: 'فعال', false: 'بایگانی' } },
            {
              key: 'stock',
              label: 'موجودی',
              options: { in: 'موجود', out: 'ناموجود', low: 'موجودی کم' },
            },
            { key: 'featured', label: 'محصول منتخب', options: { true: 'فقط منتخب‌ها' } },
            { key: 'sale', label: 'تخفیف', options: { true: 'فقط تخفیف‌دارها' } },
            { key: 'min_price', label: 'حداقل قیمت (تومان)', amount: true },
            { key: 'max_price', label: 'حداکثر قیمت (تومان)', amount: true },
          ]}
        />
        {categories.error && (
          <p className="error-inline">
            دسته‌بندی‌ها دریافت نشدند.{' '}
            <button type="button" onClick={categories.refresh}>
              تلاش دوباره
            </button>
          </p>
        )}
        <AdminResults load={load} state={state} empty="هنوز محصولی ثبت نشده است.">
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
                    <th>محصول</th>
                    <th>دسته‌بندی</th>
                    <th>قیمت هر قطعه</th>
                    <th>موجودی (قطعه)</th>
                    <th>وضعیت</th>
                    <th>عملیات</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <Link
                          className="table-product"
                          href={state.href('/admin/products/' + p.id)}
                        >
                          <img src={p.images[0] || '/placeholder.svg'} alt="" />
                          <span>
                            {p.name}
                            <small className="muted">{p.sku}</small>
                          </span>
                        </Link>
                      </td>
                      <td>{categoryLabel(categories.data || [], p.category_id) || '—'}</td>
                      <td>{p.catalog_kind !== 'legacy' ? `${money(p.price)} تومان` : '—'}</td>
                      <td>
                        {p.stock === undefined ? '—' : money(p.stock)}
                      </td>
                      <td>
                        <span className={'admin-badge ' + (!p.active ? 'inactive' : '')}>
                          {p.active ? 'فعال' : 'بایگانی'}
                        </span>
                      </td>
                      <td>
                        <div className="table-actions">
                          <Link
                            className="icon-button"
                            href={state.href('/admin/products/' + p.id)}
                            aria-label="ویرایش محصول"
                          >
                            <Pencil size={15} />
                          </Link>
                          {p.active && (
                            <button
                              className="icon-button"
                              onClick={() => setArchive(p)}
                              aria-label="بایگانی محصول"
                            >
                              <Trash2 size={15} />
                            </button>
                          )}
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
      {archive && (
        <Confirm
          title="بایگانی محصول"
          text={`«${archive.name}» از فروشگاه پنهان می‌شود. هر زمان می‌توانی دوباره فعالش کنی.`}
          onClose={() => setArchive(null)}
          busy={busy}
          onConfirm={async () => {
            if (busy) return;
            setBusy(true);
            try {
              await api('/admin/products/' + archive.id, { method: 'DELETE' });
              load.refresh();
              setArchive(null);
              toast('محصول بایگانی شد');
            } catch (e) {
              toast((e as Error).message, true);
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </>
  );
}
