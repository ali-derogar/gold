import { StoreMotion } from '@/components/store-motion';
import { homeCategories } from '@/lib/home-categories';
import type { Category, Product, Store } from '@/lib/types';
import { ArrowUpLeft, BadgeCheck, Scale, ShieldCheck, Truck } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { MediaImage } from './media-image';
import { ProductCard } from './product-card';

export function Home({ store, categories, arrivals, sale }: { store: Store; categories: Category[]; arrivals: ReactNode; sale: ReactNode }) {
  const displayedCategories = homeCategories(categories, store.home_category_ids);
  return <main className="storefront-home jewelry-home">
    <StoreMotion />
    <section className="jewelry-hero container">
      <div className="jewelry-hero-copy"><span className="eyebrow">طراحی برای لحظه‌های ماندگار</span>
        <h1>{store.home_hero_title || 'زیباییِ طلا،'}<br /><em>{store.home_hero_emphasis || 'انتخابِ شما'}</em></h1>
        <p>{store.home_hero_description || 'زیورآلات را به‌صورت تکی انتخاب کنید؛ سایز، وزن و قیمت هر گزینه را پیش از خرید ببینید.'}</p>
        <div className="jewelry-hero-actions"><Link className="btn" href="/shop">مشاهدهٔ زیورآلات <ArrowUpLeft size={18} /></Link><Link className="jewelry-hero-secondary" href="/guide">راهنمای خرید <ArrowUpLeft size={16} /></Link></div>
        <div className="jewelry-hero-note"><span>وزن و سایز</span><i /><span>قیمت نهایی هر گزینه</span><i /><span>خرید تکی</span></div>
      </div>
      <div className="jewelry-hero-visual"><MediaImage src={store.hero_image || '/media/zarrin-hero-new.png'} alt={store.home_hero_image_alt || 'انگشتر و زنجیر طلایی روی زمینهٔ عاجی'} width={1200} height={900} sizes="(max-width: 760px) 100vw, 58vw" loading="eager" fetchPriority="high" /><span className="jewelry-hero-seal">گالری<br />زرین</span></div>
    </section>
    <div className="jewelry-trust-strip" aria-label="ویژگی‌های خرید"><div><Scale size={18} /><span>وزن دقیق هر گزینه</span></div><div><BadgeCheck size={18} /><span>قیمت نهایی مشخص</span></div><div><Truck size={18} /><span>ارسال به سراسر ایران</span></div><div><ShieldCheck size={18} /><span>پرداخت امن</span></div></div>
    {displayedCategories.length > 0 && <section className="jewelry-categories container"><div className="jewelry-section-head"><div><span className="eyebrow">دسته‌بندی‌ها</span><h2>از کجا شروع کنیم؟</h2></div><Link className="text-link" href="/shop">همهٔ محصولات <ArrowUpLeft size={17} /></Link></div><div className="jewelry-category-grid">{displayedCategories.slice(0, 4).map((category, index) => <Link className="jewelry-category-card" href={`/shop?category=${encodeURIComponent(category.id)}`} key={category.id}><span className="jewelry-category-index">{`۰${index + 1}`}</span><img src={category.image || '/placeholder.svg'} alt="" loading="lazy" /><span className="jewelry-category-name">{category.name}<ArrowUpLeft size={18} /></span></Link>)}</div></section>}
    {store.home_show_arrivals !== false && arrivals}
    {store.home_show_sales !== false && sale}
    <section className="jewelry-editorial container"><div><span className="eyebrow">گالری زرین</span><h2>انتخابی که<br /><em>برای شماست.</em></h2><p>هر قطعه را با جزئیات همان گزینه بررسی کنید: سایز، وزن، عیار، قیمت و موجودی.</p><Link href="/shop">انتخاب قطعهٔ دلخواه <ArrowUpLeft size={18} /></Link></div><div className="jewelry-editorial-image"><img src="/media/zarrin-necklace.webp" alt="گردنبند طلایی گالری زرین" loading="lazy" /><span>یک انتخاب<br />برای همیشه</span></div></section>
  </main>;
}

export function HomeArrivals({ store, categories, products }: { store: Store; categories: Category[]; products: Product[] }) {
  const arrivals = products.filter(product => product.active && product.variants?.length).slice(0, 4);
  if (!arrivals.length) return null;
  return <section id="new-arrivals" className="jewelry-arrivals container" aria-labelledby="new-title"><div className="jewelry-section-head"><div><span className="eyebrow">{store.home_arrivals_kicker || 'تازه به گالری اضافه شده'}</span><h2 id="new-title">{store.home_arrivals_title || 'تازه‌رسیده‌ها'}</h2></div><Link className="text-link" href="/shop?sort=newest">همهٔ تازه‌رسیده‌ها <ArrowUpLeft size={17} /></Link></div><div className="products-grid">{arrivals.map(product => <ProductCard p={product} categories={categories} key={product.id} />)}</div></section>;
}
