'use client';
import { useStore } from '@/components/providers';
import { ProductReviews } from '@/components/reviews';
import { Breadcrumb } from '@/components/ui';
import type { Category, Product } from '@/lib/types';
import { categoryLabel, money } from '@/lib/types';
import { ArrowLeft, ChevronLeft, ChevronRight, Heart, ShieldCheck, Truck, X, ZoomIn } from 'lucide-react';
import Link from 'next/link';
import { useId, useState } from 'react';
import { MediaImage } from './media-image';
import { ProductCard } from './product-card';
import { PurchaseOptions } from './purchase-options';
import { GalleryDialog } from './gallery-dialog';

export function ProductDetails({ p, categories, related, storeName = 'گالری زرین' }: { p: Product; categories: Category[]; related: Product[]; storeName?: string }) {
  const zoomTitle = useId();
  const [imageIndex, setImage] = useState(0);
  const [zoom, setZoom] = useState(false);
  const { wishlist, wishlistLoading, toggleWish } = useStore();
  const image = p.images[imageIndex] || p.images[0] || '/placeholder.svg';
  const activeImageIndex = p.images[imageIndex] ? imageIndex : 0;
  const relatedProducts = related.filter(product => product.id !== p.id).slice(0, 4);
  const goImage = (step: number) => setImage((activeImageIndex + step + p.images.length) % p.images.length);
  return <main className="product-page zarrin-product-page">
    <PurchaseOptions key={p.id} product={p} showcase={{
      heading: <>
        <span className="zarrin-signature">{storeName}</span>
        <h1>{p.name}</h1>
        <div className="zarrin-product-divider" aria-hidden="true"><span className="zarrin-petal" /></div>
      </>,
      gallery: <section className="product-gallery zarrin-product-gallery" aria-label="تصاویر محصول">
        <div className="main-photo">
          <button type="button" className="product-zoom-target" aria-label="بزرگ‌نمایی تصویر محصول" onClick={() => setZoom(true)}>
            <MediaImage src={image} alt={p.name} width={900} height={900} sizes="(max-width: 760px) 100vw, 56vw" loading="eager" fetchPriority="high" />
            <span className="atelier-zoom-mark" aria-hidden="true"><ZoomIn size={19} /></span>
          </button>
          <button type="button" className="icon-button zarrin-product-wish" onClick={() => toggleWish(p)} aria-label={wishlist.includes(p.id) ? 'حذف از علاقه‌مندی' : 'افزودن به علاقه‌مندی'} aria-pressed={wishlist.includes(p.id)} disabled={wishlistLoading}><Heart size={21} fill={wishlist.includes(p.id) ? 'currentColor' : 'none'} /></button>
          {p.images.length > 1 && <><button type="button" className="gallery-prev icon-button" onClick={() => goImage(-1)} aria-label="تصویر قبلی"><ChevronRight /></button><button type="button" className="gallery-next icon-button" onClick={() => goImage(1)} aria-label="تصویر بعدی"><ChevronLeft /></button></>}
          {p.images.length > 0 && <span className="photo-counter" dir="ltr">{activeImageIndex + 1} / {p.images.length}</span>}
        </div>
        {p.images.length > 1 && <div className="thumbnails">{p.images.map((src, index) => <button type="button" key={`${src}-${index}`} className={activeImageIndex === index ? 'selected' : ''} aria-pressed={activeImageIndex === index} onClick={() => setImage(index)} aria-label={`تصویر ${index + 1}`}><MediaImage src={src} alt="" width={80} height={80} sizes="80px" loading="lazy" /></button>)}</div>}
      </section>,
    }} />
    <div className="container zarrin-product-content">
      <Breadcrumb current={p.name} />
      <section className="product-info zarrin-product-description" aria-label="جزئیات محصول">
        <Link className="text-link" href={'/shop?category=' + encodeURIComponent(p.category_id)}>{categoryLabel(categories, p.category_id) || 'زیورآلات'} <ArrowLeft size={16} /></Link>
        <span className="sku">کد محصول: {p.sku}</span>
        <p className="product-description">{p.description}</p>
        <div className="product-perks"><span><Truck size={18} />ارسال به سراسر ایران</span><span><ShieldCheck size={18} />پرداخت امن</span></div>
        <details className="product-accordion"><summary>مشخصات و نگهداری <span>＋</span></summary><p>وزن درج‌شده مربوط به همین ترکیب انتخابی است. برای نگهداری بهتر، از تماس زیورآلات با مواد شوینده و عطر جلوگیری کنید. رنگ تصویر ممکن است با توجه به نمایشگر کمی متفاوت باشد.</p></details>
        <details className="product-accordion"><summary>ارسال و پیگیری سفارش <span>＋</span></summary><p>هزینهٔ ارسال در سبد محاسبه می‌شود. پس از ارسال، کد مرسوله در جزئیات سفارش نمایش داده می‌شود.</p><Link className="text-link" href="/policies">مطالعهٔ قوانین <ArrowLeft size={15} /></Link></details>
      </section>
      <ProductReviews productId={p.id} />
      {relatedProducts.length > 0 && <section className="related"><h2 className="zarrin-lined-heading">محصولات مشابه</h2><div className="products-grid">{relatedProducts.map(product => <ProductCard p={product} categories={categories} key={product.id} />)}</div></section>}
    </div>
    {zoom && <GalleryDialog className="gallery-zoom" titleId={zoomTitle} close={() => setZoom(false)}>
      <div className="gallery-zoom-content">
        <header><h2 id={zoomTitle}>{p.name}</h2><button type="button" className="icon-button" onClick={() => setZoom(false)} aria-label="بستن"><X /></button></header>
        <img src={image} alt={p.name} />
        {p.images.length > 1 && <div className="zoom-navigation">
          <button type="button" className="icon-button" onClick={() => goImage(-1)} aria-label="تصویر قبلی"><ChevronRight /></button>
          <span>{money(activeImageIndex + 1)} / {money(p.images.length)}</span>
          <button type="button" className="icon-button" onClick={() => goImage(1)} aria-label="تصویر بعدی"><ChevronLeft /></button>
        </div>}
      </div>
    </GalleryDialog>}
  </main>;
}
