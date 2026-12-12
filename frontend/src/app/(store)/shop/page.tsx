import { Shop } from '@/components/storefront/shop';
import { serverApi } from '@/lib/server';
import { digits, type Category, type PageData } from '@/lib/types';

export const metadata = { title: 'زیورآلات طلا' };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const filters: Record<string, string> = {};
  for (const key of ['q', 'category', 'karat', 'min_price', 'max_price', 'sort', 'in_stock', 'sale', 'page']) {
    const value = params[key];
    if (typeof value !== 'string' || !value.trim()) continue;
    filters[key] = ['karat', 'min_price', 'max_price', 'page'].includes(key) ? digits(value).trim().replace(/[٬,.\s]/g, '') : value.trim();
  }
  const [categories, facets, data] = await Promise.all([
    serverApi<Category[]>('/categories/tree').catch(() => []),
    serverApi<{ karats: number[] }>('/catalogue/filters').catch(() => ({ karats: [] })),
    serverApi<PageData>('/products?' + new URLSearchParams(filters)).catch(() => null),
  ]);
  return <Shop key={JSON.stringify(filters)} categories={categories} karats={facets.karats} data={data} filters={filters} />;
}
