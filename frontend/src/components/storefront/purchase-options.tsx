'use client';

import { useStore } from '@/components/providers';
import { Price } from '@/components/ui';
import { MAX_CART_LINES, MAX_UNIT_QUANTITY } from '@/lib/cart';
import { grams, money, type Product } from '@/lib/types';
import { ArrowUpLeft, ChevronDown, Minus, Plus, Ruler, ShoppingBag } from 'lucide-react';
import Link from 'next/link';
import { useId, useState } from 'react';

export function PurchaseOptions({ product }: { product: Product }) {
  const { add, authReady, cart, cartReady } = useStore();
  const group = useId();
  const [choiceId, setChoiceId] = useState('');
  const [requested, setRequested] = useState(1);
  const options = [...product.variants].sort((a, b) => a.size.localeCompare(b.size, 'fa', { numeric: true }) || a.weight_mg - b.weight_mg || a.karat - b.karat);
  const selected = options.find(option => option.id === choiceId) || options.find(option => option.stock > 0) || options[0];
  if (!selected) return <p className="stock-note">گزینه‌ای برای فروش ثبت نشده است.</p>;

  const inCart = cart.find(line => line.product_id === product.id && line.variant_id === selected.id)?.quantity || 0;
  const remaining = Math.max(0, Math.min(selected.stock, MAX_UNIT_QUANTITY) - inCart);
  const cartFull = !inCart && cart.length >= MAX_CART_LINES;
  const quantity = Math.min(requested, Math.max(remaining, 1));
  const canBuy = authReady && cartReady && !cartFull && remaining > 0;
  const discount = selected.compare_price > selected.price ? Math.round((1 - selected.price / selected.compare_price) * 100) : 0;

  return (
    <div className="gallery-purchase">
      <div className="gallery-option-summary" aria-live="polite" aria-atomic="true">
        <div><span>قیمت هر قطعه</span><Price value={selected.price} compare={selected.compare_price} /></div>
        {discount > 0 && <span className="product-saving">{money(discount)}٪ تخفیف</span>}
      </div>

      <fieldset className="gallery-option-field">
        <legend>سایز و وزن را انتخاب کنید</legend>
        <div className="gallery-options">
          {options.map(option => (
            <label className="gallery-option" key={option.id} data-unavailable={option.stock <= 0 || undefined}>
              <input type="radio" name={group} checked={selected.id === option.id}
                onChange={() => { setChoiceId(option.id); setRequested(1); }} />
              <span className="gallery-option-spec">
                <strong>{option.size || 'بدون سایز'}<span aria-hidden="true"> / </span>{grams(option.weight_mg)} گرم</strong>
                <small>{money(option.karat)} عیار</small>
              </span>
              <span className="gallery-option-value">
                <strong>{money(option.price)} تومان</strong>
                {option.stock <= 0 && <small>ناموجود</small>}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {options.some(option => option.size) && <details className="gallery-size-help">
        <summary><Ruler size={16} /> راهنمای انتخاب سایز <ChevronDown size={15} /></summary>
        {product.size_guide && <p>{product.size_guide}</p>}
        <Link className="text-link" href="/guide#ring-size">روش اندازه‌گیری انگشتر <ArrowUpLeft size={15} /></Link>
      </details>}

      <div className="gallery-stock-line" aria-live="polite">
        <span data-available={remaining > 0}>{remaining > 0 ? `${money(remaining)} قطعه قابل خرید` : inCart > 0 ? 'موجودی این گزینه در سبد شماست' : 'این گزینه ناموجود است'}</span>
        {inCart > 0 && <Link href="/cart" className="text-link">{money(inCart)} قطعه در سبد <ArrowUpLeft size={15} /></Link>}
      </div>
      {cartFull && <p className="notice">سبد خرید پر است. <Link href="/cart" className="text-link">مرور سبد</Link></p>}
      <div className="gallery-buy-bar">
        <div>
          <label htmlFor={`${group}-quantity`}>تعداد قطعه</label>
          <div className="atelier-stepper">
            <button type="button" aria-label="کاهش تعداد" disabled={!canBuy || quantity <= 1} onClick={() => setRequested(quantity - 1)}><Minus size={17} /></button>
            <input id={`${group}-quantity`} type="number" min={1} max={remaining || 1} value={quantity} disabled={!canBuy}
              onChange={event => setRequested(Math.max(1, Math.min(Math.trunc(Number(event.target.value)) || 1, remaining || 1)))} />
            <button type="button" aria-label="افزایش تعداد" disabled={!canBuy || quantity >= remaining} onClick={() => setRequested(quantity + 1)}><Plus size={17} /></button>
          </div>
        </div>
        <div className="gallery-buy-total" aria-live="polite" aria-atomic="true">
          <span>جمع انتخاب</span><strong>{money(selected.price * quantity)} تومان</strong>
        </div>
        <button type="button" className="btn gallery-add" disabled={!canBuy}
          onClick={() => { add(product, selected, quantity); setRequested(1); }}>
          افزودن به سبد <ShoppingBag size={19} />
        </button>
      </div>
    </div>
  );
}
