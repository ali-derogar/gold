'use client';
import { LineContents } from '@/components/pack-contents';
import { useStore } from '@/components/providers';
import { Breadcrumb, Empty, Loading, Price } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { cartLineKey, isUnitLine, MAX_UNIT_QUANTITY, unitItems, parseQuantity } from '@/lib/cart';
import type { Quote } from '@/lib/types';
import { money } from '@/lib/types';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { Totals } from './checkout-summary';

function stockIssue(error: unknown) {
  const detail = error instanceof ApiError && error.status === 409 ? error.detail : null;
  if (!detail || typeof detail !== 'object' || !('code' in detail) || detail.code !== 'unit_stock') return null;
  if (!('product_id' in detail) || typeof detail.product_id !== 'string'
    || !('available_quantity' in detail) || typeof detail.available_quantity !== 'number'
    || !Number.isInteger(detail.available_quantity) || detail.available_quantity < 0) return null;
  return {
    key: cartLineKey({ product_id: detail.product_id }),
    available: detail.available_quantity,
  };
}

export function Cart() {
  const { cart, cartReady, authReady, remove, setQuantity, toast } = useStore();
  const [coupon, setCoupon] = useState(''),
    [applied, setApplied] = useState(''),
    [quoteState, setQuoteState] = useState<{ signature: string; value: Quote } | null>(null),
    [quoteError, setQuoteError] = useState<{ signature: string; message: string; stock: ReturnType<typeof stockIssue> } | null>(null);
  const [stockLimits, setStockLimits] = useState(new Map<string, number>());
  const [quoteRevision, setQuoteRevision] = useState(0);
  const items = unitItems(cart);
  const request = JSON.stringify(items);
  const hasItems = items.length > 0;
  const quoteSignature = JSON.stringify([request, applied, quoteRevision]);
  const quote = quoteState?.signature === quoteSignature ? quoteState.value : null;
  const problem = quoteError?.signature === quoteSignature ? quoteError : null;
  const error = problem?.message ?? '';
  const busy = hasItems && !quote && !problem;
  useEffect(() => {
    setQuoteState(null);
    setQuoteError(null);
    if (!hasItems) {
      setStockLimits(new Map());
      return;
    }
    let active = true;
    const controller = new AbortController();
    const requestedItems: ReturnType<typeof unitItems> = JSON.parse(request);
    api<Quote>('/cart/quote', {
      method: 'POST',
      body: JSON.stringify({ items: requestedItems, coupon: applied }),
      signal: controller.signal,
    })
      .then((value) => {
        if (!active) return;
        const limits = new Map<string, number>();
        for (const item of value.items) {
          if (isUnitLine(item) && item.available_quantity !== undefined) {
            limits.set(cartLineKey(item), item.available_quantity);
          }
        }
        setStockLimits(limits);
        setQuoteState({ signature: quoteSignature, value });
      })
      .catch((e) => {
        if (!active) return;
        const stock = stockIssue(e);
        setStockLimits((previous) => {
          const limits = new Map<string, number>();
          for (const item of requestedItems) {
            const key = cartLineKey(item);
            const available = stock?.key === key ? stock.available : previous.get(key);
            if (available !== undefined) limits.set(key, available);
          }
          return limits;
        });
        setQuoteError({ signature: quoteSignature, message: e.message, stock });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [hasItems, request, applied, quoteSignature]);
  if (!cartReady || !authReady) return <Loading />;
  return (
    <main className="container page-content cart-page">
      <Breadcrumb current="سبد خرید" />
      <header className="page-heading store-page-heading cart-page-heading">
        <div>
          <h1>سبد خرید شما</h1>
          <p>
            {hasItems && `${money(items.reduce((total, item) => total + item.quantity, 0))} قطعه در سبد خرید`}
          </p>
        </div>
      </header>
      {!cart.length ? (
        <Empty title="سبد خرید خالی است" text="زیورآلات دلخواهتان را از گالری انتخاب کنید." />
      ) : (
        <div className="cart-workspace">
          <section className="cart-items-panel" aria-label="محصولات سبد خرید">
            <div className="cart-list-heading">
              <h2>محصولات سبد</h2>
              <span>{money(cart.length)} مدل</span>
            </div>
            {cart.map((line) => {
              const key = cartLineKey(line);
              const quotedLine = quote?.items.find((item) => cartLineKey(item) === key);
              const stock = problem?.stock;
              const stockShortage = stock?.key === key ? stock.available : undefined;
              const maxQuantity = Math.min(stockLimits.get(key) ?? MAX_UNIT_QUANTITY, MAX_UNIT_QUANTITY);
              return (
                <article className="cart-line" key={key}>
                  <Link
                    className="cart-line-image"
                    href={'/product/' + encodeURIComponent(line.slug)}
                  >
                    <img src={quotedLine?.image || line.image || '/placeholder.svg'} alt={line.name} />
                  </Link>
                  <div className="cart-line-info">
                    <h3>
                      <Link href={'/product/' + encodeURIComponent(line.slug)}>{line.name}</Link>
                    </h3>
                    <LineContents line={quotedLine ?? line} />
                    <div className="quantity">
                      <button type="button" disabled={line.quantity <= 1} onClick={() => setQuantity(key, line.quantity - 1)} aria-label="کاهش تعداد">−</button>
                      <input
                        key={line.quantity}
                        className="unit-quantity"
                        aria-label={`تعداد قطعه ${line.name}`}
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        defaultValue={money(line.quantity).replace(/٬/g, '')}
                        onBlur={(event) => {
                          const input = event.currentTarget;
                          const value = parseQuantity(input.value);
                          input.value = money(line.quantity).replace(/٬/g, '');
                          if (!Number.isInteger(value) || value < 1 || value > MAX_UNIT_QUANTITY) {
                            toast('تعداد قطعه را به‌صورت عدد صحیح وارد کنید', true);
                          } else if (value > maxQuantity && value > line.quantity) {
                            toast(maxQuantity ? `فقط ${money(maxQuantity)} قطعه موجود است` : 'این محصول ناموجود است', true);
                          } else if (value !== line.quantity) {
                            setQuantity(key, value);
                          }
                        }}
                        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                      />
                      <button type="button" disabled={line.quantity >= maxQuantity} onClick={() => setQuantity(key, line.quantity + 1)} aria-label="افزایش تعداد">+</button>
                    </div>
                    {stockShortage !== undefined && stockShortage > 0 && stockShortage < line.quantity && (
                      <button type="button" className="text-link" onClick={() => setQuantity(key, maxQuantity)}>
                        کاهش به {money(maxQuantity)} قطعه موجود
                      </button>
                    )}
                  </div>
                  <div className="cart-line-end">
                    {quotedLine ? (
                      <>
                        <Price value={quotedLine.price * line.quantity} />
                        {line.quantity > 1 && <small className="gold-unit-price">هر قطعه {money(quotedLine.price)} تومان</small>}
                      </>
                    ) : (
                      <span className="muted">
                        {quote || error ? 'قیمت فعلی در دسترس نیست' : 'در حال بررسی قیمت…'}
                      </span>
                    )}
                    <button
                      type="button"
                      className="remove-link"
                      onClick={() => remove(key)}
                    >
                      {stockShortage === 0 ? 'حذف محصول ناموجود' : 'حذف'}
                    </button>
                  </div>
                </article>
              );
            })}
            <div className="cart-tools">
              <form
                className="coupon-input"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (busy || !hasItems) return;
                  const code = coupon.trim();
                  if (code !== applied) setApplied(code);
                  else if (problem) setQuoteRevision((value) => value + 1);
                }}
              >
                <input
                  placeholder="کد تخفیف"
                  aria-label="کد تخفیف"
                  value={coupon}
                  onChange={(e) => setCoupon(e.target.value)}
                />
                <button type="submit" disabled={busy || !hasItems}>
                  اعمال کد
                </button>
                {applied && (
                  <button
                    type="button"
                    onClick={() => {
                      setApplied('');
                      setCoupon('');
                    }}
                  >
                    حذف
                  </button>
                )}
              </form>
              {error && (
                <div className="error-inline" role="alert">
                  {error}{' '}
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => setQuoteRevision((value) => value + 1)}
                  >
                    تلاش دوباره
                  </button>
                </div>
              )}
              <Link className="text-link" href="/shop">
                ادامه خرید <ArrowLeft size={16} />
              </Link>
            </div>
          </section>
          <aside className="cart-summary-column">
            {quote ? (
              <Totals quote={quote}>
                <Link className="btn" href={'/checkout' + (applied ? '?coupon=' + encodeURIComponent(applied) : '')}>
                  ادامه و ثبت سفارش <ArrowLeft size={16} />
                </Link>
              </Totals>
            ) : busy ? (
              <Loading label="محاسبه قیمت و موجودی…" />
            ) : (
              <div className="notice">برای ادامه خرید، خطای سبد را برطرف کنید.</div>
            )}
          </aside>
        </div>
      )}
    </main>
  );
}
