'use client';
import {
  AdminFilters,
  AdminResults,
  chronological,
  useAdminList,
  useAdminQuery,
} from '@/components/admin-tools';
import { Confirm, Title } from '@/components/admin-widgets';
import { AdminStatusBadge } from '../status-badge';
import { useStore } from '@/components/providers';
import { useLoad } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { fallbackToPlaceholder } from '@/lib/image-fallback';
import { categoryLabel, flattenCategories, money, type Category, type Product } from '@/lib/types';
import { Archive, Pencil, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { ProductBulkEditor } from '../product-bulk-editor';

type BulkAction = 'activate' | 'archive' | 'delete';
type SelectedProduct = Pick<Product, 'id' | 'revision'>;

export function AdminProducts() {
  const state = useAdminQuery('/admin/products', { sort: 'newest', min_price: '', max_price: '' }),
    load = useAdminList<Product>('/admin/products', state),
    categories = useLoad<Category[]>('/categories');
  const { toast } = useStore(),
    [archive, setArchive] = useState<Product | null>(null),
    [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(new Map<string, SelectedProduct>());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkConfirm, setBulkConfirm] = useState<'archive' | 'delete' | null>(null);
  const pageItems = load.data?.items || [];
  const pageSelected = pageItems.filter(item => selected.has(item.id)).length;
  const allOnPage = pageItems.length > 0 && pageSelected === pageItems.length;

  function selectProducts(products: SelectedProduct[], checked: boolean) {
    const next = new Map(selected);
    for (const { id, revision } of products) {
      if (checked) next.set(id, { id, revision });
      else next.delete(id);
    }
    if (next.size > 500) {
      toast('در هر نوبت حداکثر ۵۰۰ محصول را انتخاب کنید', true);
      return;
    }
    setSelected(next);
  }

  function finishBulk(message: string) {
    setBulkOpen(false);
    setBulkConfirm(null);
    setSelected(new Map());
    load.refresh();
    toast(message);
  }

  async function applyBulkAction(action: BulkAction) {
    if (busy || !selected.size) return;
    const products = [...selected.values()].map(({ id, revision }) => ({ id, revision: revision ?? null }));
    setBusy(true);
    try {
      if (action === 'delete') {
        const { deleted } = await api<{ deleted: number }>('/admin/products/bulk/delete', {
          method: 'POST', body: JSON.stringify({ products }),
        });
        finishBulk(deleted ? `${money(deleted)} محصول برای همیشه حذف شد` : 'محصولات انتخاب‌شده قبلاً حذف شده‌اند');
      } else {
        const { updated } = await api<{ updated: number }>('/admin/products/bulk', {
          method: 'PUT', body: JSON.stringify({ products, changes: { active: action === 'activate' } }),
        });
        finishBulk(updated
          ? `${money(updated)} محصول ${action === 'activate' ? 'فعال' : 'بایگانی'} شد`
          : 'محصولات انتخاب‌شده همین وضعیت را دارند');
      }
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) {
        const stale = action !== 'delete' || (failure.detail as { code?: string } | null)?.code === 'stale_products';
        if (stale) setSelected(new Map());
        setBulkConfirm(null);
        load.refresh();
      }
      toast((failure as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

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
        {selected.size > 0 && <div className="bulk-product-selection" role="group" aria-label="عملیات گروهی محصولات">
          <span>{money(selected.size)} محصول انتخاب شده</span>
          <button type="button" className="btn outline small" disabled={busy} onClick={() => setBulkOpen(true)}>
            ویرایش گروهی
          </button>
          <button type="button" className="btn outline small" disabled={busy} onClick={() => void applyBulkAction('activate')}>
            فعال‌سازی گروهی
          </button>
          <button type="button" className="btn outline small" disabled={busy} onClick={() => setBulkConfirm('archive')}>
            بایگانی گروهی
          </button>
          <button type="button" className="btn danger small" disabled={busy} onClick={() => setBulkConfirm('delete')}>
            <Trash2 size={15} /> حذف دائمی
          </button>
          <button type="button" className="btn outline small" disabled={busy} onClick={() => setSelected(new Map())}>
            پاک کردن انتخاب
          </button>
        </div>}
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
                    <th><input type="checkbox" aria-label="انتخاب محصولات این صفحه" checked={allOnPage} disabled={busy}
                      ref={input => { if (input) input.indeterminate = pageSelected > 0 && !allOnPage; }}
                      onChange={event => selectProducts(items, event.target.checked)} /></th>
                    <th>محصول</th>
                    <th>دسته‌بندی</th>
                    <th>قیمت از</th>
                    <th>گزینه / موجودی</th>
                    <th>وضعیت</th>
                    <th>عملیات</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((p) => {
                    const variants = p.variants || [];
                    const lowest = [...variants].sort((a, b) => a.price - b.price)[0];
                    const stock = variants.reduce((sum, variant) => sum + variant.stock, 0);
                    return <tr key={p.id}>
                      <td><input type="checkbox" aria-label={'انتخاب ' + p.name} checked={selected.has(p.id)} disabled={busy}
                        onChange={event => selectProducts([p], event.target.checked)} /></td>
                      <td>
                        <Link
                          className="table-product"
                          href={state.href('/admin/products/' + p.id)}
                        >
                          <img src={p.images[0] || '/placeholder.svg'} alt="" onError={fallbackToPlaceholder} />
                          <span>
                            {p.name}
                            <small className="muted">{p.sku}</small>
                          </span>
                        </Link>
                      </td>
                      <td>{categoryLabel(categories.data || [], p.category_id) || '—'}</td>
                      <td>{lowest ? `${money(lowest.price)} تومان` : 'گزینه ثبت نشده'}</td>
                      <td>{money(variants.length)} ترکیب · {money(stock)} قطعه</td>
                      <td>
                        <AdminStatusBadge label={p.active ? 'فعال' : 'بایگانی'} tone={p.active ? 'success' : 'neutral'} />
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
                              disabled={busy}
                            >
                              <Archive size={15} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>;
                  })}
                </tbody>
              </table>
            </div>
          )}
        </AdminResults>
      </div>
      {bulkOpen && <ProductBulkEditor ids={[...selected.keys()]} categories={categories.data || []}
        onClose={() => setBulkOpen(false)}
        onApplied={count => finishBulk(`تغییرات ${money(count)} محصول ذخیره شد`)} />}
      {bulkConfirm && <Confirm
        title={`${bulkConfirm === 'delete' ? 'حذف دائمی' : 'بایگانی'} ${money(selected.size)} محصول`}
        text={bulkConfirm === 'delete'
          ? 'محصولات انتخاب‌شده برای همیشه حذف می‌شوند. تصاویر آپلودشده‌ای که جای دیگری استفاده نمی‌شوند هم پاک می‌شوند.'
          : 'محصولات انتخاب‌شده از فروشگاه پنهان می‌شوند و می‌توانی بعداً دوباره فعالشان کنی.'}
        busy={busy}
        onClose={() => setBulkConfirm(null)}
        onConfirm={() => void applyBulkAction(bulkConfirm)}
      />}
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
              selectProducts([archive], false);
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
