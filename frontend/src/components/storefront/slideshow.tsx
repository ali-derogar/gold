import type { Category, Product, Store } from '@/lib/types';
import { ArrowUpLeft } from 'lucide-react';
import Link from 'next/link';
import { ProductCard } from './product-card';

export function DiscountSlideshow({ products, categories, store }: { products: Product[]; categories: Category[]; store?: Store }) {
  const offers = products.filter(product => product.variants?.some(variant => variant.compare_price > variant.price)).slice(0, 4);
  if (!offers.length) return null;
  return <section className="jewelry-arrivals jewelry-offers container" aria-labelledby="sale-title"><div className="jewelry-section-head"><div><span className="eyebrow">{store?.home_sale_kicker || 'پیشنهادهای گالری'}</span><h2 id="sale-title">{store?.home_sale_title || 'انتخاب‌های'} <em>{store?.home_sale_emphasis || 'ویژه'}</em></h2></div><Link className="text-link" href="/shop?sale=true&sort=discount-desc">همهٔ پیشنهادها <ArrowUpLeft size={17} /></Link></div><div className="products-grid">{offers.map(product => <ProductCard p={product} categories={categories} key={product.id} />)}</div></section>;
}
