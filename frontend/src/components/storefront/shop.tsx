'use client';
import { MoneyInput } from '@/components/money-input';
import { Breadcrumb, Empty, ErrorState, useLoad } from '@/components/ui';
import { catalogueQuery } from '@/lib/catalogue-query';
import type { Category, PageData } from '@/lib/types';
import { categoryLabel, digits, flattenCategories, grams, money } from '@/lib/types';
import { ArrowLeft, ArrowRight, ArrowUpLeft, LayoutGrid, List, Search, SlidersHorizontal, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, useTransition, type FormEvent } from 'react';
import { ProductCard } from './product-card';

type Facets = { karats: number[]; sizes: string[]; weights_mg: number[] };
const integer = (value: string | null) => digits(value || '').replace(/\D/g, '').slice(0, 10);
const decimal = (value: string | null) => digits(value || '').replace(/[^0-9.]/g, '').slice(0, 9);

export function Shop({ categories, serverProducts }: { categories: Category[]; serverProducts?: PageData }) {
  const params = useSearchParams(), router = useRouter(), queryString = catalogueQuery(params);
  const category = params.get('category') || '', q = params.get('q') || '';
  const [search, setSearch] = useState(q), [filterOpen, setFilterOpen] = useState(false), [pending, startTransition] = useTransition();
  const [categoryDraft, setCategoryDraft] = useState(category), [size, setSize] = useState(params.get('size') || ''), [karat, setKarat] = useState(params.get('karat') || '');
  const [min, setMin] = useState(integer(params.get('min_price'))), [max, setMax] = useState(integer(params.get('max_price')));
  const [weightMin, setWeightMin] = useState(decimal(params.get('weight_min_mg') ? String(Number(params.get('weight_min_mg')) / 1000) : null));
  const [weightMax, setWeightMax] = useState(decimal(params.get('weight_max_mg') ? String(Number(params.get('weight_max_mg')) / 1000) : null));
  const [inStock, setInStock] = useState(params.get('in_stock') === 'true'), [sale, setSale] = useState(params.get('sale') === 'true');
  const [filterError, setFilterError] = useState('');
  const [view, setView] = useState<'gallery' | 'list'>('gallery');
  const facets = useLoad<Facets>('/catalogue/filters');
  const results = useLoad<PageData>(serverProducts ? null : '/products?' + queryString);
  const data = serverProducts ?? results.data;
  const allCategories = flattenCategories(categories), selected = allCategories.find(item => item.id === category);
  const selectedParent = selected?.parent_id ? allCategories.find(item => item.id === selected.parent_id) : undefined;
  const visibleCategories = selected?.children?.length ? selected.children : selectedParent?.children || categories;
  const featured = params.get('featured') === 'true';
  const title = q ? `نتایج «${q}»` : params.get('sale') === 'true' ? 'پیشنهادهای ویژه' : selected?.name || (featured ? 'منتخب‌های زرین' : 'زیورآلات');
  const shopHref = (values: Record<string, string>) => {
    const next = new URLSearchParams(queryString);
    Object.entries(values).forEach(([key, value]) => value ? next.set(key, value) : next.delete(key));
    if (!('page' in values)) next.delete('page');
    return '/shop' + (next.size ? '?' + next.toString() : '');
  };
  const update = (values: Record<string, string>) => {
    startTransition(() => router.push(shopHref(values), { scroll: 'page' in values }));
  };
  const syncDraft = () => {
    setCategoryDraft(category); setSize(params.get('size') || ''); setKarat(params.get('karat') || '');
    setMin(integer(params.get('min_price'))); setMax(integer(params.get('max_price')));
    setWeightMin(decimal(params.get('weight_min_mg') ? String(Number(params.get('weight_min_mg')) / 1000) : null));
    setWeightMax(decimal(params.get('weight_max_mg') ? String(Number(params.get('weight_max_mg')) / 1000) : null));
    setInStock(params.get('in_stock') === 'true'); setSale(params.get('sale') === 'true'); setFilterError('');
  };
  useEffect(() => { syncDraft(); setSearch(params.get('q') || ''); setFilterOpen(false); }, [queryString]);
  const apply = (event: FormEvent) => {
    event.preventDefault();
    const minWeightMg = weightMin ? Math.round(Number(weightMin) * 1000) : 0, maxWeightMg = weightMax ? Math.round(Number(weightMax) * 1000) : 0;
    if (min && max && Number(min) > Number(max)) return setFilterError('حداقل قیمت نباید بیشتر از حداکثر باشد');
    if (minWeightMg && maxWeightMg && minWeightMg > maxWeightMg) return setFilterError('حداقل وزن نباید بیشتر از حداکثر باشد');
    setFilterError('');
    update({ category: categoryDraft, size, karat, min_price: min, max_price: max, weight_min_mg: minWeightMg ? String(minWeightMg) : '', weight_max_mg: maxWeightMg ? String(maxWeightMg) : '', in_stock: inStock ? 'true' : '', sale: sale ? 'true' : '' });
  };
  const clear = () => { setSearch(''); update({ q: '', category: '', size: '', karat: '', min_price: '', max_price: '', weight_min_mg: '', weight_max_mg: '', in_stock: '', sale: '', featured: '' }); };
  const chips: { key: string; label: string; clear: Record<string, string> }[] = [
    ...(q ? [{ key: 'q', label: q, clear: { q: '' } }] : []),
    ...(category ? [{ key: 'category', label: categoryLabel(categories, category), clear: { category: '' } }] : []),
    ...(params.get('size') ? [{ key: 'size', label: `سایز ${params.get('size')}`, clear: { size: '' } }] : []),
    ...(params.get('karat') ? [{ key: 'karat', label: `${params.get('karat')} عیار`, clear: { karat: '' } }] : []),
    ...([['min_price', 'max_price', 'قیمت', 'تومان', 1], ['weight_min_mg', 'weight_max_mg', 'وزن', 'گرم', 1000]] as const).flatMap(([from, to, label, unit, scale]) => {
      const low = params.get(from), high = params.get(to);
      if (!low && !high) return [];
      const range = [low ? `از ${scale === 1 ? money(Number(low)) : grams(Number(low))}` : '', high ? `تا ${scale === 1 ? money(Number(high)) : grams(Number(high))}` : ''].filter(Boolean).join(' ');
      return [{ key: from, label: `${label} ${range} ${unit}`, clear: { [from]: '', [to]: '' } }];
    }),
    ...(params.get('in_stock') === 'true' ? [{ key: 'stock', label: 'موجود', clear: { in_stock: '' } }] : []),
    ...(params.get('sale') === 'true' ? [{ key: 'sale', label: 'تخفیف‌دار', clear: { sale: '' } }] : []),
    ...(featured ? [{ key: 'featured', label: 'منتخب‌ها', clear: { featured: '' } }] : []),
  ];
  return <main className="container catalogue jewelry-catalogue">
    <Breadcrumb current={title} />
    <header className="jewelry-catalogue-heading"><div><h1>{title}</h1></div><form className="jewelry-search" role="search" onSubmit={event => { event.preventDefault(); update({ q: search.trim() }); }}><Search size={18} /><input aria-label="جستجو در محصولات" placeholder="نام یا کد محصول" value={search} onChange={event => setSearch(event.target.value)} /><button type="submit" aria-label="جستجو"><ArrowUpLeft size={20} /></button></form></header>
    <nav className="jewelry-category-nav" aria-label="دسته‌بندی زیورآلات"><Link className={!category ? 'active' : ''} href={shopHref({ category: '' })} scroll={false}>همه</Link>{visibleCategories.map(item => <Link className={category === item.id ? 'active' : ''} key={item.id} href={shopHref({ category: item.id })} scroll={false}>{item.name}</Link>)}</nav>
    <div className="atelier-catalogue-grid">
    <section className={`jewelry-filter-panel${filterOpen ? ' open' : ''}`} aria-label="فیلتر محصولات"><div className="jewelry-filter-head"><div><SlidersHorizontal size={18} /><strong>فیلتر محصولات</strong></div><button type="button" className="jewelry-filter-toggle" aria-controls="catalogue-filters" aria-expanded={filterOpen} onClick={() => { if (!filterOpen) syncDraft(); setFilterOpen(value => !value); }}>{filterOpen ? 'بستن' : 'نمایش فیلترها'} <span>{filterOpen ? '−' : '+'}</span></button></div>
      <form id="catalogue-filters" className="jewelry-filter-form" onSubmit={apply}>
        <label>دسته‌بندی<select value={categoryDraft} onChange={event => setCategoryDraft(event.target.value)}><option value="">همهٔ دسته‌ها</option>{allCategories.map(item => <option key={item.id} value={item.id}>{categoryLabel(categories, item.id)}</option>)}</select></label>
        <label>سایز<select value={size} onChange={event => setSize(event.target.value)}><option value="">همهٔ سایزها</option>{(facets.data?.sizes || []).map(value => <option key={value} value={value}>{value}</option>)}</select></label>
        <label>عیار<select value={karat} onChange={event => setKarat(event.target.value)}><option value="">همهٔ عیارها</option>{(facets.data?.karats || []).map(value => <option key={value} value={value}>{money(value)} عیار</option>)}</select></label>
        <label>وزن از (گرم)<input inputMode="decimal" value={weightMin} onChange={event => setWeightMin(digits(event.target.value).replace(/[^0-9.]/g, ''))} placeholder="مثلاً ۲" /></label>
        <label>وزن تا (گرم)<input inputMode="decimal" value={weightMax} onChange={event => setWeightMax(digits(event.target.value).replace(/[^0-9.]/g, ''))} placeholder="مثلاً ۵" /></label>
        <div className="jewelry-filter-price"><span>قیمت (تومان)</span><MoneyInput maxDigits={10} value={min} onValueChange={setMin} placeholder="از" aria-label="حداقل قیمت" /><MoneyInput maxDigits={10} value={max} onValueChange={setMax} placeholder="تا" aria-label="حداکثر قیمت" /></div>
        <label className="inline-check"><input type="checkbox" checked={inStock} onChange={event => setInStock(event.target.checked)} />فقط موجودها</label><label className="inline-check"><input type="checkbox" checked={sale} onChange={event => setSale(event.target.checked)} />تخفیف‌دارها</label>
        {filterError && <p className="error-inline" role="alert">{filterError}</p>}<div className="jewelry-filter-actions"><button className="btn" type="submit">اعمال فیلتر <ArrowLeft size={16} /></button><button className="text-link" type="button" onClick={clear}>پاک کردن فیلترها</button></div>
      </form>
    </section>
    <section className="jewelry-results" data-view={view} aria-label="نتایج محصولات" aria-busy={results.loading || pending}>
      <div className="jewelry-results-toolbar">
        <strong aria-live="polite">{results.loading || pending ? 'در حال جستجو…' : `${money(data?.total || 0)} محصول`}</strong>
        <div className="gallery-shop-tools">
          <button type="button" className="gallery-available-toggle" aria-pressed={params.get('in_stock') === 'true'}
            onClick={() => update({ in_stock: params.get('in_stock') === 'true' ? '' : 'true' })}>فقط موجود</button>
          <label className="gallery-sort"><span>مرتب‌سازی</span>
            <select aria-label="مرتب‌سازی" value={params.get('sort') || 'newest'} onChange={event => update({ sort: event.target.value })}>
              <option value="newest">جدیدترین</option><option value="price-asc">ارزان‌ترین</option>
              <option value="price-desc">گران‌ترین</option><option value="name">نام محصول</option>
              <option value="discount-desc">بیشترین تخفیف</option>
            </select>
          </label>
          <div className="gallery-view-toggle" role="group" aria-label="نحوهٔ نمایش">
            <button type="button" aria-label="نمای شبکه‌ای" aria-pressed={view === 'gallery'} onClick={() => setView('gallery')}><LayoutGrid size={17} /></button>
            <button type="button" aria-label="نمای فهرست" aria-pressed={view === 'list'} onClick={() => setView('list')}><List size={19} /></button>
          </div>
        </div>
      </div>
      {!!chips.length && <div className="active-filters">{chips.map(chip => <button type="button" key={chip.key} onClick={() => update(chip.clear)}>{chip.label}<X size={14} /></button>)}<button type="button" className="clear-filters" onClick={clear}>پاک کردن همه</button></div>}
      {results.loading && !data ? <div className="products-grid">{Array.from({ length: 8 }).map((_, index) => <div className="product-skeleton" key={index}><div /><span /><span /></div>)}</div> : results.error ? <ErrorState message={results.error} retry={results.refresh} /> : data?.items.length ? <><div className="products-grid">{data.items.map(product => <ProductCard key={product.id} p={product} categories={categories} />)}</div>{data.pages > 1 && <nav className="pagination" aria-label="صفحه‌بندی"><button className="icon-button" disabled={data.page <= 1} onClick={() => update({ page: String(data.page - 1) })} aria-label="صفحهٔ قبل"><ArrowRight /></button><span>صفحهٔ {money(data.page)} از {money(data.pages)}</span><button className="icon-button" disabled={data.page >= data.pages} onClick={() => update({ page: String(data.page + 1) })} aria-label="صفحهٔ بعد"><ArrowLeft /></button></nav>}</> : <Empty title="محصولی پیدا نشد" text="فیلترها را تغییر دهید یا همهٔ محصولات را ببینید." action="دیدن همهٔ محصولات" href="/shop" />}
    </section>
    </div>
  </main>;
}
