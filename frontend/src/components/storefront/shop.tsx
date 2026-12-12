import { ArrowLeft, ArrowRight, Search, X } from 'lucide-react';
import Link from 'next/link';
import { Breadcrumb } from '@/components/ui';
import { categoryLabel, flattenCategories, money, type Category, type PageData } from '@/lib/types';
import { FilterPanel, QuickSort } from './filter-panel';
import { ProductCard } from './product-card';

export function Shop({ categories, data, karats, filters }: {
  categories: Category[]; data: PageData | null; karats: number[]; filters: Record<string, string>;
}) {
  const title = categoryLabel(categories, filters.category).split(' / ').at(-1) || (filters.sale ? 'پیشنهادهای گالری' : 'زیورآلات طلا');
  const resultLink = (changes: Record<string, string>) => {
    const params = new URLSearchParams({ ...filters, ...changes });
    for (const [key, value] of [...params]) if (!value) params.delete(key);
    return params.size ? `/shop?${params}` : '/shop';
  };
  const filterTags = [
    ['q', filters.q && `جست‌وجو «${filters.q}»`],
    ['karat', filters.karat && `${money(Number(filters.karat))} عیار`],
    ['min_price', filters.min_price && `از ${money(Number(filters.min_price))} تومان`],
    ['max_price', filters.max_price && `تا ${money(Number(filters.max_price))} تومان`],
    ['in_stock', filters.in_stock === 'true' && 'فقط موجودها'],
    ['sale', filters.sale === 'true' && 'دارای تخفیف'],
  ] as const;
  const activeTags = filterTags.filter(([, label]) => Boolean(label));
  const categoryRows = flattenCategories(categories);

  return <main className="container page-content gold-shop">
    <Breadcrumb current={title} />
    <header className="gold-catalogue-heading">
      <h1>{title}</h1>
      {data && <p>{money(data.total)} مدل</p>}
    </header>
    <nav className="gold-category-links" aria-label="دسته‌بندی زیورآلات">
      <Link href={resultLink({ category: '', page: '' })} aria-current={!filters.category ? 'page' : undefined}>همه</Link>
      {categories.map(category => <Link key={category.id} href={resultLink({ category: category.id, page: '' })} aria-current={filters.category === category.id ? 'page' : undefined}>{category.name}</Link>)}
    </nav>
    <div className="gold-catalogue-tools">
      <form action="/shop" className="gold-catalogue-search" role="search" aria-label="جست‌وجوی زیورآلات">
        {Object.entries(filters).map(([name, value]) => name !== 'q' && name !== 'page' ? <input key={name} type="hidden" name={name} value={value} /> : null)}
        <input aria-label="نام یا کد کالا" name="q" type="search" defaultValue={filters.q} placeholder="نام یا کد کالا" maxLength={100} />
        <button type="submit" aria-label="جست‌وجو"><Search size={19} /></button>
      </form>
      <QuickSort filters={filters} />
      <FilterPanel count={activeTags.filter(([key]) => key !== 'q').length}>
        <form action="/shop" className="gold-shop-filters" aria-label="فیلتر محصولات">
          {filters.q && <input type="hidden" name="q" value={filters.q} />}
          {filters.sort && <input type="hidden" name="sort" value={filters.sort} />}
          <label>دسته‌بندی<select name="category" defaultValue={filters.category ?? ''}>
            <option value="">همهٔ دسته‌ها</option>
            {categoryRows.map(category => <option key={category.id} value={category.id}>{categoryLabel(categories, category.id)}</option>)}
          </select></label>
          <label>عیار<select name="karat" defaultValue={filters.karat ?? ''}>
            <option value="">همهٔ عیارها</option>
            {karats.map(karat => <option key={karat} value={karat}>{money(karat)} عیار</option>)}
          </select></label>
          <label>از قیمت (تومان)<input name="min_price" inputMode="numeric" defaultValue={filters.min_price} /></label>
          <label>تا قیمت (تومان)<input name="max_price" inputMode="numeric" defaultValue={filters.max_price} /></label>
          <div className="gold-filter-checks">
            <label className="inline-check"><input name="in_stock" type="checkbox" value="true" defaultChecked={filters.in_stock === 'true'} /> فقط موجودها</label>
            <label className="inline-check"><input name="sale" type="checkbox" value="true" defaultChecked={filters.sale === 'true'} /> دارای تخفیف</label>
          </div>
          <button className="btn" type="submit">مشاهدهٔ نتایج <ArrowLeft size={17} /></button>
        </form>
      </FilterPanel>
    </div>
    {activeTags.length > 0 && <nav className="gold-active-filters" aria-label="فیلترهای فعال">
      {activeTags.map(([key, label]) => <Link key={key} aria-label={`حذف فیلتر ${label}`} href={resultLink({ [key]: '', page: '' })}>{label} <X size={15} /></Link>)}
      <Link className="gold-text-link" href={resultLink({ ...Object.fromEntries(filterTags.map(([key]) => [key, ''])), page: '' })}>پاک کردن فیلترها</Link>
    </nav>}
    <section className="gold-catalogue-results" aria-label="نتایج کاتالوگ">
      {data === null ? <div className="empty-state" role="alert"><h2>دریافت محصولات انجام نشد</h2><p>بازهٔ قیمت و اتصال را بررسی کنید.</p><Link href="/shop" className="btn">بازگشت به کاتالوگ</Link></div>
        : !data.items.length ? <div className="empty-state"><h2>محصولی پیدا نشد</h2><p>عبارت جست‌وجو یا فیلترها را تغییر دهید.</p><Link href="/shop" className="btn outline">همهٔ زیورآلات</Link></div>
          : <div className="gold-products-grid">{data.items.map(product => <ProductCard key={product.id} p={product} />)}</div>}
      {data && data.pages > 1 && <nav className="gold-pagination" aria-label="صفحات کاتالوگ">
        {data.page > 1 && <Link href={resultLink({ page: String(data.page - 1) })}><ArrowRight size={16} /> قبلی</Link>}
        <span>صفحهٔ {money(data.page)} از {money(data.pages)}</span>
        {data.page < data.pages && <Link href={resultLink({ page: String(data.page + 1) })}>بعدی <ArrowLeft size={16} /></Link>}
      </nav>}
    </section>
  </main>;
}
