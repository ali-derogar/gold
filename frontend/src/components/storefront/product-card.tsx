'use client';
import { useStore } from '@/components/providers';
import { Price } from '@/components/ui';
import type { Category, Product } from '@/lib/types';
import { categoryLabel, grams, money } from '@/lib/types';
import { ArrowUpLeft, Heart, ShoppingBag, X } from 'lucide-react';
import Link from 'next/link';
import { useId, useState } from 'react';
import { MediaImage } from './media-image';
import { GalleryDialog } from './gallery-dialog';
import { PurchaseOptions } from './purchase-options';

const productImageSizes = '(max-width: 1099px) 50vw, 330px';

export function ProductCard({ p, categories = [] }: { p: Product; categories?: Category[] }) {
  const { wishlist, wishlistLoading, toggleWish } = useStore();
  const titleId = useId();
  const [quickView, setQuickView] = useState(false);
  const [preview, setPreview] = useState(false);
  const [readyPreview, setReadyPreview] = useState<string>();
  const alternate = p.images[1];
  const lowest = [...p.variants].sort((a, b) => a.price - b.price)[0];
  const available = p.variants.reduce((sum, variant) => sum + variant.stock, 0);
  const discount = lowest?.compare_price && lowest.compare_price > lowest.price
    ? Math.round((1 - lowest.price / lowest.compare_price) * 100) : 0;
  const minWeight = p.variants.length ? Math.min(...p.variants.map(item => item.weight_mg)) : 0;
  const maxWeight = p.variants.length ? Math.max(...p.variants.map(item => item.weight_mg)) : 0;
  const href = '/product/' + encodeURIComponent(p.slug);
  return <article className="product-card" onPointerEnter={event => { if (alternate && event.pointerType === 'mouse') setPreview(true); }} onFocus={event => { if (alternate && event.target.matches(':focus-visible')) setPreview(true); }}>
    <div className="product-visual">
      <Link href={href} tabIndex={-1} aria-hidden="true">
        <MediaImage className="product-img" src={p.images[0] || '/placeholder.svg'} alt="" loading="lazy" width={600} height={750} sizes={productImageSizes} />
        {preview && alternate && <MediaImage className="product-img hover-img" src={alternate} alt="" loading="eager" width={600} height={750} sizes={productImageSizes} data-loaded={readyPreview === alternate} onLoad={() => setReadyPreview(alternate)} />}
      </Link>
      {discount > 0 && <span className="sale-badge">{money(discount)}٪ تخفیف</span>}
      {!available && <span className="product-stock-badge">ناموجود</span>}
      <button type="button" className={`wish-button ${wishlist.includes(p.id) ? 'selected' : ''}`} aria-label={wishlist.includes(p.id) ? 'حذف از علاقه‌مندی' : 'افزودن به علاقه‌مندی'} aria-pressed={wishlist.includes(p.id)} disabled={wishlistLoading} onClick={() => toggleWish(p)}>
        <Heart size={18} fill={wishlist.includes(p.id) ? 'currentColor' : 'none'} strokeWidth={1.7} />
      </button>
    </div>
    <div className="product-meta">
      <div className="product-category"><span>{categoryLabel(categories, p.category_id).split(' / ').at(-1) || 'زیورآلات'}</span></div>
      <h3><Link href={href}>{p.name}</Link></h3>
      {lowest ? <>{p.variants.length > 1 && <div className="product-card-price-caption">شروع قیمت از</div>}<Price value={lowest.price} compare={lowest.compare_price} />
        <small className="product-card-spec">{minWeight === maxWeight ? grams(minWeight) : `${grams(minWeight)} تا ${grams(maxWeight)}`} گرم{p.variants.length > 1 ? ` · ${money(p.variants.length)} گزینه` : ` · ${money(lowest.karat)} عیار`}</small></>
        : <small className="muted">گزینه‌ای برای فروش ثبت نشده است</small>}
      {available
        ? <button type="button" className="quick-buy gallery-quick-buy" aria-haspopup="dialog" onClick={() => setQuickView(true)}>
            انتخاب و خرید <ShoppingBag size={16} />
          </button>
        : <Link className="quick-buy" href={href}>مشاهدهٔ محصول<ArrowUpLeft size={17} /></Link>}
    </div>
    {quickView && <GalleryDialog className="gallery-preview" titleId={titleId} close={() => setQuickView(false)}>
      <div className="gallery-preview-layout">
        <MediaImage className="gallery-preview-image" src={p.images[0] || '/placeholder.svg'} alt={p.name}
          width={600} height={650} sizes="(max-width: 680px) 100vw, 360px" />
        <div className="gallery-preview-content">
          <header>
            <h2 id={titleId}>{p.name}</h2>
            <button type="button" className="icon-button" aria-label="بستن" onClick={() => setQuickView(false)}><X size={20} /></button>
          </header>
          <PurchaseOptions product={p} />
          <Link className="atelier-section-link" href={href}>تصاویر و جزئیات محصول <ArrowUpLeft size={17} /></Link>
        </div>
      </div>
    </GalleryDialog>}
  </article>;
}
