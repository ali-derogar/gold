import { Home } from '@/components/storefront/home';
import { serverApi } from '@/lib/server';
import type { Category, PageData, Store } from '@/lib/types';

const empty: PageData = { items: [], total: 0, page: 1, pages: 0 };

export default async function Page() {
  const [store, categories, selected, latest, sale] = await Promise.all([
    serverApi<Store>('/store'),
    serverApi<Category[]>('/categories/tree').catch(() => []),
    serverApi<PageData>('/products?featured=true&limit=4').catch(() => empty),
    serverApi<PageData>('/products?limit=4').catch(() => empty),
    serverApi<PageData>('/products?sale=true&sort=discount-desc&limit=4').catch(() => empty),
  ]);
  return <Home store={store} categories={categories} latest={selected.items.length ? selected : latest} sale={sale} />;
}
