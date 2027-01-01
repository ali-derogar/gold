'use client';

import { useStore } from '@/components/providers';
import { Price } from '@/components/ui';
import { MAX_CART_LINES, MAX_UNIT_QUANTITY } from '@/lib/cart';
import { grams, money, type Product, type Variant } from '@/lib/types';
import { ArrowUpLeft, ChevronDown, Feather, Gem, Minus, Plus, Ruler, ShoppingBag } from 'lucide-react';
import Link from 'next/link';
import { useId, useState, type ReactNode } from 'react';

type Showcase = { heading: ReactNode; gallery: ReactNode };

function ProductShowcase({ heading, gallery, specs, children }: Showcase & { specs?: ReactNode; children: ReactNode }) {
  return <div className="zarrin-product-showcase">
    <div className="zarrin-product-heading">{heading}{specs}</div>
    {gallery}
    <section className="zarrin-product-order" aria-label="انتخاب و خرید محصول">{children}</section>
  </div>;
}

export function PurchaseOptions({ product, showcase, selectedVariantId, onVariantChange }: {
  product: Product;
  showcase?: Showcase;
  selectedVariantId?: string;
  onVariantChange?: (variant: Variant) => void;
}) {
  const { add, authReady, cart, cartReady } = useStore();
  const group = useId();
  const [choiceId, setChoiceId] = useState('');
  const [requested, setRequested] = useState(1);
  const options = [...product.variants].sort((a, b) => a.size.localeCompare(b.size, 'fa', { numeric: true }) || a.weight_mg - b.weight_mg || a.karat - b.karat);
  const selected = options.find(option => option.id === (selectedVariantId ?? choiceId)) || options.find(option => option.stock > 0) || options[0];
  if (!selected) {
    const unavailable = <p className="stock-note">گزینه‌ای برای فروش ثبت نشده است.</p>;
    return showcase ? <ProductShowcase {...showcase}>{unavailable}</ProductShowcase> : unavailable;
  }

  const inCart = cart.find(line => line.product_id === product.id && line.variant_id === selected.id)?.quantity || 0;
  const remaining = Math.max(0, Math.min(selected.stock, MAX_UNIT_QUANTITY) - inCart);
  const cartFull = !inCart && cart.length >= MAX_CART_LINES;
  const quantity = Math.min(requested, Math.max(remaining, 1));
  const canBuy = authReady && cartReady && !cartFull && remaining > 0;
  const discount = selected.compare_price > selected.price ? Math.round((1 - selected.price / selected.compare_price) * 100) : 0;
  const hasSize = options.some(option => option.size);
  const sizeHelp = hasSize && <details className="gallery-size-help">
    <summary><Ruler size={16} /> راهنمای انتخاب سایز <ChevronDown size={15} /></summary>
    {product.size_guide && <p>{product.size_guide}</p>}
    <Link className="text-link" href="/guide#ring-size">روش اندازه‌گیری انگشتر <ArrowUpLeft size={15} /></Link>
  </details>;
  const stock = <div className="gallery-stock-line" aria-live="polite">
    <span data-available={remaining > 0}>{remaining > 0 ? `${money(remaining)} قطعه قابل خرید` : inCart > 0 ? 'موجودی این گزینه در سبد شماست' : 'این گزینه ناموجود است'}</span>
    {inCart > 0 && <Link href="/cart" className="text-link">{money(inCart)} قطعه در سبد <ArrowUpLeft size={15} /></Link>}
  </div>;
  const cartNotice = cartFull && <p className="notice">سبد خرید پر است. <Link href="/cart" className="text-link">مرور سبد</Link></p>;
  const quantityPicker = <div className="zarrin-quantity">
    <label htmlFor={`${group}-quantity`}>تعداد قطعه</label>
    <div className="atelier-stepper">
      <button type="button" aria-label="کاهش تعداد" disabled={!canBuy || quantity <= 1} onClick={() => setRequested(quantity - 1)}><Minus size={17} /></button>
      <input id={`${group}-quantity`} type="number" min={1} max={remaining || 1} value={quantity} disabled={!canBuy}
        onChange={event => setRequested(Math.max(1, Math.min(Math.trunc(Number(event.target.value)) || 1, remaining || 1)))} />
      <button type="button" aria-label="افزایش تعداد" disabled={!canBuy || quantity >= remaining} onClick={() => setRequested(quantity + 1)}><Plus size={17} /></button>
    </div>
  </div>;
  const select = (id: string) => { setChoiceId(id); setRequested(1); };
  const selectVariant = (id: string) => {
    const option = options.find(candidate => candidate.id === id);
    if (!option) return;
    select(id);
    onVariantChange?.(option);
  };
  const addSelection = () => { add(product, selected, quantity); setRequested(1); };

  if (showcase) {
    const sizes = [...new Set(options.map(option => option.size).filter(Boolean))];
    const sizedVariants = hasSize ? options.filter(option => option.size === selected.size) : options;
    const hasSizeChoices = sizes.length > 1;
    const hasWeightChoices = sizedVariants.length > 1;
    const showVariant = hasSizeChoices || hasWeightChoices;
    const sizeLabel = (value: string) => value.replace(/^سایز\s+/u, '').replace(/[0-9]/g, digit => money(Number(digit)));
    const variantLabel = (option: Variant) => `${grams(option.weight_mg)} گرم · عیار ${money(option.karat)}${option.stock <= 0 ? ' · ناموجود' : ''}`;
    return <ProductShowcase {...showcase} specs={
      <ul className="zarrin-product-specs" aria-live="polite">
        <li><Feather size={28} strokeWidth={1.45} aria-hidden="true" />وزن {grams(selected.weight_mg)} گرم</li>
        <li><Gem size={28} strokeWidth={1.45} aria-hidden="true" />عیار {money(selected.karat)}</li>
      </ul>
    }>
      <div className="zarrin-order-panel">
        <div className="zarrin-order-row" data-has-options={showVariant}>
          <div className="zarrin-order-price" aria-live="polite" aria-atomic="true">
            {quantity > 1 && <span className="zarrin-total-label">جمع {money(quantity)} قطعه</span>}
            <Price value={selected.price * quantity} compare={selected.compare_price * quantity} />
          </div>
          {showVariant && <div className="zarrin-variant-controls">
            {hasSizeChoices && <div className="zarrin-order-option">
              <label htmlFor={`${group}-size`}>سایز</label>
              <div className="zarrin-select">
                <select id={`${group}-size`} value={selected.size} onChange={event => {
                  const candidates = options.filter(option => option.size === event.target.value);
                  const next = candidates.find(option => option.stock > 0) || candidates[0];
                  if (next) selectVariant(next.id);
                }}>
                  {sizes.map(size => {
                    const unavailable = options.filter(option => option.size === size).every(option => option.stock <= 0);
                    return <option key={size} value={size}>{sizeLabel(size)}{unavailable ? ' · ناموجود' : ''}</option>;
                  })}
                </select>
                <ChevronDown size={18} aria-hidden="true" />
              </div>
            </div>}
            {hasWeightChoices && <div className="zarrin-order-option">
              <label htmlFor={`${group}-variant`}>{hasSize ? 'وزن و عیار' : 'انتخاب وزن و عیار'}</label>
              <div className="zarrin-select">
                <select id={`${group}-variant`} value={selected.id} onChange={event => selectVariant(event.target.value)}>
                  {sizedVariants.map(option => <option key={option.id} value={option.id}>{variantLabel(option)}</option>)}
                </select>
                <ChevronDown size={18} aria-hidden="true" />
              </div>
            </div>}
          </div>}
        </div>
        <button type="button" className="btn zarrin-gold-button zarrin-order-add" disabled={!canBuy} onClick={addSelection}>
          <ShoppingBag size={24} strokeWidth={1.5} aria-hidden="true" /> افزودن به سبد خرید
        </button>
      </div>
      <div className="zarrin-order-tools">{quantityPicker}{stock}</div>
      {sizeHelp}
      {cartNotice}
    </ProductShowcase>;
  }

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
                onChange={() => select(option.id)} />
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

      {sizeHelp}
      {stock}
      {cartNotice}
      <div className="gallery-buy-bar">
        {quantityPicker}
        <div className="gallery-buy-total" aria-live="polite" aria-atomic="true">
          <span>جمع انتخاب</span><strong>{money(selected.price * quantity)} تومان</strong>
        </div>
        <button type="button" className="btn gallery-add" disabled={!canBuy}
          onClick={addSelection}>
          افزودن به سبد <ShoppingBag size={19} />
        </button>
      </div>
    </div>
  );
}
