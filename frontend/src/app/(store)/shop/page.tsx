import { Suspense } from 'react';
import { Shop } from '@/components/storefront/shop';
import { catalogueQuery } from '@/lib/catalogue-query';
import { serverApi } from '@/lib/server';
import type { Category, PageData } from '@/lib/types';
import { Loading } from '@/components/ui';

export const metadata = { title: 'محصولات' };

async function Catalogue({ searchParams }: Pick<PageProps<'/shop'>, 'searchParams'>) {
  const categoriesRequest = serverApi<Category[]>('/categories/tree').catch(() => []);
  const query = catalogueQuery(Object.entries(await searchParams));
  const [categories, serverProducts] = await Promise.all([
    categoriesRequest,
    serverApi<PageData>(`/products?${query}`).catch(() => undefined),
  ]);
  return <Shop categories={categories} serverProducts={serverProducts} />;
}

export default function Page({ searchParams }: PageProps<'/shop'>) {
  return (
    <Suspense fallback={<Loading />}>
      <Catalogue searchParams={searchParams} />
    </Suspense>
  );
}
