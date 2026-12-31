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

export function ProductDetails({ p, categories, related }: { p: Product; categories: Category[]; related: Product[] }) {
  const zoomTitle = useId();
  const [imageIndex, setImage] = useState(0);
  const [zoom, setZoom] = useState(false);
  const { wishlist, wishlistLoading, toggleWish } = useStore();
  const image = p.images[imageIndex] || p.images[0] || '/placeholder.svg';
  const relatedProducts = related.filter(product => product.id !== p.id).slice(0, 4);
  const goImage = (step: number) => setImage(index => (index + step + p.images.length) % p.images.length);
  return <main className="container product-page">
    <Breadcrumb current={p.name} />
    <div className="product-page-intro">
      <Link href={'/shop?category=' + encodeURIComponent(p.category_id)}><ArrowLeft size={16} />{categoryLabel(categories, p.category_id) || 'زیورآلات'}</Link>

    </div>
    <div className="product-layout product-feature-layout">
      <section className="product-gallery product-gallery-panel" aria-label="تصاویر محصول">
        <div className="main-photo">
          <button type="button" className="product-zoom-target" aria-label="بزرگ‌نمایی تصویر محصول" onClick={() => setZoom(true)}>
            <MediaImage src={image} alt={p.name} width={900} height={1125} sizes="(max-width: 767px) calc(100vw - 32px), 55vw" loading="eager" fetchPriority="high" />
            <span className="atelier-zoom-mark" aria-hidden="true"><ZoomIn size={19} /></span>
          </button>
          {p.images.length > 1 && <><button type="button" className="gallery-prev icon-button" onClick={() => goImage(-1)} aria-label="تصویر قبلی"><ChevronRight /></button><button type="button" className="gallery-next icon-button" onClick={() => goImage(1)} aria-label="تصویر بعدی"><ChevronLeft /></button></>}
          {p.images.length > 1 && <span className="photo-counter" dir="ltr">{imageIndex + 1} / {p.images.length}</span>}
        </div>
        {p.images.length > 1 && <div className="thumbnails">{p.images.map((src, index) => <button key={`${src}-${index}`} className={imageIndex === index ? 'selected' : ''} aria-pressed={imageIndex === index} onClick={() => setImage(index)} aria-label={`تصویر ${index + 1}`}><MediaImage src={src} alt="" width={80} height={100} sizes="80px" loading="lazy" /></button>)}</div>}
      </section>
      <section className="product-info product-purchase-card" aria-label="انتخاب و خرید محصول">
        <div className="product-info-top"><span className="eyebrow">{categoryLabel(categories, p.category_id) || 'زیورآلات'}</span>
          <button type="button" className="icon-button" onClick={() => toggleWish(p)} aria-label={wishlist.includes(p.id) ? 'حذف از علاقه‌مندی' : 'افزودن به علاقه‌مندی'} aria-pressed={wishlist.includes(p.id)} disabled={wishlistLoading}><Heart size={21} fill={wishlist.includes(p.id) ? 'currentColor' : 'none'} /></button></div>
        <h1>{p.name}</h1><span className="sku">کد محصول: {p.sku}</span>
        <p className="product-description">{p.description}</p>
        <PurchaseOptions key={p.id} product={p} />
        <div className="product-perks"><span><Truck size={18} />ارسال به سراسر ایران</span><span><ShieldCheck size={18} />پرداخت امن</span></div>
        <details className="product-accordion"><summary>مشخصات و نگهداری <span>＋</span></summary><p>وزن درج‌شده مربوط به همین ترکیب انتخابی است. برای نگهداری بهتر، از تماس زیورآلات با مواد شوینده و عطر جلوگیری کنید. رنگ تصویر ممکن است با توجه به نمایشگر کمی متفاوت باشد.</p></details>
        <details className="product-accordion"><summary>ارسال و پیگیری سفارش <span>＋</span></summary><p>هزینهٔ ارسال در سبد محاسبه می‌شود. پس از ارسال، کد مرسوله در جزئیات سفارش نمایش داده می‌شود.</p><Link className="text-link" href="/policies">مطالعهٔ قوانین <ArrowLeft size={15} /></Link></details>
      </section>
    </div>
    <ProductReviews productId={p.id} />
    {relatedProducts.length > 0 && <section className="related"><div className="section-head"><div><span className="eyebrow">انتخاب‌های هم‌خانواده</span><h2>محصولات مشابه</h2></div></div><div className="products-grid">{relatedProducts.map(product => <ProductCard p={product} categories={categories} key={product.id} />)}</div></section>}
    {zoom && <GalleryDialog className="gallery-zoom" titleId={zoomTitle} close={() => setZoom(false)}>
      <div className="gallery-zoom-content">
        <header><h2 id={zoomTitle}>{p.name}</h2><button type="button" className="icon-button" onClick={() => setZoom(false)} aria-label="بستن"><X /></button></header>
        <img src={image} alt={p.name} />
        {p.images.length > 1 && <div className="zoom-navigation">
          <button type="button" className="icon-button" onClick={() => goImage(-1)} aria-label="تصویر قبلی"><ChevronRight /></button>
          <span>{money(imageIndex + 1)} / {money(p.images.length)}</span>
          <button type="button" className="icon-button" onClick={() => goImage(1)} aria-label="تصویر بعدی"><ChevronLeft /></button>
        </div>}
      </div>
    </GalleryDialog>}
  </main>;
}
