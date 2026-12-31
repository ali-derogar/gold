'use client';
import { LineContents } from '@/components/pack-contents';
import { useStore } from '@/components/providers';
import { Breadcrumb, Empty, Loading, Price } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { cartItems, cartLineKey, MAX_UNIT_QUANTITY, parseQuantity } from '@/lib/cart';
import type { CartLine, Quote } from '@/lib/types';
import { money } from '@/lib/types';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Totals } from './checkout-summary';

function stockIssue(error: unknown) {
  const detail = error instanceof ApiError && error.status === 409 ? error.detail : null;
  if (!detail || typeof detail !== 'object' || !('code' in detail) || detail.code !== 'variant_stock') return null;
  if (!('product_id' in detail) || typeof detail.product_id !== 'string' || !('variant_id' in detail) || typeof detail.variant_id !== 'string'
    || !('available_quantity' in detail) || typeof detail.available_quantity !== 'number' || !Number.isInteger(detail.available_quantity) || detail.available_quantity < 0) return null;
  return { key: cartLineKey({ product_id: detail.product_id, variant_id: detail.variant_id }), available: detail.available_quantity };
}

export function Cart() {
  const { cart, cartReady, authReady, remove, setQuantity, toast } = useStore();
  const [coupon, setCoupon] = useState(''), [applied, setApplied] = useState('');
  const [quoteState, setQuoteState] = useState<{ signature: string; value: Quote } | null>(null);
  const [quoteError, setQuoteError] = useState<{ signature: string; message: string; stock: ReturnType<typeof stockIssue> } | null>(null);
  const [stockLimits, setStockLimits] = useState(new Map<string, number>()), [quoteRevision, setQuoteRevision] = useState(0);
  const request = JSON.stringify(cartItems(cart));
  const quoteSignature = JSON.stringify([request, applied, quoteRevision]);
  const quote = quoteState?.signature === quoteSignature ? quoteState.value : null;
  const problem = quoteError?.signature === quoteSignature ? quoteError : null;
  const error = problem?.message || '';
  const busy = cart.length > 0 && !quote && !problem;
  useEffect(() => {
    setQuoteState(null); setQuoteError(null);
    if (!cart.length) { setStockLimits(new Map()); return; }
    let active = true;
    const controller = new AbortController();
    const requestedItems: ReturnType<typeof cartItems> = JSON.parse(request);
    api<Quote>('/cart/quote', { method: 'POST', body: JSON.stringify({ items: requestedItems, coupon: applied }), signal: controller.signal })
      .then(value => {
        if (!active) return;
        const limits = new Map<string, number>();
        value.items.forEach(item => { if (item.available_quantity !== undefined) limits.set(cartLineKey(item), item.available_quantity); });
        setStockLimits(limits); setQuoteState({ signature: quoteSignature, value });
      })
      .catch(failure => {
        if (!active) return;
        const stock = stockIssue(failure);
        setStockLimits(previous => {
          const limits = new Map<string, number>();
          requestedItems.forEach(item => { const key = cartLineKey(item); const available = stock?.key === key ? stock.available : previous.get(key); if (available !== undefined) limits.set(key, available); });
          return limits;
        });
        setQuoteError({ signature: quoteSignature, message: failure.message, stock });
      });
    return () => { active = false; controller.abort(); };
  }, [cart.length, request, applied, quoteSignature]);
  if (!cartReady || !authReady) return <Loading />;
  const totalPieces = cart.reduce((total, item) => total + item.quantity, 0);
  return <main className="container page-content cart-page">
    <Breadcrumb current="سبد خرید" />
    <header className="page-heading store-page-heading cart-page-heading"><div><span className="eyebrow">گالری زرین</span><h1>سبد خرید</h1><p>{cart.length ? `${money(totalPieces)} قطعه در ${money(cart.length)} گزینه` : 'گزینه‌های انتخابی شما'}</p></div><span className="page-heading-stamp" dir="ltr">ZARRIN<br />CART</span></header>
    {!cart.length ? <Empty title="سبد خرید خالی است" text="از میان زیورآلات، گزینهٔ سایز و وزن دلخواهتان را انتخاب کنید." action="دیدن محصولات" href="/shop" /> : <div className="cart-workspace">
      <section className="cart-items-panel" aria-label="محصولات سبد خرید"><div className="cart-list-heading"><h2>انتخاب‌های شما</h2><span>{money(cart.length)} گزینه</span></div>
        {cart.map(line => {
          const key = cartLineKey(line), quoted = quote?.items.find(item => cartLineKey(item) === key), item = quoted || line;
          const shortage = problem?.stock?.key === key ? problem.stock.available : undefined;
          const max = Math.min(stockLimits.get(key) ?? MAX_UNIT_QUANTITY, MAX_UNIT_QUANTITY);
          return <article className="cart-line" key={key}>
            <Link className="cart-line-image" href={'/product/' + encodeURIComponent(item.slug)}><img src={item.image || '/placeholder.svg'} alt={item.name} /></Link>
            <div className="cart-line-info"><h3><Link href={'/product/' + encodeURIComponent(item.slug)}>{item.name}</Link></h3><LineContents line={item} />
              <div className="quantity"><button type="button" disabled={line.quantity <= 1} onClick={() => setQuantity(key, line.quantity - 1)} aria-label="کاهش تعداد">−</button>
                <input key={line.quantity} className="unit-quantity" aria-label={`تعداد ${item.name}`} type="text" inputMode="numeric" maxLength={6} defaultValue={money(line.quantity).replace(/٬/g, '')} onBlur={event => {
                  const input = event.currentTarget, value = parseQuantity(input.value); input.value = money(line.quantity).replace(/٬/g, '');
                  if (!Number.isInteger(value) || value < 1 || value > MAX_UNIT_QUANTITY) toast('تعداد را به‌صورت عدد صحیح وارد کنید', true);
                  else if (value > max && value > line.quantity) toast(max ? `فقط ${money(max)} عدد موجود است` : 'این گزینه ناموجود است', true);
                  else if (value !== line.quantity) setQuantity(key, value);
                }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
                <button type="button" disabled={line.quantity >= max} onClick={() => setQuantity(key, line.quantity + 1)} aria-label="افزایش تعداد">+</button></div>
              {shortage !== undefined && shortage > 0 && shortage < line.quantity && <button type="button" className="text-link" onClick={() => setQuantity(key, max)}>کاهش به {money(max)} عدد موجود</button>}
            </div>
            <div className="cart-line-end">{quoted ? <Price value={quoted.price * line.quantity} /> : <span className="muted">{error ? 'قیمت فعلی در دسترس نیست' : 'در حال بررسی قیمت…'}</span>}
              <button type="button" className="remove-link" onClick={() => remove(key)}>{shortage === 0 ? 'حذف گزینهٔ ناموجود' : 'حذف'}</button></div>
          </article>;
        })}
        <div className="cart-tools"><form className="coupon-input" onSubmit={event => { event.preventDefault(); if (busy) return; const code = coupon.trim(); if (code !== applied) setApplied(code); else if (problem) setQuoteRevision(value => value + 1); }}>
          <input placeholder="کد تخفیف" aria-label="کد تخفیف" value={coupon} onChange={event => setCoupon(event.target.value)} /><button type="submit" disabled={busy}>اعمال کد</button>
          {applied && <button type="button" onClick={() => { setApplied(''); setCoupon(''); }}>حذف کد</button>}
        </form>{error && <div className="error-inline" role="alert">{error} <button type="button" className="text-link" onClick={() => setQuoteRevision(value => value + 1)}>تلاش دوباره</button></div>}
          <Link className="text-link" href="/shop">ادامهٔ خرید <ArrowLeft size={16} /></Link></div>
      </section>
      <aside className="cart-summary-column">{quote ? <Totals quote={quote}><Link className="btn" href={'/checkout' + (applied ? '?coupon=' + encodeURIComponent(applied) : '')}>ادامه و ثبت سفارش <ArrowLeft size={16} /></Link></Totals> : busy ? <Loading label="محاسبهٔ قیمت و موجودی…" /> : <div className="notice">برای ادامه، خطای سبد را برطرف کنید.</div>}</aside>
    </div>}
  </main>;
}
