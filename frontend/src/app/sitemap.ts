import type { MetadataRoute } from 'next';
import { serverApi } from '@/lib/server';
import type { PageData } from '@/lib/types';
export const dynamic = 'force-dynamic';
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = process.env.APP_ORIGIN?.split(',')[0]?.trim() || 'http://localhost:3100';
  const first = await serverApi<PageData>('/products?limit=100');
  const products = [...first.items];
  for (let page = 2; page <= first.pages; page++) products.push(...(await serverApi<PageData>(`/products?limit=100&page=${page}`)).items);
  return [{ url: origin, changeFrequency: 'daily', priority: 1 }, { url: origin + '/shop', changeFrequency: 'daily', priority: .9 },
    ...['about','contact','guide','faq','policies'].map(path => ({ url: `${origin}/${path}`, changeFrequency: 'monthly' as const, priority: .5 })),
    ...products.map(p => ({ url: origin + '/product/' + encodeURIComponent(p.slug), changeFrequency: 'weekly' as const, priority: .7 }))];
}
