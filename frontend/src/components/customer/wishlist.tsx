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
  const { wishlist, wishlistLoading, wishlistError, refreshWishlist } = useStore();
  const [products, setProducts] = useState<Product[]>([]),
    [error, setError] = useState(''),
    [loadedIds, setLoadedIds] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const productCache = useRef(new Map<string, Product | null>()),
    cachedRevision = useRef(revision);
  const ids = wishlist.join(',');
  const loading = loadedIds !== ids;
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
    setLoadedIds(missingIds.length ? null : ids);
    setError('');
    mapSettledConcurrent(missingIds, 8, async (id) => {
      try {
        return await api<Product>('/products/' + encodeURIComponent(id) + '?by=id', {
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
        if (active) setLoadedIds(ids);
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
          <span className="eyebrow">SAVED FOR LATER / ZARRIN</span>
          <h1>انتخاب‌های دوست‌داشتنی تو</h1>
          <p>مدل‌هایی که برای بعد نگه داشته‌ای اینجا جمع می‌شوند.</p>
        </div>
        <span className="page-heading-stamp" dir="ltr">
          ZARRIN
          <br />
          SAVED
        </span>
      </header>
      {wishlistLoading || (loading && !products.length) ? (
        <Loading />
      ) : wishlistError ? (
        <ErrorState message={wishlistError} retry={refreshWishlist} />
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
            <div className="products-grid">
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
