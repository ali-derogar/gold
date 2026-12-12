'use client';

import { ArrowDownLeft, Heart } from 'lucide-react';
import Link from 'next/link';
import { useStore } from '@/components/providers';
import { Price } from '@/components/ui';
import { grams, money, type Category, type Product } from '@/lib/types';

export function ProductCard({ p }: { p: Product; categories?: Category[] }) {
  const { wishlist, toggleWish } = useStore();
  const saved = wishlist.includes(p.id);
  return <article className="gold-product-card">
    <div className="gold-product-photo">
      <Link href={`/product/${encodeURIComponent(p.slug)}`} aria-label={p.name}>
        <img src={p.images[0] || '/placeholder.svg'} alt={p.name} width={504} height={504} loading="lazy" />
      </Link>
      <button className="gold-card-wish gold-icon" type="button" aria-pressed={saved} aria-label={saved ? `حذف ${p.name} از علاقه‌مندی‌ها` : `افزودن ${p.name} به علاقه‌مندی‌ها`} onClick={() => void toggleWish(p)}>
        <Heart size={18} fill={saved ? 'currentColor' : 'none'} />
      </button>
      {p.stock === 0 && <span className="gold-stock-label">ناموجود</span>}
    </div>
    <div className="gold-product-text">
      <h3><Link href={`/product/${encodeURIComponent(p.slug)}`}>{p.name}<ArrowDownLeft size={17} aria-hidden="true" /></Link></h3>
      {p.weight_mg && p.karat && <p>{money(p.karat)} عیار <span aria-hidden="true">·</span> {grams(p.weight_mg)} گرم</p>}
      <Price value={p.price} compare={p.compare_price} />
    </div>
  </article>;
}
