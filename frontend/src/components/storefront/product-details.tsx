'use client';
import { useStore } from '@/components/providers';
import { ProductReviews } from '@/components/reviews';
import { Breadcrumb, Price } from '@/components/ui';
import { variantLabel } from '@/lib/cart';
import type { Category, Product, Variant } from '@/lib/types';
import { categoryLabel, grams, money } from '@/lib/types';
import { ArrowLeft, ChevronLeft, ChevronRight, Heart, ShieldCheck, ShoppingBag, Truck, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { MediaImage } from './media-image';
import { ProductCard } from './product-card';

export function ProductDetails({ p, categories, related }: { p: Product; categories: Category[]; related: Product[] }) {
  const firstAvailable = p.variants.find(variant => variant.stock > 0) || p.variants[0];
  const [imageIndex, setImage] = useState(0);
  const [selectedId, setSelectedId] = useState(firstAvailable?.id || '');
  const [quantity, setQuantity] = useState(1);
  const [sizeGuide, setSizeGuide] = useState(false);
  const [zoom, setZoom] = useState(false);
  const { add, authReady, cart, cartReady, wishlist, wishlistLoading, toggleWish } = useStore();
  const selected = p.variants.find(variant => variant.id === selectedId) || firstAvailable;
  const image = p.images[imageIndex] || p.images[0] || '/placeholder.svg';
  const inCart = selected ? cart.find(line => line.product_id === p.id && line.variant_id === selected.id)?.quantity || 0 : 0;
  const remaining = selected ? Math.max(0, selected.stock - inCart) : 0;
  const options = useMemo(() => [...p.variants].sort((a, b) => a.size.localeCompare(b.size, 'fa') || a.weight_mg - b.weight_mg || a.karat - b.karat), [p.variants]);
  useEffect(() => { setImage(0); setSelectedId(firstAvailable?.id || ''); setQuantity(1); setZoom(false); setSizeGuide(false); }, [p.id, firstAvailable?.id]);
  useEffect(() => { setQuantity(value => Math.max(1, Math.min(value, Math.max(1, remaining)))); }, [remaining, selectedId]);
  const addSelected = () => { if (selected && remaining && quantity <= remaining) add(p, selected, quantity); };
  const relatedProducts = related.filter(product => product.id !== p.id).slice(0, 4);
  const goImage = (step: number) => setImage(index => (index + step + p.images.length) % p.images.length);
  const sizes = [...new Set(options.map(option => option.size).filter(Boolean))];
  return <main className="container product-page">
    <Breadcrumb current={p.name} />
    <div className="product-page-intro">
      <Link href={'/shop?category=' + encodeURIComponent(p.category_id)}><ArrowLeft size={16} />{categoryLabel(categories, p.category_id) || 'زیورآلات'}</Link>
      <span className="product-page-index" dir="ltr">ZARRIN / JEWELRY</span>
    </div>
    <div className="product-layout product-feature-layout">
      <section className="product-gallery product-gallery-panel" aria-label="تصاویر محصول">
        <div className="main-photo">
          <button type="button" className="product-zoom-target" aria-label="بزرگ‌نمایی تصویر محصول" onClick={() => setZoom(true)}>
            <MediaImage src={image} alt={p.name} width={900} height={1125} sizes="(max-width: 767px) calc(100vw - 32px), 55vw" loading="eager" fetchPriority="high" />
          </button>
          {p.images.length > 1 && <><button type="button" className="gallery-prev icon-button" onClick={() => goImage(-1)} aria-label="تصویر قبلی"><ChevronRight /></button><button type="button" className="gallery-next icon-button" onClick={() => goImage(1)} aria-label="تصویر بعدی"><ChevronLeft /></button></>}
          <span className="photo-counter" dir="ltr">{imageIndex + 1} / {Math.max(1, p.images.length)}</span>
        </div>
        {p.images.length > 1 && <div className="thumbnails">{p.images.map((src, index) => <button key={`${src}-${index}`} className={imageIndex === index ? 'selected' : ''} aria-pressed={imageIndex === index} onClick={() => setImage(index)} aria-label={`تصویر ${index + 1}`}><MediaImage src={src} alt="" width={80} height={100} sizes="80px" loading="lazy" /></button>)}</div>}
        <div className="gallery-caption"><span>گالری زرین</span><span>{p.name}</span></div>
      </section>
      <section className="product-info product-purchase-card" aria-label="انتخاب و خرید محصول">
        <div className="product-info-top"><span className="eyebrow">{categoryLabel(categories, p.category_id) || 'زیورآلات'} · طلای {selected ? money(selected.karat) : '۱۸'} عیار</span>
          <button type="button" className="icon-button" onClick={() => toggleWish(p)} aria-label={wishlist.includes(p.id) ? 'حذف از علاقه‌مندی' : 'افزودن به علاقه‌مندی'} aria-pressed={wishlist.includes(p.id)} disabled={wishlistLoading}><Heart size={21} fill={wishlist.includes(p.id) ? 'currentColor' : 'none'} /></button></div>
        <h1>{p.name}</h1><span className="sku">کد محصول: {p.sku}</span>
        {selected && <div className="product-price-block"><Price value={selected.price} compare={selected.compare_price} /><span>قیمت نهایی این گزینه</span>{selected.compare_price > selected.price && <span className="product-saving">{money(Math.round((1 - selected.price / selected.compare_price) * 100))}٪ تخفیف</span>}</div>}
        <p className="product-description">{p.description}</p>
        {options.length ? <div className="product-options-block">
          <div className="size-head"><h2 className="option-label">انتخاب دقیق گزینه</h2>{sizes.length > 0 && <button type="button" className="underlined" onClick={() => setSizeGuide(true)}>راهنمای سایز</button>}</div>
          <p className="variant-helper">هر ردیف یک ترکیب مستقل با قیمت و موجودی جداگانه است.</p>
          <div className="jewelry-variant-list" role="radiogroup" aria-label="انتخاب سایز و وزن">
            {options.map(variant => <VariantOption key={variant.id} variant={variant} selected={selected?.id === variant.id} onSelect={() => { setSelectedId(variant.id); setQuantity(1); }} />)}
          </div>
          <p id="product-stock-note" className="stock-note" aria-live="polite">{!selected ? 'گزینه‌ای برای فروش ثبت نشده است' : remaining ? `${money(remaining)} عدد از این ترکیب موجود است${inCart ? `؛ ${money(inCart)} عدد در سبد شماست` : ''}` : 'این ترکیب فعلاً ناموجود است'}</p>
          <div className="buy-row jewelry-buy-row">
            <label>تعداد قطعه<input aria-label="تعداد قطعه" type="number" min={1} max={remaining || 1} value={quantity} disabled={!authReady || !cartReady || !remaining} onChange={event => setQuantity(Math.max(1, Math.min(Number(event.target.value) || 1, remaining || 1)))} aria-describedby="product-stock-note" /></label>
            <button type="button" className="btn" disabled={!authReady || !cartReady || !selected || !remaining || quantity > remaining} onClick={addSelected}>افزودن به سبد خرید <ShoppingBag size={18} /></button>
          </div>
          {selected && <div className="selected-variant-total"><span>{variantLabel(selected)} · {money(quantity)} عدد</span><strong>{money(selected.price * quantity)} تومان</strong></div>}
        </div> : <p className="stock-note">گزینه‌های فروش این محصول هنوز ثبت نشده است.</p>}
        <div className="product-perks"><span><Truck size={18} />ارسال به سراسر ایران</span><span><ShieldCheck size={18} />پرداخت امن</span></div>
        <details className="product-accordion"><summary>مشخصات و نگهداری <span>＋</span></summary><p>وزن درج‌شده مربوط به همین ترکیب انتخابی است. برای نگهداری بهتر، از تماس زیورآلات با مواد شوینده و عطر جلوگیری کنید. رنگ تصویر ممکن است با توجه به نمایشگر کمی متفاوت باشد.</p></details>
        <details className="product-accordion"><summary>ارسال و پیگیری سفارش <span>＋</span></summary><p>هزینهٔ ارسال در سبد محاسبه می‌شود. پس از ارسال، کد مرسوله در جزئیات سفارش نمایش داده می‌شود.</p><Link className="text-link" href="/policies">مطالعهٔ قوانین <ArrowLeft size={15} /></Link></details>
      </section>
    </div>
    <section className="product-aftercare"><div className="product-aftercare-label"><span className="eyebrow">مراحل خرید</span><strong>انتخاب با خیال راحت</strong></div><span><i>۰۱</i>انتخاب سایز و وزن</span><span><i>۰۲</i>ثبت سفارش آنلاین</span><span><i>۰۳</i>تحویل در نشانی شما</span></section>
    <ProductReviews productId={p.id} />
    {relatedProducts.length > 0 && <section className="related"><div className="section-head"><div><span className="eyebrow">انتخاب‌های هم‌خانواده</span><h2>محصولات مشابه</h2></div></div><div className="products-grid">{relatedProducts.map(product => <ProductCard p={product} categories={categories} key={product.id} />)}</div></section>}
    {zoom && <div className="overlay product-zoom" onClick={() => setZoom(false)}><div className="jewelry-zoom-dialog" role="dialog" aria-modal="true" aria-label="تصویر بزرگ محصول" onClick={event => event.stopPropagation()}><button type="button" className="icon-button zoom-close" onClick={() => setZoom(false)} aria-label="بستن"><X /></button><img src={image} alt={p.name} />{p.images.length > 1 && <div className="zoom-navigation"><button type="button" className="icon-button" onClick={() => goImage(-1)} aria-label="تصویر قبلی"><ChevronRight /></button><span>{money(imageIndex + 1)} / {money(p.images.length)}</span><button type="button" className="icon-button" onClick={() => goImage(1)} aria-label="تصویر بعدی"><ChevronLeft /></button></div>}</div></div>}
    {sizeGuide && <div className="overlay" onClick={() => setSizeGuide(false)}><div className="modal" role="dialog" aria-modal="true" aria-labelledby="size-guide-title" onClick={event => event.stopPropagation()}><div className="drawer-head"><h3 id="size-guide-title">راهنمای سایز</h3><button type="button" className="icon-button" onClick={() => setSizeGuide(false)} aria-label="بستن"><X /></button></div><p className="size-guide-text">{p.size_guide || 'برای انتخاب سایز انگشتر، سایز فعلی یکی از انگشترهای مناسب خود را بررسی کنید. اگر بین دو سایز مردد هستید، برای راهنمایی دقیق با گالری زرین تماس بگیرید.'}</p><div className="size-guide-options">{sizes.map(size => <span key={size}>{size}</span>)}</div><Link className="btn" href="/contact">پرسش از پشتیبانی <ArrowLeft size={16} /></Link></div></div>}
  </main>;
}

function VariantOption({ variant, selected, onSelect }: { variant: Variant; selected: boolean; onSelect: () => void }) {
  return <button type="button" role="radio" aria-checked={selected} className={`jewelry-variant-option${selected ? ' selected' : ''}${variant.stock <= 0 ? ' out-of-stock' : ''}`} onClick={onSelect}>
    <span className="variant-radio-mark" aria-hidden="true" />
    <span className="variant-option-identity">{variant.size && <strong><bdi>{variant.size}</bdi></strong>}<small>{grams(variant.weight_mg)} گرم · {money(variant.karat)} عیار</small></span>
    <span className="variant-option-price"><strong>{money(variant.price)} تومان</strong><small>{variant.stock ? `${money(variant.stock)} عدد موجود` : 'ناموجود'}</small></span>
  </button>;
}
