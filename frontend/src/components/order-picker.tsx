'use client';
import { useEffect, useState } from 'react';
import type { Order, OrderPage } from '@/lib/types';
import { date } from '@/lib/types';
import { useStore } from './providers';
import { ErrorState, Pagination, useLoad } from './ui';

export function OrderPicker({ value, required, onChange }: { value: string; required: boolean; onChange: (id: string) => void }) {
  const { user } = useStore();
  const [search, setSearch] = useState(''), [query, setQuery] = useState(''), [page, setPage] = useState(1);
  const term = search.trim();
  useEffect(() => {
    if (term === query) return;
    const timer = window.setTimeout(() => {
      setQuery(term);
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [term, query]);
  const orders = useLoad<OrderPage>(user ? `/orders?page=${page}&limit=10&q=${encodeURIComponent(query)}` : null);
  const items = orders.data?.items || [];
  const selected = useLoad<Order>(user && value && !items.some(o => o.id === value) ? '/orders/' + encodeURIComponent(value) : null);
  const choices = selected.data && !items.some(o => o.id === selected.data?.id) ? [selected.data, ...items] : items;
  return <div className="order-picker">
    <label>جستجوی سفارش مرتبط<input
      value={search}
      maxLength={100}
      placeholder="شماره سفارش یا کد مرسوله"
      onChange={e => setSearch(e.target.value)}
      onKeyDown={e => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.preventDefault();
      }}
    /></label>
    <label>سفارش مرتبط<select value={value} required={required} onChange={e => onChange(e.target.value)}><option value="">{required ? 'انتخاب سفارش' : 'بدون سفارش'}</option>{value && !choices.some(o => o.id === value) && <option value={value}>{selected.error ? 'سفارش در دسترس نیست' : 'در حال دریافت سفارش…'}</option>}{choices.map(o => <option value={o.id} key={o.id}>{o.number} — {date(o.created_at)}</option>)}</select></label>
    {orders.loading && <small role="status">در حال دریافت سفارش‌ها…</small>}
    {!orders.loading && !orders.error && !items.length && <small>سفارشی مطابق جستجو پیدا نشد.</small>}
    {(orders.error || selected.error) && <ErrorState message={orders.error || selected.error} retry={() => { orders.refresh(); selected.refresh(); }} />}
    {!orders.loading && orders.data && <Pagination {...orders.data} onChange={setPage} />}
  </div>;
}
