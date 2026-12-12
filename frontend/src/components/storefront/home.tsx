import { ArrowLeft, Headphones, Ruler, WalletCards } from 'lucide-react';
import Link from 'next/link';
import { galleryHeroAlt, galleryHeroImage } from '@/lib/gallery-images';
import type { Category, PageData, Store } from '@/lib/types';
import { ProductCard } from './product-card';

export function Home({ store, categories, latest, sale }: {
  store: Store; categories: Category[]; latest: Pick<PageData, 'items'>; sale: Pick<PageData, 'items'>;
}) {
  const heroImage = galleryHeroImage(store.hero_image);
  return <main className="gold-home">
    <section className="gold-hero" aria-labelledby="gold-hero-title">
      <img className="gold-hero-image" src={heroImage} alt={heroImage === store.hero_image ? store.home_hero_image_alt || '' : galleryHeroAlt} fetchPriority="high" width={1536} height={1024} />
      <div className="container gold-hero-inner">
        <div className="gold-hero-copy">
          <p className="gold-overline">{store.home_hero_kicker || store.name}</p>
          <h1 id="gold-hero-title">{store.home_hero_title || 'طلایی برای'} <em>{store.home_hero_emphasis || 'لحظه‌های شما'}</em></h1>
          <p className="gold-hero-description">{store.home_hero_description || 'زیورآلات طلا با وزن، عیار و قیمت مشخص.'}</p>
          <div className="gold-hero-actions">
            <Link href="/shop" className="btn">{store.home_hero_primary_cta || 'مشاهدهٔ زیورآلات'} <ArrowLeft size={18} /></Link>
            <Link href="/guide" className="gold-text-link">{store.home_hero_secondary_cta || 'راهنمای خرید'}</Link>
          </div>
        </div>
      </div>
    </section>

    {store.home_show_promises !== false && <section className="gold-assurances" aria-label="امکانات خرید">
      <div className="container">
        <div><Ruler /><span><strong>{store.home_promise_1_title || 'مشخصات هر قطعه'}</strong><small>{store.home_promise_1_description || 'نمایش وزن و عیار هر محصول'}</small></span></div>
        <div><WalletCards /><span><strong>{store.home_promise_2_title || 'پرداخت اینترنتی'}</strong><small>{store.home_promise_2_description || 'مشاهدهٔ مبلغ نهایی پیش از پرداخت'}</small></span></div>
        <div><Headphones /><span><strong>{store.home_promise_3_title || 'راهنمای خرید'}</strong><small>{store.home_promise_3_description || 'تماس با گالری'}</small></span></div>
      </div>
    </section>}

    {store.home_show_categories !== false && categories.length > 0 && <section className="container gold-section">
      <div className="gold-section-heading">
        <h2>{[store.home_categories_title || 'دسته‌بندی زیورآلات', store.home_categories_emphasis].filter(Boolean).join(' ')}</h2>
        <Link href="/shop" className="gold-text-link">{store.home_categories_cta || 'همهٔ زیورآلات'} <ArrowLeft size={16} /></Link>
      </div>
      <div className="gold-category-grid">
        {categories.map(category => <Link key={category.id} className="gold-category" href={`/shop?category=${encodeURIComponent(category.id)}`}>
          <img src={category.image || '/placeholder.svg'} alt="" width={504} height={504} />
          <span>{category.name}<ArrowLeft size={16} /></span>
        </Link>)}
      </div>
    </section>}

    {store.home_show_arrivals !== false && latest.items.length > 0 && <section className="container gold-section">
      <div className="gold-section-heading">
        <div><h2>{store.home_arrivals_title || 'منتخب گالری'}</h2>{store.home_arrivals_description && <p>{store.home_arrivals_description}</p>}</div>
        <Link href="/shop" className="gold-text-link">{store.home_arrivals_cta || 'دیدن همهٔ مدل‌ها'} <ArrowLeft size={16} /></Link>
      </div>
      <div className="gold-products-grid">
        {latest.items.map(product => <ProductCard key={product.id} p={product} categories={categories} />)}
      </div>
    </section>}

    {store.home_show_editorial && <section className="container gold-section">
      <div className="gold-section-heading">
        <div><h2>{[store.home_editorial_title, store.home_editorial_emphasis].filter(Boolean).join(' ') || 'راهنمای انتخاب زیورآلات'}</h2>{store.home_editorial_description && <p>{store.home_editorial_description}</p>}</div>
        <Link href="/guide" className="gold-text-link">{store.home_editorial_cta || 'راهنمای خرید'} <ArrowLeft size={16} /></Link>
      </div>
      <div className="gold-editorial-grid">{store.editorial_images.map((src, index) => src && <figure key={src}>
        <img src={src} alt={store.home_editorial_image_alts?.[index] || ''} loading="lazy" />
        {store.home_editorial_image_titles?.[index] && <figcaption>{store.home_editorial_image_titles[index]}</figcaption>}
      </figure>)}</div>
    </section>}

    {store.home_show_sales !== false && sale.items.length > 0 && <section className="container gold-section">
      <div className="gold-section-heading">
        <div><h2>{[store.home_sale_title || 'پیشنهادهای گالری', store.home_sale_emphasis].filter(Boolean).join(' ')}</h2>{store.home_sale_description && <p>{store.home_sale_description}</p>}</div>
        <Link href="/shop?sale=true" className="gold-text-link">{store.home_sale_cta || 'همهٔ پیشنهادها'} <ArrowLeft size={16} /></Link>
      </div>
      <div className="gold-products-grid">{sale.items.map(product => <ProductCard key={product.id} p={product} categories={categories} />)}</div>
    </section>}

    {store.home_show_manifesto && <section className="container gold-section">
      <div className="gold-section-heading">
        <div><h2>{[store.home_manifesto_title, store.home_manifesto_emphasis].filter(Boolean).join(' ')}</h2><p>{store.home_manifesto_description}</p></div>
        <Link href="/contact" className="gold-text-link">{store.home_manifesto_cta || 'تماس با گالری'} <ArrowLeft size={16} /></Link>
      </div>
    </section>}

  </main>;
}
