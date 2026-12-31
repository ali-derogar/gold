'use client';

import type { Category, Product } from '@/lib/types';
import { categoryLabel, money } from '@/lib/types';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { ProductCard } from './product-card';

export function CollectionRail({ products, categories }: { products: Product[]; categories: Category[] }) {
  const rail = useRef<HTMLUListElement>(null);
  const railId = useId();
  const [category, select] = useState('');
  const [position, setPosition] = useState({ before: false, after: false });
  const filters = [...new Set(products.map(product => product.category_id))].flatMap(id => {
    const label = categoryLabel(categories, id).split(' / ').at(-1);
    return label ? [{ id, label }] : [];
  });
  const matching = category ? products.filter(product => product.category_id === category) : products;

  useEffect(() => {
    const element = rail.current;
    if (!element) return;
    const measure = () => {
      const offset = Math.abs(element.scrollLeft);
      const before = offset > 2;
      const after = offset + 2 < element.scrollWidth - element.clientWidth;
      setPosition(previous => previous.before === before && previous.after === after ? previous : { before, after });
    };
    const resize = new ResizeObserver(measure);
    resize.observe(element);
    element.addEventListener('scroll', measure, { passive: true });
    element.scrollLeft = 0;
    measure();
    return () => {
      resize.disconnect();
      element.removeEventListener('scroll', measure);
    };
  }, [category, products.length]);

  const move = (direction: -1 | 1) => {
    const element = rail.current;
    if (!element) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.scrollBy({ left: direction * element.clientWidth * .8, behavior: reduceMotion ? 'instant' : 'smooth' });
  };

  return (
    <div className="collection-rail">
      <div className="collection-toolbar">
        {filters.length > 1 && <div className="collection-tabs" aria-label="دستهٔ تازه‌رسیده‌ها" role="group">
          <button type="button" aria-pressed={!category} aria-controls={railId} onClick={() => select('')}>همه</button>
          {filters.map(filter => <button type="button" key={filter.id} aria-pressed={category === filter.id}
            aria-controls={railId} onClick={() => select(filter.id)}>{filter.label}</button>)}
        </div>}
        <div className="collection-controls">
          <span aria-live="polite">{money(matching.length)} مدل</span>
          {(position.before || position.after) && <>
            <button className="icon-button" type="button" aria-label="محصولات قبلی" aria-controls={railId}
              disabled={!position.before} onClick={() => move(1)}><ChevronRight size={20} /></button>
            <button className="icon-button" type="button" aria-label="محصولات بعدی" aria-controls={railId}
              disabled={!position.after} onClick={() => move(-1)}><ChevronLeft size={20} /></button>
          </>}
        </div>
      </div>
      <ul ref={rail} id={railId} className="collection-items" aria-label="محصولات تازه‌رسیده">
        {matching.map(product => <li key={product.id}><ProductCard p={product} categories={categories} /></li>)}
      </ul>
    </div>
  );
}
