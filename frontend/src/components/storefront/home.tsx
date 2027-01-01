import { homeCategories } from '@/lib/home-categories';
import type { Category, Product, Store } from '@/lib/types';
import { ArrowUpLeft, ChevronLeft, Ruler, Scale, ShieldCheck, Truck } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { MediaImage } from './media-image';
import { CollectionRail } from './collection-rail';

const defaultHero = '/media/gallery-hero.webp';
const defaultGuide = '/media/atelier-guide.webp';
const featuredCategories = ['zarrin-ring', 'zarrin-necklace', 'zarrin-earrings'];
const categoryArtwork = new Map([
  ['/media/zarrin-ring.webp', '/media/gallery-ring.webp'],
  ['/media/zarrin-necklace.webp', '/media/gallery-necklace.webp'],
  ['/media/zarrin-earrings.webp', '/media/gallery-earrings.webp'],
]);

export function Home({ store, categories, arrivals, sale }: { store: Store; categories: Category[]; arrivals: ReactNode; sale: ReactNode }) {
  const defaultCategories = featuredCategories.flatMap(id => categories.find(category => category.id === id) || []);
  const useFeaturedCategories = store.home_category_ids == null && defaultCategories.length === featuredCategories.length;
  const displayedCategories = store.home_show_categories === false ? [] : useFeaturedCategories
    ? defaultCategories : homeCategories(categories, store.home_category_ids);
  const hero = store.hero_image && store.hero_image !== '/media/zarrin-hero-new.png' ? store.hero_image : defaultHero;
  const guide = store.editorial_images?.find(image => image && !['/media/zarrin-ring.webp', '/media/zarrin-necklace.webp'].includes(image)) || defaultGuide;
  const heroTitle = store.home_hero_title && store.home_hero_title !== 'زیباییِ طلا،' ? store.home_hero_title : 'زیورآلاتی برای ماندن';
  const heroEmphasis = store.home_hero_emphasis === 'انتخابِ شما' ? '' : store.home_hero_emphasis;
  const heroDescription = store.home_hero_description && store.home_hero_description !== 'زیورآلات را به‌صورت تکی انتخاب کنید؛ سایز، وزن و قیمت هر گزینه را پیش از خرید ببینید.'
    ? store.home_hero_description : 'طلا، با انتخابی به سادگیِ سلیقهٔ تو';

  return (
    <main className="atelier-home">
      <section className="zarrin-home-hero" aria-labelledby="gallery-title">
        <div className="zarrin-home-copy">
          <span className="zarrin-signature">{store.home_hero_kicker && store.home_hero_kicker !== 'گالری زرین · طلا و زیورآلات' ? store.home_hero_kicker : store.name}</span>
          <h1 id="gallery-title">{heroTitle}{heroEmphasis && <> <em>{heroEmphasis}</em></>}</h1>
          <p>{heroDescription}</p>
          <Link className="btn zarrin-gold-button" href="/shop">
            {store.home_hero_primary_cta && store.home_hero_primary_cta !== 'مشاهدهٔ زیورآلات' ? store.home_hero_primary_cta : 'دیدن زیورآلات'}
            <ChevronLeft size={23} aria-hidden="true" />
          </Link>
          {store.home_hero_secondary_cta && store.home_hero_secondary_cta !== 'راهنمای خرید' && (
            <Link className="atelier-section-link" href="/guide">{store.home_hero_secondary_cta}</Link>
          )}
        </div>
        <div className={`zarrin-home-art${hero === defaultHero ? '' : ' is-custom'}`}>
          <MediaImage src={hero} alt={hero === defaultHero ? '' : store.home_hero_image_alt || ''} width={1536} height={1024}
            sizes="(max-width: 760px) 145vw, 100vw" loading="eager" fetchPriority="high" />
        </div>
      </section>

      {displayedCategories.length > 0 && (
        <section id="collections" className="zarrin-collections container" aria-label="دسته‌بندی زیورآلات">
          <div className="zarrin-category-grid" data-count={displayedCategories.length} data-featured={useFeaturedCategories}>
            {displayedCategories.map(category => (
              <Link className="zarrin-category" href={`/shop?category=${encodeURIComponent(category.id)}`} key={category.id}>
                <div className="zarrin-category-photo">
                  <MediaImage src={categoryArtwork.get(category.image) || category.image || '/placeholder.svg'} alt="" width={600} height={600}
                    sizes="(max-width: 760px) 54vw, 22vw" loading="lazy" />
                </div>
                <span className="zarrin-category-name">{category.name}<span aria-hidden="true"><ChevronLeft size={22} /></span></span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {store.home_show_arrivals !== false && arrivals}

      {store.home_show_promises !== false && (
        <ul className="atelier-benefits container" aria-label="امکانات خرید">
          <li><Scale size={23} /><span>وزن و قیمت دقیق هر قطعه</span></li>
          <li><ShieldCheck size={23} /><span>{store.home_promise_2_title || 'پرداخت اینترنتی'}</span></li>
          <li><Truck size={23} /><span>{store.home_promise_1_title || 'ارسال به سراسر ایران'}</span></li>
        </ul>
      )}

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
      <h2 id="new-title" className="zarrin-lined-heading">{store.home_arrivals_title && store.home_arrivals_title !== 'تازه‌رسیده‌ها' ? store.home_arrivals_title : 'جدیدترین محصولات'}</h2>
      <CollectionRail products={arrivals} categories={categories} />
      <Link className="atelier-section-link zarrin-arrivals-link" href="/shop?sort=newest">{store.home_arrivals_cta || 'همهٔ تازه‌رسیده‌ها'}<ArrowUpLeft size={18} /></Link>
    </section>
  );
}
