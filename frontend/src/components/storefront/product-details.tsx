'use client';
import { useStore } from '@/components/providers';
import { ProductReviews } from '@/components/reviews';
import { Breadcrumb, Price } from '@/components/ui';
import type { Category, Product, Variant } from '@/lib/types';
import { categoryLabel, grams, money } from '@/lib/types';
import { ArrowLeft, Box as BoxIcon, ChevronDown, ChevronLeft, ChevronRight, Heart, ShieldCheck, Truck, X, ZoomIn } from 'lucide-react';
import Link from 'next/link';
import { useId, useState } from 'react';
import { MediaImage } from './media-image';
import { ProductCard } from './product-card';
import { PurchaseOptions } from './purchase-options';
import { GalleryDialog } from './gallery-dialog';
import { ProductModelDialog } from './product-model-dialog';

export function ProductDetails({ p, categories, related, storeName = 'گالری زرین' }: { p: Product; categories: Category[]; related: Product[]; storeName?: string }) {
  const zoomTitle = useId();
  const [imageIndex, setImage] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [studio, setStudio] = useState(false);
  const orderedVariants = [...p.variants].sort((a, b) => a.size.localeCompare(b.size, 'fa', { numeric: true }) || a.weight_mg - b.weight_mg || a.karat - b.karat);
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const selectedVariant = orderedVariants.find(variant => variant.id === selectedVariantId) || orderedVariants.find(variant => variant.stock > 0) || orderedVariants[0];
  const { wishlist, wishlistLoading, toggleWish } = useStore();
  const image = p.images[imageIndex] || p.images[0] || '/placeholder.svg';
  const activeImageIndex = p.images[imageIndex] ? imageIndex : 0;
  const relatedProducts = related.filter(product => product.id !== p.id).slice(0, 4);
  const goImage = (step: number) => setImage((activeImageIndex + step + p.images.length) % p.images.length);
  return <main className="product-page zarrin-product-page">
    <PurchaseOptions key={p.id} product={p} selectedVariantId={selectedVariant?.id} onVariantChange={(variant: Variant) => setSelectedVariantId(variant.id)} showcase={{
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
        {p.studio_model_url && <button type="button" className="btn outline product-studio-trigger" aria-haspopup="dialog" onClick={() => setStudio(true)}><BoxIcon size={17} />مشاهدهٔ سه‌بعدی در استودیو</button>}
        <div className="product-perks"><span><Truck size={18} />ارسال به سراسر ایران</span><span><ShieldCheck size={18} />پرداخت امن</span></div>
        <p className="zarrin-shipping-note">هزینهٔ ارسال در سبد محاسبه می‌شود. پس از ارسال، کد مرسوله در جزئیات سفارش نمایش داده می‌شود.</p>
        <div className="zarrin-product-accordions">
          <details className="product-accordion">
            <summary><span>اطلاعات کالا</span><ChevronDown size={18} aria-hidden="true" /></summary>
            <dl className="zarrin-detail-list">
              <div><dt>دسته‌بندی</dt><dd>{categoryLabel(categories, p.category_id) || 'زیورآلات'}</dd></div>
              <div><dt>کد محصول</dt><dd>{p.sku}</dd></div>
              {selectedVariant && <>
                {selectedVariant.size && <div><dt>سایز انتخابی</dt><dd>{selectedVariant.size}</dd></div>}
                <div><dt>وزن</dt><dd>{grams(selectedVariant.weight_mg)} گرم</dd></div>
                <div><dt>عیار</dt><dd>{money(selectedVariant.karat)}</dd></div>
              </>}
            </dl>
          </details>
          <details className="product-accordion">
            <summary><span>جزئیات قیمت</span><ChevronDown size={18} aria-hidden="true" /></summary>
            {selectedVariant ? <div className="zarrin-price-details">
              <span>قیمت گزینهٔ انتخاب‌شده</span>
              <Price value={selectedVariant.price} compare={selectedVariant.compare_price} />
            </div> : <p>قیمتی برای این محصول ثبت نشده است.</p>}
          </details>
          <details className="product-accordion">
            <summary><span>توضیحات محصول</span><ChevronDown size={18} aria-hidden="true" /></summary>
            <p className="product-description">{p.description || 'توضیحات تکمیلی برای این محصول ثبت نشده است.'}</p>
          </details>
          <details className="product-accordion">
            <summary><span>شرایط نگهداری</span><ChevronDown size={18} aria-hidden="true" /></summary>
            <p>برای نگهداری بهتر، از تماس زیورآلات با مواد شوینده و عطر جلوگیری کنید. رنگ تصویر ممکن است با توجه به نمایشگر کمی متفاوت باشد.</p>
            <Link className="text-link" href="/policies">مطالعهٔ قوانین <ArrowLeft size={15} /></Link>
          </details>
        </div>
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
    {studio && p.studio_model_url && <ProductModelDialog name={p.name} src={p.studio_model_url} close={() => setStudio(false)} />}
  </main>;
}
