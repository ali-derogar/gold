'use client';

import { SlidersHorizontal } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { money } from '@/lib/types';

export function FilterPanel({ children, count }: { children: ReactNode; count: number }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <div className="gold-filter-panel">
    <button className="btn outline gold-filter-toggle" type="button" aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)}>
      <SlidersHorizontal size={17} /> فیلترها {count > 0 && <span>{money(count)}</span>}
    </button>
    <div id={id} className="gold-filter-fields" hidden={!open}>{children}</div>
  </div>;
}

export function QuickSort({ filters }: { filters: Record<string, string> }) {
  return <form action="/shop" className="gold-sort-form">
    {Object.entries(filters).map(([name, value]) => name !== 'sort' && name !== 'page'
      ? <input key={name} type="hidden" name={name} value={value} />
      : null)}
    <select name="sort" aria-label="مرتب‌سازی محصولات" defaultValue={filters.sort || 'newest'} onChange={event => event.currentTarget.form?.requestSubmit()}>
      <option value="newest">تازه‌ترین‌ها</option>
      <option value="price-asc">کمترین قیمت</option>
      <option value="price-desc">بیشترین قیمت</option>
      <option value="discount-desc">بیشترین تخفیف</option>
    </select>
  </form>;
}
