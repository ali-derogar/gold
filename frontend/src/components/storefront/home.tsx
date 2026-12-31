import { homeCategories } from '@/lib/home-categories';
import type { Category, Product, Store } from '@/lib/types';
import { ArrowLeft, ArrowUpLeft, Ruler, Scale, ShieldCheck, Truck } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { MediaImage } from './media-image';
import { CollectionRail } from './collection-rail';

const defaultHero = '/media/atelier-hero.webp';
const defaultGuide = '/media/atelier-guide.webp';

export function Home({ store, categories, arrivals, sale }: { store: Store; categories: Category[]; arrivals: ReactNode; sale: ReactNode }) {
  const displayedCategories = store.home_show_categories !== false ? homeCategories(categories, store.home_category_ids) : [];
  const hero = store.hero_image && store.hero_image !== '/media/zarrin-hero-new.png' ? store.hero_image : defaultHero;
  const guide = store.editorial_images?.find(image => image && !['/media/zarrin-ring.webp', '/media/zarrin-necklace.webp'].includes(image)) || defaultGuide;

  return (
    <main className="atelier-home">
      <section className="gallery-front container" aria-labelledby="gallery-title">
        <div className="gallery-front-copy">
          <span className="atelier-kicker">{store.home_hero_kicker || 'گالری زرین · طلا و زیورآلات'}</span>
          <h1 id="gallery-title">
            {store.home_hero_title && store.home_hero_title !== 'زیباییِ طلا،' ? store.home_hero_title : 'درخششِ طلا،'}
            <em>{store.home_hero_emphasis && store.home_hero_emphasis !== 'انتخابِ شما' ? store.home_hero_emphasis : 'به سبک تو'}</em>
          </h1>
          <p>{store.home_hero_description || 'زیورآلات طلا را با سایز، وزن و قیمت دقیق هر قطعه انتخاب کنید.'}</p>
          <div className="gallery-front-actions">
            <Link className="btn" href="/shop">{store.home_hero_primary_cta || 'دیدن زیورآلات'}<ArrowUpLeft size={20} /></Link>
            <Link className="atelier-section-link" href="/guide">{store.home_hero_secondary_cta || 'راهنمای خرید'}</Link>
          </div>
        </div>
        <div className={`gallery-front-art${hero === defaultHero ? '' : ' is-custom'}`}>
          <MediaImage src={hero} alt={hero === defaultHero ? '' : store.home_hero_image_alt || ''} width={1536} height={1024}
            sizes="(max-width: 700px) 100vw, 55vw" loading="eager" fetchPriority="high" />
          {displayedCategories.length > 0 && <a className="gallery-front-jump" href="#collections">دسته‌های زیورآلات<ArrowLeft size={17} /></a>}
        </div>
      </section>

      {store.home_show_promises !== false && (
        <ul className="atelier-benefits container" aria-label="امکانات خرید">
          <li><Scale size={23} /><span>وزن و قیمت دقیق هر قطعه</span></li>
          <li><ShieldCheck size={23} /><span>{store.home_promise_2_title || 'پرداخت اینترنتی'}</span></li>
          <li><Truck size={23} /><span>{store.home_promise_1_title || 'ارسال به سراسر ایران'}</span></li>
        </ul>
      )}

      {displayedCategories.length > 0 && (
        <section id="collections" className="atelier-collections container" aria-labelledby="collections-title">
          <div className="atelier-section-head">
            <h2 id="collections-title">زیورآلات بر اساس دسته</h2>
            <Link className="atelier-section-link" href="/shop">{store.home_categories_cta || 'همهٔ محصولات'}<ArrowUpLeft size={18} /></Link>
          </div>
          <div className="atelier-category-grid" data-count={displayedCategories.length}>
            {displayedCategories.map(category => (
              <Link className="atelier-category" href={`/shop?category=${encodeURIComponent(category.id)}`} key={category.id}>
                <div className="atelier-category-photo">
                  <MediaImage src={category.image || '/placeholder.svg'} alt="" width={600} height={600} sizes="(max-width: 600px) 90vw, 38vw" loading="lazy" />
                </div>
                <span className="atelier-category-name">{category.name}<span><ArrowUpLeft size={21} /></span></span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {store.home_show_arrivals !== false && arrivals}

      {store.home_show_editorial !== false && (
        <section id="buying-guide" className="atelier-guide container" aria-labelledby="guide-title">
          <MediaImage className="atelier-guide-photo" src={guide} alt={guide === defaultGuide ? 'انتخاب انگشتر طلا' : store.home_editorial_image_alts?.[0] || ''} width={1448} height={1086} sizes="(max-width: 767px) 100vw, 55vw" loading="lazy" />
          <div className="atelier-guide-copy">
            <Ruler size={27} strokeWidth={1.4} aria-hidden="true" />
            <h2 id="guide-title">سایز انگشترت را پیدا کن</h2>
            <p>اندازهٔ یک انگشتر مناسب را بردار و با گزینه‌های موجود مقایسه کن.</p>
            <Link href="/guide#ring-size" className="atelier-section-link">راهنمای اندازه‌گیری<ArrowUpLeft size={18} /></Link>
          </div>
        </section>
      )}

      {store.home_show_sales !== false && sale}
    </main>
  );
}

export function HomeArrivals({ store, categories, products }: { store: Store; categories: Category[]; products: Product[] }) {
  const arrivals = products.filter(product => product.active && product.variants?.length);
  if (!arrivals.length) return null;
  return (
    <section id="new-arrivals" className="atelier-arrivals container" aria-labelledby="new-title">
      <div className="atelier-section-head">
        <h2 id="new-title">{store.home_arrivals_title || 'تازه‌رسیده‌ها'}</h2>
        <Link className="atelier-section-link" href="/shop?sort=newest">{store.home_arrivals_cta || 'همهٔ تازه‌رسیده‌ها'}<ArrowUpLeft size={18} /></Link>
      </div>
      <CollectionRail products={arrivals} categories={categories} />
    </section>
  );
}
