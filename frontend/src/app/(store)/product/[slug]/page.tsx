import { cache } from 'react';
import { notFound } from 'next/navigation';
import { ProductDetails } from '@/components/storefront';
import { ServerApiError, serverApi } from '@/lib/server';
import type { Category, PageData, Product, Store } from '@/lib/types';
function productPath(slug: string) {
  // Next can pass percent-encoded dynamic segments for non-ASCII slugs.
  // Normalize once so the API receives a single encoded path segment.
  let decoded = slug;
  try { decoded = decodeURIComponent(slug); } catch { /* Encode malformed percent signs literally. */ }
  return '/products/' + encodeURIComponent(decoded);
}
const getProduct = cache(async (slug: string) => {
  const path = productPath(slug);
  try {
    return await serverApi<Product>(path + '?by=slug');
  } catch (error) {
    if (error instanceof ServerApiError && error.status === 404) {
      return serverApi<Product>(path + '?by=id');
    }
    throw error;
  }
});

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  try {
    const product = await getProduct(slug);
    return { title: product.name, description: product.description.slice(0, 155), openGraph: { images: product.images.slice(0, 1) } };
  } catch (error) {
    if (error instanceof ServerApiError && error.status === 404) return { title: 'محصول یافت نشد' };
    throw error;
  }
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  let product: Product;
  try {
    product = await getProduct(slug);
  } catch (error) {
    if (error instanceof ServerApiError && error.status === 404) notFound();
    throw error;
  }

  const [categories, related, store] = await Promise.all([
    serverApi<Category[]>('/categories/tree').catch(() => []),
    serverApi<PageData>(`/products?category=${encodeURIComponent(product.category_id)}&limit=5`).catch(() => ({ items: [], total: 0, page: 1, pages: 0 })),
    serverApi<Store>('/store'),
  ]);
  const variants = product.variants || [];
  const lowest = variants.length ? [...variants].sort((a, b) => a.price - b.price)[0] : undefined;
  const jsonLd = {
    '@context': 'https://schema.org', '@type': 'Product',
    name: product.name, image: product.images, sku: product.sku, description: product.description,
    ...(lowest && { offers: {
      '@type': 'AggregateOffer', priceCurrency: 'IRR', lowPrice: lowest.price * 10,
      highPrice: Math.max(...variants.map(variant => variant.price)) * 10,
      offerCount: variants.length,
      availability: variants.some(variant => variant.stock > 0) ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
    } }),
  };
  return <><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} /><ProductDetails key={product.id} p={product} categories={categories} related={related.items} storeName={store.name} /></>;
}
