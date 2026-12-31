'use client';

import { Loading, useLoad } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { categoryLabel, flattenCategories, money, type Category } from '@/lib/types';
import { useState, type FormEvent } from 'react';

type Changes = { category_id?: string; active?: boolean };
type Snapshot = { category_id: string; active: boolean };
type ProductPreview = {
  id: string; name: string; sku: string; revision: number | null; before: Snapshot; after: Snapshot;
};

const columns: { key: keyof Snapshot; label: string }[] = [
  { key: 'category_id', label: 'دسته‌بندی' },
  { key: 'active', label: 'وضعیت نمایش' },
];

export function ProductBulkEditor({ ids, categories, onClose, onApplied }: {
  ids: string[];
  categories: Category[];
  onClose: () => void;
  onApplied: (count: number) => void;
}) {
  const destinations = useLoad<Category[]>('/categories/tree');
  const [category, setCategory] = useState('');
  const [active, setActive] = useState('');
  const [preview, setPreview] = useState<{ rows: ProductPreview[]; changes: Changes } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const changes: Changes = {
    ...(category ? { category_id: category } : {}),
    ...(active ? { active: active === 'true' } : {}),
  };
  const shownColumns = columns.filter(({ key }) => preview && key in preview.changes);
  const changedRows = preview?.rows.filter(row => shownColumns.some(({ key }) => row.before[key] !== row.after[key])).length ?? 0;

  function display(values: Snapshot, key: keyof Snapshot) {
    if (key === 'category_id') return categoryLabel(categories, values.category_id) || values.category_id || '—';
    if (key === 'active') return values.active ? 'فعال' : 'بایگانی';
    return '—';
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    setBusy(true);
    setError('');
    try {
      if (!preview) {
        const rows = await api<ProductPreview[]>('/admin/products/bulk/preview', {
          method: 'POST', body: JSON.stringify({ product_ids: ids, changes }),
        });
        setPreview({ rows, changes });
        return;
      }
      const { updated } = await api<{ updated: number }>('/admin/products/bulk', {
        method: 'PUT', body: JSON.stringify({
          products: preview.rows.map(({ id, revision }) => ({ id, revision })), changes: preview.changes,
        }),
      });
      form.dispatchEvent(new Event('admin:saved', { bubbles: true }));
      onApplied(updated);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) setPreview(null);
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <div className="overlay">
    <form className="modal wide form-stack" role="dialog" aria-modal="true" aria-labelledby="bulk-products-heading" onSubmit={submit}>
      <div className="drawer-head">
        <h3 id="bulk-products-heading">ویرایش گروهی {money(ids.length)} محصول</h3>
        <button className="icon-button" type="button" onClick={onClose} disabled={busy} aria-label="بستن">×</button>
      </div>
      {preview ? <div className="table-wrap bulk-product-preview" tabIndex={0} role="region" aria-label="پیش‌نمایش تغییرات">
        <table className="data-table">
          <thead><tr><th>محصول</th>{shownColumns.map(({ key, label }) => <th key={key}>{label}</th>)}</tr></thead>
          <tbody>{preview.rows.map(row => <tr key={row.id}>
            <td>{row.name} <small className="muted" dir="ltr">{row.sku}</small></td>
            {shownColumns.map(({ key }) => <td key={key}>
              {row.before[key] === row.after[key] ? display(row.before, key) : <>
                <small className="muted bulk-previous-value">قبلی {display(row.before, key)}</small>
                <strong>جدید {display(row.after, key)}</strong>
              </>}
            </td>)}
          </tr>)}</tbody>
        </table>
      </div> : <fieldset className="admin-form-fields" disabled={busy}>
        <div className="form-grid">
          <label>دسته‌بندی جدید<select value={category} onChange={event => setCategory(event.target.value)} disabled={destinations.loading || !!destinations.error}>
            <option value="">بدون تغییر</option>
            {flattenCategories(destinations.data || []).map(item => <option value={item.id} key={item.id}>{categoryLabel(destinations.data || [], item.id)}</option>)}
          </select></label>
          <label>وضعیت نمایش<select value={active} onChange={event => setActive(event.target.value)}>
            <option value="">بدون تغییر</option><option value="true">فعال</option><option value="false">بایگانی</option>
          </select></label>
        </div>
        {destinations.loading && <Loading label="در حال دریافت دسته‌بندی‌ها…" />}
        {destinations.error && <p className="error-inline">دسته‌بندی‌ها دریافت نشدند. <button type="button" onClick={destinations.refresh}>تلاش دوباره</button></p>}
      </fieldset>}
      {error && <p className="error-inline" role="alert">{error}</p>}
      {preview && changedRows === 0 && <p className="admin-note">مقادیر انتخاب‌شده با اطلاعات فعلی یکسان‌اند.</p>}
      <div className="form-actions">
        <button className="btn" type="submit" disabled={busy || (preview ? changedRows === 0 : Object.keys(changes).length === 0)}>
          {busy ? 'در حال پردازش…' : preview ? `ثبت تغییرات ${money(changedRows)} محصول` : 'پیش‌نمایش تغییرات'}
        </button>
        {preview && <button className="btn outline" type="button" disabled={busy} onClick={() => { setError(''); setPreview(null); }}>بازگشت به ویرایش</button>}
        <button className="btn outline" type="button" disabled={busy} onClick={onClose}>انصراف</button>
      </div>
    </form>
  </div>;
}
