import type { Category, Product, Store } from '@/lib/types';
import { ArrowUpLeft } from 'lucide-react';
import Link from 'next/link';
import { ProductCard } from './product-card';

export function DiscountSlideshow({ products, categories, store }: { products: Product[]; categories: Category[]; store?: Store }) {
  const offers = products.filter(product => product.variants?.some(variant => variant.compare_price > variant.price)).slice(0, 4);
  if (!offers.length) return null;
  return (
    <section className="jewelry-offers container" aria-labelledby="sale-title">
      <div className="atelier-section-head">
        <h2 id="sale-title">{store?.home_sale_title || 'پیشنهادهای'} {store?.home_sale_emphasis || 'ویژه'}</h2>
        <Link className="atelier-section-link" href="/shop?sale=true&sort=discount-desc">{store?.home_sale_cta || 'همهٔ پیشنهادها'}<ArrowUpLeft size={17} /></Link>
      </div>
      <div className="products-grid">
        {offers.map(product => <ProductCard p={product} categories={categories} key={product.id} />)}
      </div>
    </section>
  );
}
