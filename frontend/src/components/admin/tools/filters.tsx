'use client';
import { JalaliDate } from '@/components/jalali-date';
import { MoneyInput } from '@/components/money-input';
import { ErrorState, Loading, Pagination, useLoad } from '@/components/ui';
import { addDays, iranToday, jalaliText } from '@/lib/jalali';
import { money, type Paginated } from '@/lib/types';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

import type { AdminQuery } from './query';

export type Filter = {
  key: string;
  label: string;
  options?: Record<string, string>;
  amount?: boolean;
};
export const chronological = { newest: 'جدیدترین', oldest: 'قدیمی‌ترین' };
const linkFilters: Record<string, { label: string; text: string }> = {
  product_id: { label: 'محصول', text: 'محصول انتخاب‌شده' },
  customer_id: { label: 'مشتری', text: 'مشتری انتخاب‌شده' },
};
export function AmountFilter({
  label,
  value,
  change,
}: {
  label: string;
  value: string;
  change: (v: string) => void;
}) {
  return (
    <label>
      {label}
      <MoneyInput value={value} maxDigits={12} onValueChange={change} />
    </label>
  );
}
export function AdminFilters({
  state,
  fields = [],
  sorts = chronological,
  dateLabel,
  placeholder = 'جستجو…',
  extra,
}: {
  state: AdminQuery;
  fields?: Filter[];
  sorts?: Record<string, string>;
  dateLabel?: string;
  placeholder?: string;
  extra?: ReactNode;
}) {
  const { values: v, update } = state;
  const [expanded, setExpanded] = useState(true);
  useEffect(() => setExpanded(window.innerWidth >= 768), []);
  const active = Object.entries(v).filter(
    ([k, value]) =>
      value &&
      (fields.some((f) => f.key === k) ||
        ['q', 'date_from', 'date_to'].includes(k) || Object.hasOwn(linkFilters, k) ||
        (k === 'sort' && value !== state.defaults[k])),
  );
  return (
    <div className="admin-filter-panel">
      <div className="admin-filter-primary">
        <label className="admin-search">
          <Search size={17} />
          <input
            value={state.search}
            maxLength={100}
            aria-label={placeholder}
            placeholder={placeholder}
            onChange={(e) => state.setSearch(e.target.value)}
          />
          {state.search && (
            <button
              type="button"
              className="icon-button"
              aria-label="پاک‌کردن جستجو"
              onClick={() => update({ q: '' })}
            >
              <X size={15} />
            </button>
          )}
        </label>
        <label className="admin-sort">
          مرتب‌سازی
          <select
            value={v.sort || Object.keys(sorts)[0]}
            onChange={(e) => update({ sort: e.target.value })}
          >
            {Object.entries(sorts).map(([id, title]) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        </label>
      </div>
      <details
        className="admin-filter-details"
        open={expanded}
        onToggle={(e) => setExpanded(e.currentTarget.open)}
      >
        <summary>
          <SlidersHorizontal size={16} />
          فیلترها{' '}
          {active.length > 0 && <span className="filter-count">{money(active.length)}</span>}
        </summary>
        <div className="admin-filter-fields">
          {fields.map((f) =>
            f.amount ? (
              <AmountFilter
                key={f.key}
                label={f.label}
                value={v[f.key] || ''}
                change={(value) => update({ [f.key]: value })}
              />
            ) : (
              <label key={f.key}>
                {f.label}
                <select
                  value={v[f.key] || ''}
                  onChange={(e) => update({ [f.key]: e.target.value })}
                >
                  <option value="">همه</option>
                  {Object.entries(f.options || {}).map(([id, title]) => (
                    <option key={id} value={id}>
                      {title}
                    </option>
                  ))}
                </select>
              </label>
            ),
          )}
          {dateLabel && (
            <>
              <JalaliDate
                label={'از ' + dateLabel}
                value={v.date_from || ''}
                onChange={(date_from) => update({ date_from })}
              />
              <JalaliDate
                label={'تا ' + dateLabel}
                value={v.date_to || ''}
                onChange={(date_to) => update({ date_to })}
              />
              <div className="admin-date-presets">
                {[1, 7, 30].map((days) => (
                  <button
                    className="btn outline small"
                    type="button"
                    key={days}
                    onClick={() =>
                      update({ date_from: addDays(iranToday(), 1 - days), date_to: iranToday() })
                    }
                  >
                    {days === 1 ? 'امروز' : money(days) + ' روز اخیر'}
                  </button>
                ))}
              </div>
            </>
          )}
          {extra}
        </div>
      </details>
      {state.rangeError && (
        <p className="error-inline" role="alert">
          {state.rangeError}
        </p>
      )}
      {active.length > 0 && (
        <div className="active-filters">
          {active.map(([key, value]) => {
            const f = fields.find((f) => f.key === key);
            const label =
              key === 'q'
                ? 'جستجو'
                : key === 'sort'
                  ? 'ترتیب'
                  : key === 'date_from'
                    ? 'از تاریخ'
                    : key === 'date_to'
                      ? 'تا تاریخ'
                      : linkFilters[key]?.label || f?.label || key;
            const text = key.startsWith('date_')
              ? jalaliText(value)
              : key === 'sort'
                ? sorts[value]
                : f?.options?.[value] || linkFilters[key]?.text || value;
            return (
              <button
                type="button"
                key={key}
                aria-label={'حذف فیلتر ' + label}
                onClick={() => update({ [key]: key === 'sort' ? state.defaults[key] || '' : '' })}
              >
                {label}: {text}
                <X size={12} />
              </button>
            );
          })}
          <button type="button" className="clear-filters" onClick={state.reset}>
            پاک‌کردن فیلترها
          </button>
        </div>
      )}
    </div>
  );
}
export function AdminResults<T>({
  load,
  state,
  children,
  empty = 'هنوز رکوردی ثبت نشده است.',
  keepResultsOnRefresh = false,
}: {
  load: ReturnType<typeof useLoad<Paginated<T>>>;
  state: AdminQuery;
  children: (items: T[]) => ReactNode;
  empty?: string;
  keepResultsOnRefresh?: boolean;
}) {
  if (state.rangeError) return null;
  const showPrevious = keepResultsOnRefresh && load.data;
  if (load.loading && !showPrevious) return <Loading />;
  if (load.error && !showPrevious) return <ErrorState message={load.error} retry={load.refresh} />;
  const data = load.data,
    filtered = Object.entries(state.values).some(
      ([k, v]) =>
        !['page', 'limit', 'sort', 'returnTo', 'ticket', 'message'].includes(k) &&
        v &&
        (v !== state.defaults[k] || k === 'status'),
    );
  return (
    <>
      {load.error && (
        <div className="system-stale-banner" role="status">
          به‌روزرسانی فهرست انجام نشد. آخرین نتایج نمایش داده می‌شوند.
          <button type="button" className="btn outline small" onClick={load.refresh} disabled={load.loading}>تلاش دوباره</button>
        </div>
      )}
      <div className="admin-results-heading">
        <span aria-live="polite">{money(data?.total || 0)} نتیجه</span>
        <label>
          تعداد در صفحه
          <select
            value={state.values.limit}
            onChange={(e) => state.update({ limit: e.target.value })}
          >
            {[20, 50, 100].map((n) => (
              <option key={n} value={n}>
                {money(n)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {data?.items?.length ? (
        children(data.items)
      ) : (
        <div className="admin-empty">
          <Search size={30} />
          <h3>{filtered ? 'نتیجه‌ای مطابق فیلترها پیدا نشد' : empty}</h3>
          {filtered && (
            <button type="button" className="btn outline small" onClick={state.reset}>
              پاک‌کردن فیلترها
            </button>
          )}
        </div>
      )}
      {data && <Pagination {...data} onChange={(page) => state.update({ page: String(page) })} />}
    </>
  );
}
