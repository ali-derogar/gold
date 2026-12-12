'use client';
import { useStore } from '@/components/providers';
import { ProductCard } from '@/components/storefront';
import { Breadcrumb, Empty, ErrorState, Loading } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { mapSettledConcurrent } from '@/lib/concurrency';
import type { Product } from '@/lib/types';
import { Heart } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export function Wishlist() {
  const { wishlist, cartReady } = useStore();
  const [products, setProducts] = useState<Product[]>([]),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const productCache = useRef(new Map<string, Product | null>()),
    cachedRevision = useRef(revision);
  const ids = wishlist.join(',');
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const productIds = ids ? ids.split(',') : [];
    if (cachedRevision.current !== revision) {
      productCache.current.clear();
      cachedRevision.current = revision;
    }
    const activeIds = new Set(productIds);
    for (const id of productCache.current.keys())
      if (!activeIds.has(id)) productCache.current.delete(id);
    const missingIds = productIds.filter((id) => !productCache.current.has(id));
    const showCached = () =>
      setProducts(
        productIds.flatMap((id) => {
          const product = productCache.current.get(id);
          return product ? [product] : [];
        }),
      );
    showCached();
    setLoading(missingIds.length > 0);
    setError('');
    mapSettledConcurrent(missingIds, 8, async (id) => {
      try {
        return await api<Product>('/products/' + encodeURIComponent(id), {
          signal: controller.signal,
        });
      } catch (reason) {
        if (reason instanceof ApiError && reason.status === 404) return null;
        throw reason;
      }
    })
      .then((results) => {
        if (!active) return;
        results.forEach((result, index) => {
          if (result.status === 'fulfilled')
            productCache.current.set(missingIds[index], result.value);
        });
        showCached();
        const failure = results.find((result) => result.status === 'rejected');
        if (failure?.status === 'rejected')
          setError(
            failure.reason instanceof Error && failure.reason.message
              ? failure.reason.message
              : 'دریافت بعضی از محصولات انجام نشد.',
          );
      })
      .catch(() => {
        if (active) setError('دریافت علاقه‌مندی‌ها انجام نشد.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [ids, revision]);

  const retry = () => setRevision((value) => value + 1);
  return (
    <main className="container page-content wishlist-page">
      <Breadcrumb current="علاقه‌مندی‌ها" />
      <header className="page-heading store-page-heading wishlist-masthead">
        <div>
          
          <h1>علاقه‌مندی‌ها</h1>
          <p>زیورآلاتی که برای بعد ذخیره کرده‌اید.</p>
        </div>
        
      </header>
      {!cartReady || (loading && !products.length) ? (
        <Loading />
      ) : error && !products.length ? (
        <ErrorState message={error} retry={retry} />
      ) : (
        <>
          {loading && (
            <div className="notice" role="status">
              در حال به‌روزرسانی علاقه‌مندی‌ها…
            </div>
          )}
          {error && (
            <div className="error-inline" role="alert">
              {error}{' '}
              <button type="button" className="text-link" onClick={retry}>
                تلاش دوباره
              </button>
            </div>
          )}
          {products.length ? (
            <div className="gold-products-grid">
              {products.map((p) => (
                <ProductCard p={p} key={p.id} />
              ))}
            </div>
          ) : (
            <Empty
              title="هنوز چیزی اینجا ذخیره نکردی"
              text="محصولاتی که دوست داری را با لمس قلب ذخیره کن."
              icon={<Heart size={40} strokeWidth={1} />}
            />
          )}
        </>
      )}
    </main>
  );
}
