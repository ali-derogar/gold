import { Home, HomeArrivals } from '@/components/storefront/home';
import { DiscountSlideshow } from '@/components/storefront/slideshow';
import { serverApi } from '@/lib/server';
import type { Category, PageData, Store } from '@/lib/types';
import { Suspense } from 'react';

const emptyPage: PageData = { items: [], total: 0, page: 1, pages: 0 };

async function Arrivals({ store, categories }: { store: Store; categories: Category[] }) {
  const data = await serverApi<PageData>('/products?sort=newest&limit=8').catch(() => emptyPage);
  return <HomeArrivals store={store} categories={categories} products={data.items} />;
}

async function Sale({ store, categories }: { store: Store; categories: Category[] }) {
  const sale = await serverApi<PageData>('/products?sale=true&sort=discount-desc&limit=8').catch(() => emptyPage);
  return <DiscountSlideshow products={sale.items} categories={categories} store={store} />;
}

export default async function Page() {
  const [store, categories] = await Promise.all([
    serverApi<Store>('/store'),
    serverApi<Category[]>('/categories/tree').catch(() => []),
  ]);
  return (
    <Home
      store={store}
      categories={categories}
      arrivals={
        <Suspense fallback={null}><Arrivals store={store} categories={categories} /></Suspense>
      }
      sale={
        <Suspense fallback={null}><Sale store={store} categories={categories} /></Suspense>
      }
    />
  );
}
