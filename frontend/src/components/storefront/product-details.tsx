'use client';

import { ArrowLeft, Heart, Minus, Plus, ShoppingBag, X, ZoomIn } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { useStore } from '@/components/providers';
import { ProductReviews } from '@/components/reviews';
import { Price } from '@/components/ui';
import { parseQuantity } from '@/lib/cart';
import { categoryLabel, grams, money, type Category, type Product } from '@/lib/types';
import { ProductCard } from './product-card';

export function ProductDetails({ p, categories, related }: { p: Product; categories: Category[]; related: Product[] }) {
  const { cart, add, wishlist, toggleWish } = useStore();
  const [photo, setPhoto] = useState(0);
  const [count, setCount] = useState('۱');
  const dialog = useRef<HTMLDialogElement>(null);
  const images = p.images.length ? p.images : ['/placeholder.svg'];
  const image = images[photo] || images[0];
  const saved = wishlist.includes(p.id);
  const inCart = cart.find(line => line.product_id === p.id)?.quantity ?? 0;
  const stock = p.stock ?? 0;
  const available = Math.max(0, stock - inCart);
  const quantity = parseQuantity(count);
  const selectable = Number.isInteger(quantity) && quantity > 0 && quantity <= available;
  const category = categoryLabel(categories, p.category_id).split(' / ').at(-1);
  const recommendations = related.filter(product => product.id !== p.id).slice(0, 4);

  return <main className="container page-content gold-detail">
    <nav className="breadcrumb" aria-label="مسیر صفحه">
      <Link href="/">خانه</Link><span aria-hidden="true">/</span><Link href="/shop">زیورآلات</Link>
      {category && <><span aria-hidden="true">/</span><Link href={`/shop?category=${encodeURIComponent(p.category_id)}`}>{category}</Link></>}
      <span aria-hidden="true">/</span><span aria-current="page">{p.name}</span>
    </nav>
    <div className="gold-detail-workspace">
      <section className="gold-gallery" aria-label="گالری تصاویر محصول">
        <button className="gold-detail-image" type="button" onClick={() => dialog.current?.showModal()} aria-label="بزرگ‌نمایی تصویر">
          <img src={image} alt={p.name} width={504} height={504} fetchPriority="high" />
          <span className="gold-icon" aria-hidden="true"><ZoomIn size={22} /></span>
        </button>
        {images.length > 1 && <div className="gold-thumbnails">
          {images.map((src, index) => <button type="button" key={src} aria-pressed={photo === index} aria-label={`نمای ${money(index + 1)}`} onClick={() => setPhoto(index)}>
            <img src={src} alt="" width={74} height={74} />
          </button>)}
        </div>}
        <dialog ref={dialog} className="gold-image-dialog" aria-label="نمای بزرگ تصویر">
          <button className="gold-icon" type="button" aria-label="بستن تصویر" onClick={() => dialog.current?.close()}><X size={24} /></button>
          <img src={image} alt={p.name} />
        </dialog>
      </section>
      <section className="gold-detail-info">
        {category && <Link href={`/shop?category=${encodeURIComponent(p.category_id)}`} className="gold-overline">{category} طلا</Link>}
        <h1>{p.name}</h1>
        <p className="gold-detail-code">کد کالا <bdi>{p.sku}</bdi>{p.demo && ' · محصول نمونه'}</p>
        {p.description && <p className="gold-detail-description">{p.description}</p>}
        <dl className="gold-specifications">
          {p.weight_mg && <div><dt>وزن هر قطعه</dt><dd>{grams(p.weight_mg)} گرم</dd></div>}
          {p.karat && <div><dt>عیار</dt><dd>{money(p.karat)} عیار</dd></div>}
          {p.size && <div><dt>اندازه</dt><dd>{p.size}</dd></div>}
        </dl>
        <div className="gold-purchase-panel">
          <div className="gold-detail-price"><span>قیمت هر قطعه</span><Price value={p.price} compare={p.compare_price} /></div>
          <p className="gold-availability" role="status">
            {stock === 0 ? 'ناموجود' : available === 0 ? 'تمام موجودی در سبد شماست' : `${money(available)} قطعه قابل سفارش`}
          </p>
          {available > 0 && <div className="gold-buy-total">
            <div>
              <span>تعداد قطعه</span>
              <div className="quantity">
                <button type="button" aria-label="کاهش تعداد" disabled={!selectable || quantity === 1} onClick={() => setCount(String(quantity - 1))}><Minus size={16} /></button>
                <input aria-label="تعداد قطعه" value={count} onChange={event => setCount(event.target.value)} inputMode="numeric" maxLength={6} />
                <button type="button" aria-label="افزایش تعداد" disabled={selectable && quantity >= available} onClick={() => setCount(String(selectable ? quantity + 1 : 1))}><Plus size={16} /></button>
              </div>
            </div>
            <div><span>جمع قیمت</span>{selectable ? <Price value={p.price * quantity} /> : <span>—</span>}</div>
          </div>}
          {available > 0 && !selectable && <p className="error-inline">تعداد را از ۱ تا {money(available)} وارد کنید.</p>}
          <div className="gold-buy-actions">
            <div className="gold-dock-total" aria-hidden="true"><Price value={selectable ? p.price * quantity : p.price} /></div>
            <button className="btn" type="button" aria-label="افزودن به سبد خرید" disabled={!selectable} onClick={() => { add(p, quantity); setCount('۱'); }}>
              <ShoppingBag size={20} /> افزودن به سبد خرید
            </button>
            <button type="button" className="btn outline gold-wish-button" onClick={() => void toggleWish(p)} aria-label={saved ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها'} aria-pressed={saved}>
              <Heart size={21} fill={saved ? 'currentColor' : 'none'} />
            </button>
          </div>
          {inCart > 0 && <Link href="/cart" className="gold-text-link gold-in-cart">{money(inCart)} قطعه در سبد شما <ArrowLeft size={16} /></Link>}
        </div>
        {p.size_guide && <details className="gold-size-guide"><summary>راهنمای اندازه</summary><p>{p.size_guide}</p></details>}
      </section>
    </div>
    <ProductReviews productId={p.id} />
    {recommendations.length > 0 && <section className="gold-section">
      <div className="gold-section-heading"><h2>محصولات مشابه</h2></div>
      <div className="gold-products-grid">{recommendations.map(product => <ProductCard key={product.id} p={product} />)}</div>
    </section>}
  </main>;
}
