import { notFound, redirect } from 'next/navigation';
import { ServerApiError, serverApi } from '@/lib/server';
import type { Product } from '@/lib/types';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let product: Pick<Product, 'id' | 'slug'>;
  try {
    product = await serverApi<Pick<Product, 'id' | 'slug'>>(`/products/${encodeURIComponent(id)}?by=id`);
  } catch (error) {
    if (error instanceof ServerApiError && error.status === 404) notFound();
    throw error;
  }
  if (product.id !== id) notFound();
  redirect('/product/' + encodeURIComponent(product.slug));
}
