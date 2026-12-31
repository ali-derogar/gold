import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Providers, useStore } from './providers';
import { ProductDetails } from './storefront';
import { Account, Cart, Checkout, DevelopmentPayment, Login, OrderDetails } from './customer';
import { readCart } from '@/lib/cart';
import type { Address, Order, Product, User } from '@/lib/types';

vi.mock('next/link', () => ({ default: ({ children, href, ...props }: React.PropsWithChildren<{ href: string }>) => <a href={href} {...props}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));
const parts = [
  { color: 'مشکی', size: 'M', quantity: 2 },
  { color: 'مشکی', size: 'L', quantity: 2 },
  { color: 'سفید', size: 'XL', quantity: 1 },
];
const pack = { id: 'pack1', parts, piece_count: 5, stock: 3, price: 100000, compare_price: 120000 };
const product: Product = { id: 'p1', slug: 'test', name: 'هودی تست', sku: 'T1', category_id: 'c1', price: 100000, compare_price: 120000, images: ['/photo.webp'], description: 'توضیح محصول', variants: [{ id: 'v1', color: 'مشکی', hex: '#202020', size: 'L', stock: 2 }, { id: 'v2', color: 'سفید', hex: '#f5f4ef', size: 'M', stock: 0 }], active: true, featured: false, pack };
function Inspector() { const { cart, cartReady } = useStore(); return <div data-testid="cart-state">{cartReady ? JSON.stringify(cart) : ''}</div>; }
const wrap = (ui: React.ReactNode) => render(<Providers>{ui}<Inspector /></Providers>);
const response = (data: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }));
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); vi.stubGlobal('fetch', vi.fn(() => response({ detail: 'ابتدا وارد شوید' }, 401))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Product purchase', () => {
  it('shows a remaining gallery photo when the selected image is removed', async () => {
    const user = userEvent.setup();
    const pictured = { ...product, images: ['/cover.webp', '/side.webp', '/detail.webp'] };
    const view = wrap(<ProductDetails p={pictured} categories={[]} related={[]} />);
    const gallery = () => within(screen.getByRole('region', { name: 'تصاویر محصول' }));
    await user.click(gallery().getByRole('button', { name: 'تصویر قبلی' }));
    expect(gallery().getByText('3 / 3')).toBeTruthy();

    view.rerender(<Providers><ProductDetails p={{ ...pictured, images: ['/cover.webp'] }} categories={[]} related={[]} /></Providers>);
    const preview = within(gallery().getByRole('button', { name: 'بزرگ‌نمایی تصویر محصول' }));
    expect(preview.getByRole('img', { name: product.name }).getAttribute('src')).toBe('/cover.webp');
    expect(gallery().getByText('1 / 1')).toBeTruthy();
  });

  it('only shows related products when there are alternatives to the current product', () => {
    const alternative = { ...product, id: 'p2', slug: 'another-hoodie', name: 'هودی دیگر' };
    const { rerender } = wrap(<ProductDetails p={product} categories={[]} related={[product]} />);
    expect(screen.queryByRole('heading', { name: 'محصولات مشابه' })).toBeNull();

    rerender(<Providers><ProductDetails p={product} categories={[]} related={[product, alternative]} /></Providers>);
    expect(screen.getByRole('heading', { name: 'محصولات مشابه' })).toBeTruthy();
    expect(screen.getByRole('link', { name: alternative.name }).getAttribute('href')).toBe('/product/another-hoodie');
    expect(screen.queryByRole('link', { name: product.name })).toBeNull();
  });

  it('adds whole packs from Persian digits and displays the fixed five-piece composition without size selection', async () => {
    const user = userEvent.setup();
    wrap(<ProductDetails p={product} categories={[]} related={[]} />);
    await waitFor(() => expect(screen.getByTestId('cart-state').textContent).toBe('[]'));
    expect(screen.getByText('۵ قطعه در هر پک')).toBeTruthy();
    expect(screen.getByRole('list', { name: 'ترکیب پک' }).textContent).toContain('XL');
    expect(screen.queryByRole('button', { name: 'L' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'مشکی' })).toBeNull();

    const quantity = screen.getByRole('textbox', { name: 'تعداد پک' }) as HTMLInputElement;
    const add = screen.getByRole('button', { name: 'افزودن پک به سبد خرید' }) as HTMLButtonElement;
    expect(quantity.value).toBe('۱');
    await user.click(add);
    await waitFor(() => expect(JSON.parse(localStorage.getItem('zarrin-cart') || '[]')[0]).toMatchObject({
      product_id: 'p1', pack_id: 'pack1', quantity: 1, parts, piece_count: 5, price: 100000,
    }));
    await user.clear(quantity);
    await user.type(quantity, '۳');
    expect(add.disabled).toBe(true);
    await user.clear(quantity);
    await user.type(quantity, '۲');
    await user.click(add);
    expect(JSON.parse(screen.getByTestId('cart-state').textContent || '[]')[0].quantity).toBe(3);
    expect(add.disabled).toBe(true);
  });

  it('keeps a product without a configured pack visible and can save an anonymous wishlist', async () => {
    const user = userEvent.setup();
    let finishProfile!: (value: Response) => void;
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return new Promise<Response>(resolve => { finishProfile = resolve; });
      return response({ items: [], count: 0, average: 0 });
    }));
    wrap(<ProductDetails p={{ ...product, pack: undefined }} categories={[]} related={[]} />);
    expect(screen.getByText('پک هنوز آمادهٔ فروش نیست')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'تعداد پک' })).toBeNull();
    const wish = screen.getByRole<HTMLButtonElement>('button', { name: 'افزودن به علاقه‌مندی' });
    expect(wish.disabled).toBe(true);
    await act(async () => finishProfile(await response({}, 401)));
    await waitFor(() => expect(wish.disabled).toBe(false));
    await user.click(wish);
    await waitFor(() => expect(JSON.parse(localStorage.getItem('zarrin-wishes') || '[]')).toContain('p1'));
  });

  it.each([[], [{ color: 'مشکی' }, { size: 'M' }]].map(parts => ({ parts })))('can order and restore a pack with $parts', async ({ parts }) => {
    const user = userEvent.setup();
    wrap(<ProductDetails p={{ ...product, pack: { ...pack, parts, piece_count: undefined } }} categories={[]} related={[]} />);
    expect(screen.queryByText(/قطعه در هر پک/)).toBeNull();
    expect(screen.queryAllByRole('listitem').map(item => item.textContent)).toEqual(parts.length ? ['مشکی', 'M'] : []);

    await user.click(screen.getByRole('button', { name: 'افزودن پک به سبد خرید' }));
    const stored = JSON.parse(localStorage.getItem('zarrin-cart') || '[]');
    expect(readCart(stored)).toMatchObject([{ pack_id: 'pack1', parts, quantity: 1 }]);
  });
});

describe('Cart validation', () => {
  it('lets the buyer adjust a quantity to the remaining stock and blocks another increase', async () => {
    const line = { product_id: 'p1', pack_id: pack.id, parts, piece_count: 5, quantity: 3, name: product.name, image: '/photo.webp', price: 100000, slug: product.slug };
    localStorage.setItem('zarrin-cart', JSON.stringify([line]));
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (!url.endsWith('/cart/quote')) return response({}, 401);
      const { quantity } = JSON.parse(String(init?.body)).items[0];
      if (quantity > 2) return response({ detail: {
        message: 'فقط ۲ پک موجود است', code: 'pack_stock', product_id: 'p1', pack_id: pack.id, available_quantity: 2,
      } }, 409);
      return response({ items: [{ ...line, quantity, available_quantity: 2 }], subtotal: 200000, total: 200000, shipping: 0, discount: 0, coupon: '' });
    }));
    const user = userEvent.setup();
    wrap(<Cart />);
    const adjust = await screen.findByRole('button', { name: 'کاهش به ۲ پک موجود' });
    expect(screen.getByText('۳ پک، مجموعاً ۱۵ قطعه')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /ادامه و ثبت سفارش/ })).toBeNull();
    await user.click(adjust);
    expect(await screen.findByRole('link', { name: /ادامه و ثبت سفارش/ })).toBeTruthy();
    expect(screen.getByText('۲ پک، مجموعاً ۱۰ قطعه')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'افزایش تعداد' }).disabled).toBe(true);

    const quantity = screen.getByRole<HTMLInputElement>('textbox', { name: `تعداد پک ${product.name}` });
    await user.clear(quantity);
    await user.type(quantity, '۳');
    await user.tab();
    expect(quantity.value).toBe('۲');
    expect(JSON.parse(screen.getByTestId('cart-state').textContent!)[0].quantity).toBe(2);
    expect(screen.getByRole('link', { name: /ادامه و ثبت سفارش/ })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('۲ پک موجود است');
  });

  it('retains a saved retail item with an update message and link to its product', async () => {
    localStorage.setItem('zarrin-cart', JSON.stringify([{
      product_id: 'p1', variant_id: 'v1', quantity: 1, name: 'هودی تست',
      image: '/photo.webp', price: 100000, color: 'مشکی', size: 'L', slug: 'test',
    }]));
    wrap(<Cart />);
    expect(await screen.findByText(/این ردیف از سبد قبلی است/)).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'هودی تست' })[0].getAttribute('href')).toBe('/product/test');
    expect(screen.queryByRole('link', { name: /ادامه و ثبت سفارش/ })).toBeNull();
  });

  it('uses the current product name and link after a saved cart is quoted', async () => {
    const saved = { product_id: product.id, pack_id: pack.id, parts, piece_count: 5, quantity: 1, name: product.name, image: '/photo.webp', price: pack.price, slug: product.slug };
    const quoted = { ...saved, name: 'نام تازه محصول', slug: 'نام-تازه', image: '/new-photo.webp' };
    localStorage.setItem('zarrin-cart', JSON.stringify([saved]));
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/cart/quote')
      ? response({ items: [quoted], subtotal: pack.price, total: pack.price, shipping: 0, discount: 0, coupon: '' })
      : response({}, 401)));
    wrap(<Cart />);

    await screen.findByRole('link', { name: /ادامه و ثبت سفارش/ });
    const links = screen.getAllByRole('link', { name: quoted.name });
    expect(links).toHaveLength(2);
    expect(links.every(link => link.getAttribute('href') === '/product/' + encodeURIComponent(quoted.slug))).toBe(true);
    expect(screen.getByRole('img', { name: quoted.name }).getAttribute('src')).toBe(quoted.image);
  });

  it('keeps the known stock limit while recalculating the cart total', async () => {
    const line = { product_id: 'p1', pack_id: pack.id, parts, piece_count: 5, quantity: 1, name: product.name, image: '/photo.webp', price: 100000, slug: product.slug };
    localStorage.setItem('zarrin-cart', JSON.stringify([line]));
    let finishQuote!: (value: Response) => void;
    const fetcher = vi.fn((url: string, init?: RequestInit) => {
      if (!url.endsWith('/cart/quote')) return response({}, 401);
      const { quantity } = JSON.parse(String(init?.body)).items[0];
      if (quantity > 1) return new Promise<Response>((resolve) => { finishQuote = resolve; });
      return response({ items: [{ ...line, available_quantity: 2 }], subtotal: 100000, total: 100000, shipping: 0, discount: 0, coupon: '' });
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    wrap(<Cart />);

    await screen.findByRole('link', { name: /ادامه و ثبت سفارش/ });
    const increase = screen.getByRole<HTMLButtonElement>('button', { name: 'افزایش تعداد' });
    await user.click(increase);
    expect(await screen.findByText('محاسبه قیمت و موجودی…')).toBeTruthy();
    expect(increase.disabled).toBe(true);
    await user.click(increase);
    const quantities = fetcher.mock.calls.filter(([url]) => url.endsWith('/cart/quote'))
      .map(([, init]) => JSON.parse(String(init?.body)).items[0].quantity);
    expect(quantities).toEqual([1, 2]);

    await act(async () => finishQuote(await response({ items: [{ ...line, quantity: 2, available_quantity: 2 }], subtotal: 200000, total: 200000, shipping: 0, discount: 0, coupon: '' })));
    expect(await screen.findByRole('link', { name: /ادامه و ثبت سفارش/ })).toBeTruthy();
  });

  it('recalculates the price and pieces when a one-pack cart is edited to two packs', async () => {
    const line = { product_id: 'p1', pack_id: pack.id, parts, piece_count: 5, quantity: 1, name: product.name, image: '/photo.webp', price: 1, slug: product.slug };
    localStorage.setItem('zarrin-cart', JSON.stringify([line]));
    const fetcher = vi.fn((url: string, init?: RequestInit) => {
      if (!url.includes('/cart/quote')) return response({}, 401);
      const { quantity } = JSON.parse(String(init?.body)).items[0];
      const total = quantity * 100000;
      return response({ items: [{ ...line, quantity, price: 100000, line_total: total }], subtotal: total, discount: 0, shipping: 0, total, coupon: '' });
    });
    vi.stubGlobal('fetch', fetcher);
    wrap(<Cart />);
    const user = userEvent.setup();
    const field = await screen.findByRole('textbox', { name: `تعداد پک ${product.name}` });
    expect(screen.getByText('۱ پک، مجموعاً ۵ قطعه')).toBeTruthy();
    await user.clear(field);
    await user.type(field, '۲');
    await user.tab();
    expect(await screen.findByText('۲ پک، مجموعاً ۱۰ قطعه')).toBeTruthy();
    expect(await screen.findByRole('link', { name: /ادامه و ثبت سفارش/ })).toBeTruthy();
    expect(screen.getAllByText('۲۰۰٬۰۰۰').length).toBeGreaterThan(0);
    const quoteBodies = fetcher.mock.calls.filter(([url]) => url.includes('/cart/quote'));
    expect(JSON.parse(String(quoteBodies.at(-1)?.[1]?.body)).items).toEqual([{ product_id: 'p1', pack_id: pack.id, quantity: 2 }]);
  });

  it('uses server pricing and blocks checkout when stock validation fails', async () => {
    localStorage.setItem('zarrin-cart', JSON.stringify([{ product_id: 'p1', pack_id: pack.id, parts, piece_count: 5, quantity: 1, name: 'هودی تست', image: '/photo.webp', price: 1, slug: 'test' }]));
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/cart/quote') ? response({ detail: 'موجودی کافی نیست' }, 409) : response({}, 401)));
    wrap(<Cart />);
    await waitFor(() => expect(screen.getByText('موجودی کافی نیست')).toBeTruthy());
    expect(screen.queryByRole('link', { name: /ادامه و ثبت سفارش/ })).toBeNull();
  });

  it('applies a coupon with Enter and retries the same code after a quote error', async () => {
    const line = { product_id: 'p1', pack_id: pack.id, parts, piece_count: 5, quantity: 1, name: product.name, image: '/photo.webp', price: 100000, slug: product.slug };
    localStorage.setItem('zarrin-cart', JSON.stringify([line]));
    const attempts: string[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (!url.endsWith('/cart/quote')) return response({}, 401);
      const { coupon } = JSON.parse(String(init?.body));
      if (coupon) {
        attempts.push(coupon);
        if (attempts.length === 1) return response({ detail: 'بررسی کد موقتاً انجام نشد' }, 503);
      }
      const discount = coupon ? 10000 : 0;
      return response({ items: [line], subtotal: 100000, total: 100000 - discount, shipping: 0, discount, coupon });
    }));
    const user = userEvent.setup();
    wrap(<Cart />);

    await screen.findByRole('link', { name: /ادامه و ثبت سفارش/ });
    await user.type(screen.getByRole('textbox', { name: 'کد تخفیف' }), 'SAVE10{Enter}');
    await screen.findByText('بررسی کد موقتاً انجام نشد');
    await user.click(screen.getByRole('button', { name: 'اعمال کد' }));

    const checkout = await screen.findByRole('link', { name: /ادامه و ثبت سفارش/ });
    expect(attempts).toEqual(['SAVE10', 'SAVE10']);
    expect(checkout.getAttribute('href')).toBe('/checkout?coupon=SAVE10');
  });
});

describe('Phone login', () => {
  it('shows an expired SMS code and lets the buyer request a new one without verifying it', async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    let requests = 0;
    const verify = vi.fn(() => response({}, 400));
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/auth/otp')) {
        requests += 1;
        return response({ development_code: requests === 1 ? '123456' : '654321', retry_after: 60, expires_in: 120 });
      }
      if (url.endsWith('/auth/verify')) return verify();
      return response({}, 401);
    }));
    try {
      const user = userEvent.setup();
      wrap(<Login />);
      await user.type(screen.getByLabelText('شماره موبایل'), '09121112222');
      await user.click(screen.getByRole('button', { name: 'دریافت کد ورود' }));
      const input = await screen.findByLabelText<HTMLInputElement>('کد ورود');
      await user.type(input, '123456');

      clock.mockReturnValue(start + 120_000);
      fireEvent(document, new Event('visibilitychange'));
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'تأیید و ورود' }).disabled).toBe(true);
      expect(screen.getByText('مهلت استفاده از این کد تمام شده است.')).toBeTruthy();
      expect(verify).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'ارسال مجدد کد' }));
      await screen.findByText('654321');
      expect(input.value).toBe('');
    } finally {
      clock.mockRestore();
    }
  });

  it('reopens the code form for the same mobile number without sending another SMS', async () => {
    const user = userEvent.setup();
    const requests: string[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (!url.endsWith('/auth/otp')) return response({}, 401);
      requests.push(JSON.parse(String(options?.body)).phone);
      return response({ development_code: '123456', retry_after: 60, expires_in: 120 });
    }));
    wrap(<Login />);
    await user.type(screen.getByLabelText('شماره موبایل'), '۰۹۱۲ ۱۱۱-۲۲۲۲');
    await user.click(screen.getByRole('button', { name: 'دریافت کد ورود' }));
    await screen.findByLabelText('کد ورود');
    await user.click(screen.getByRole('button', { name: 'ویرایش شماره' }));
    const phone = screen.getByLabelText('شماره موبایل');
    await user.clear(phone);
    await user.type(phone, '+۹۸ ۹۱۲ ۱۱۱ ۲۲۲۲');
    await user.click(screen.getByRole('button', { name: 'ادامه با کد دریافت‌شده' }));
    await screen.findByText('123456');
    expect(requests).toEqual(['09121112222']);
  });

  it('requests an OTP and verifies the entered code before refreshing the session', async () => {
    const user = userEvent.setup(), success = vi.fn(); let loggedIn = false;
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/auth/otp')) return response({ development_code: '123456', retry_after: 60 });
      if (url.endsWith('/auth/verify')) { expect(JSON.parse(options?.body as string)).toEqual({ phone: '09121112222', code: '123456' }); loggedIn = true; return response({ id: 'u1', phone: '09121112222', role: 'customer' }); }
      if (url.endsWith('/me')) return loggedIn ? response({ id: 'u1', name: '', phone: '09121112222', role: 'customer' }) : response({}, 401);
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher);
    wrap(<Login onSuccess={success} />);
    await user.type(screen.getByLabelText('شماره موبایل'), '09121112222');
    await user.click(screen.getByRole('button', { name: /دریافت کد ورود/ }));
    await waitFor(() => expect(screen.getByLabelText('کد ورود')).toBeTruthy());
    expect(screen.getByText('123456')).toBeTruthy();
    await user.type(screen.getByLabelText('کد ورود'), '123456');
    await user.click(screen.getByRole('button', { name: /تأیید و ورود/ }));
    await waitFor(() => expect(success).toHaveBeenCalledOnce());
  });

  it('clears the entered OTP after a new code is sent', async () => {
    const user = userEvent.setup();
    let requests = 0;
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (!url.endsWith('/auth/otp')) return response({}, 401);
      requests += 1;
      if (requests === 2) return response({ detail: 'ارسال پیامک انجام نشد' }, 502);
      return response({ development_code: requests === 1 ? '123456' : '654321', retry_after: 1 });
    }));
    wrap(<Login />);

    await user.type(screen.getByLabelText('شماره موبایل'), '09121112222');
    await user.click(screen.getByRole('button', { name: 'دریافت کد ورود' }));
    const code = await screen.findByLabelText<HTMLInputElement>('کد ورود');
    await user.type(code, '123456');
    const resend = await screen.findByRole('button', { name: 'ارسال مجدد کد' }, { timeout: 3000 });
    await user.click(resend);
    await screen.findByRole('alert');
    expect(code.value).toBe('123456');
    await user.click(resend);

    await screen.findByText('654321');
    expect(code.value).toBe('');
  });
});

const address: Address = { id: 'a1', name: 'مشتری تست', phone: '09121112222', province: 'تهران', city: 'تهران', address: 'خیابان آزمایشی، پلاک ۱۲', postal_code: '1234567890' };
const customer: User = { id: 'u1', name: 'مشتری تست', phone: '09121112222', role: 'customer', phone_verified: true, addresses: [address], default_address_id: 'a1' };
const order: Order = { id: 'o1', number: 'VGTEST123', status: 'verifying', items: [{ product_id: 'p1', pack_id: pack.id, parts, piece_count: 5, name: 'هودی تست', image: '/photo.webp', price: 100000, quantity: 1, slug: 'test' }], subtotal: 100000, discount: 0, shipping: 85000, total: 185000, coupon: '', address, note: '', phone: customer.phone, created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 1800000).toISOString(), tracking_code: '', payment: { authority: 'TEST-AUTH', provider: 'zarinpal' } };

describe('Development payment', () => {
  it.each([
    ['paid', 'این سفارش قبلاً پرداخت شده است'],
    ['cancelled', 'این سفارش لغو شده است'],
    ['pending', 'مهلت پرداخت این سفارش تمام شده است'],
  ] as const)('shows the status instead of offering payment for an unavailable %s order', async (status, message) => {
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(customer);
      if (url.endsWith('/store')) return response({ development: true, payment_provider: 'development' });
      if (url.endsWith('/orders/o1')) return response({
        ...order,
        status,
        expires_at: status === 'pending' ? new Date(Date.now() - 1000).toISOString() : order.expires_at,
        payment: { ...order.payment, provider: 'development' },
      });
      return response([]);
    }));
    wrap(<DevelopmentPayment id="o1" />);

    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /شبیه‌سازی پرداخت موفق/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'مشاهدهٔ جزئیات سفارش' }).getAttribute('href')).toBe('/account/orders/o1');
  });
});

describe('Account management', () => {
  it('accepts a formatted recipient number pasted into the address form', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(customer);
      if (url.includes('/orders?')) return response({ items: [], total: 0, page: 1, pages: 1, counts: {} });
      return response([]);
    }));
    wrap(<Account />);
    await user.click(await screen.findByRole('button', { name: 'آدرس‌ها' }));
    await user.click(screen.getByRole('button', { name: 'ویرایش' }));
    const phone = screen.getByLabelText<HTMLInputElement>('شماره موبایل گیرنده');
    await user.clear(phone);
    await user.paste('+۹۸ ۹۱۲-۱۱۱-۲۲۲۲');
    expect(phone.value).toBe('09121112222');
    expect(phone.checkValidity()).toBe(true);
  });

  it('edits an existing address through PUT and refreshes the saved account', async () => {
    let account = structuredClone(customer); const user = userEvent.setup();
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me/addresses/a1') && options?.method === 'PUT') { const value = JSON.parse(options.body as string); account = { ...account, addresses: [value] }; return response(value); }
      if (url.endsWith('/me')) return response(account);
      if (url.includes('/orders?')) return response({ items: [], total: 0, page: 1, pages: 1, counts: {} });
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher); wrap(<Account />);
    await user.click(await screen.findByRole('button', { name: 'آدرس‌ها' }));
    await user.click(screen.getByRole('button', { name: 'ویرایش' }));
    await user.clear(screen.getByLabelText('شهر')); await user.type(screen.getByLabelText('شهر'), 'کرج');
    await user.click(screen.getByRole('button', { name: 'ذخیره آدرس' }));
    await waitFor(() => expect(screen.getByText('مشتری تست — کرج')).toBeTruthy());
    expect(fetcher.mock.calls.some(([url, options]) => url.endsWith('/me/addresses/a1') && options?.method === 'PUT')).toBe(true);
    expect(fetcher.mock.calls.some(([url, options]) => url.endsWith('/me/addresses') && options?.method === 'POST')).toBe(false);
  });
});

describe('Checkout review', () => {
  it('reuses the pending order key after a lost response even when the buyer edits the form', async () => {
    localStorage.setItem('zarrin-cart', JSON.stringify(order.items));
    const attempts: { idempotency_key: string; note: string }[] = [];
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response(customer);
      if (url.endsWith('/store')) return response({ payment_provider: 'development' });
      if (url.endsWith('/cart/quote')) return response(order);
      if (url === '/api/orders' && options?.method === 'POST') {
        attempts.push(JSON.parse(String(options.body)));
        if (attempts.length === 1) return Promise.reject(new TypeError('Connection closed'));
        return response({ ...order, status: 'pending', payment: null }, 201);
      }
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    wrap(<Checkout coupon="" />);

    const submit = await screen.findByRole('button', { name: 'ثبت سفارش و پرداخت آزمایشی' });
    await user.click(screen.getByRole('checkbox', { name: /قوانین خرید/ }));
    await user.click(submit);
    await screen.findByText(/ارتباط با سرور برقرار نشد/);
    await user.type(screen.getByLabelText('توضیحات سفارش (اختیاری)'), 'توضیح تازه');
    await user.click(submit);

    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toMatchObject({ idempotency_key: attempts[0].idempotency_key, note: 'توضیح تازه' });
    expect(await screen.findByText(/سفارش ثبت شده است/)).toBeTruthy();
    expect(fetcher.mock.calls.some(([url]) => url.endsWith('/pay'))).toBe(false);
  });

  it.each(['cancelled', 'expired'])('allows a new checkout when the recovered order is %s', async (status) => {
    localStorage.setItem('zarrin-cart', JSON.stringify(order.items));
    const previousKey = 'previous-checkout-test-key';
    sessionStorage.setItem('zarrin-checkout', JSON.stringify({ key: previousKey, signature: JSON.stringify({ user: customer.id }) }));
    let submittedKey: string | undefined;
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response(customer);
      if (url.endsWith('/store')) return response({ payment_provider: 'development' });
      if (url.endsWith(`/orders/checkout/${previousKey}`)) return response({ ...order, status });
      if (url.endsWith('/cart/quote')) return response(order);
      if (url === '/api/orders' && options?.method === 'POST') {
        submittedKey = JSON.parse(String(options.body)).idempotency_key;
        return response({ ...order, status: 'pending', payment: null }, 201);
      }
      if (url.endsWith('/pay')) return response({ detail: 'درگاه آزمایشی' }, 502);
      return response([]);
    }));
    const user = userEvent.setup();
    wrap(<Checkout coupon="" />);

    const submit = await screen.findByRole('button', { name: 'ثبت سفارش و پرداخت آزمایشی' });
    expect(JSON.parse(screen.getByTestId('cart-state').textContent ?? '[]')).toHaveLength(1);
    await user.click(screen.getByRole('checkbox', { name: /قوانین خرید/ }));
    await user.click(submit);
    expect(submittedKey).toBeTruthy();
    expect(submittedKey).not.toBe(previousKey);
    await screen.findByText('درگاه آزمایشی');
  });

  it('recovers a saved order after the creation response is lost and checkout is reopened', async () => {
    localStorage.setItem('zarrin-cart', JSON.stringify(order.items));
    let committedKey: string | null = null;
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response(customer);
      if (url.endsWith('/store')) return response({ payment_provider: 'development' });
      if (url.endsWith('/cart/quote')) {
        return committedKey ? response({ detail: 'موجودی کافی نیست' }, 409) : response(order);
      }
      if (url === '/api/orders' && options?.method === 'POST') {
        committedKey = JSON.parse(String(options.body)).idempotency_key;
        return Promise.reject(new TypeError('Connection closed before receiving the response'));
      }
      if (url === `/api/orders/checkout/${committedKey}`) return response({ ...order, status: 'pending', payment: null });
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    const page = wrap(<Checkout coupon="" />);
    const submit = await screen.findByRole('button', { name: 'ثبت سفارش و پرداخت آزمایشی' });
    await user.click(screen.getByRole('checkbox', { name: /قوانین خرید/ }));
    await user.click(submit);
    await screen.findByText(/ارتباط با سرور برقرار نشد/);
    expect(committedKey).toBeTruthy();
    page.unmount();

    wrap(<Checkout coupon="" />);
    const recovered = await screen.findByRole('link', { name: 'مشاهدهٔ سفارش' });
    expect(recovered.getAttribute('href')).toBe('/account/orders/o1');
    await waitFor(() => expect(screen.getByTestId('cart-state').textContent).toBe('[]'));
    expect(sessionStorage.getItem('zarrin-checkout')).toBeNull();
    expect(fetcher.mock.calls.filter(([url]) => url === '/api/orders')).toHaveLength(1);
    expect(fetcher.mock.calls.filter(([url]) => url === '/api/cart/quote')).toHaveLength(1);
    expect(fetcher.mock.calls.some(([url]) => url.endsWith('/pay'))).toBe(false);
  });

  it('starts order creation and payment once when two submits arrive before the form renders busy', async () => {
    localStorage.setItem('zarrin-cart', JSON.stringify(order.items));
    let finishOrder!: (value: Response) => void;
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response(customer);
      if (url.endsWith('/store')) return response({ payment_provider: 'development' });
      if (url.endsWith('/cart/quote')) return response(order);
      if (url.endsWith('/orders') && options?.method === 'POST') {
        return new Promise<Response>((resolve) => { finishOrder = resolve; });
      }
      if (url.endsWith('/orders/o1/pay')) return response({ detail: 'درگاه آزمایشی' }, 502);
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    wrap(<Checkout coupon="" />);

    const submit = await screen.findByRole<HTMLButtonElement>('button', { name: 'ثبت سفارش و پرداخت آزمایشی' });
    await user.click(screen.getByRole('checkbox', { name: /قوانین خرید/ }));
    expect(submit.disabled).toBe(false);
    const form = submit.form!;
    act(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/orders'))).toHaveLength(1);
    await act(async () => finishOrder(await response({ ...order, status: 'pending', payment: null }, 201)));
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/orders/o1/pay'))).toHaveLength(1);
  });

  it('verifies the existing account phone and saves its name before it creates the order', async () => {
    let account = { ...customer, name: '', phone_verified: false };
    const user = userEvent.setup();
    const changes: string[] = [];
    localStorage.setItem('zarrin-cart', JSON.stringify(order.items));
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/auth/otp')) {
        expect(JSON.parse(options?.body as string)).toEqual({ phone: customer.phone });
        return response({ development_code: '123456' });
      }
      if (url.endsWith('/auth/verify')) {
        expect(JSON.parse(options?.body as string)).toEqual({ phone: customer.phone, code: '123456' });
        account = { ...account, phone_verified: true };
        changes.push('verify');
        return response(account);
      }
      if (url.endsWith('/me') && options?.method === 'PATCH') {
        account = { ...account, ...JSON.parse(options.body as string) };
        changes.push('profile');
        return response(account);
      }
      if (url.endsWith('/me')) return response(account);
      if (url.endsWith('/store')) return response({ payment_provider: 'development', development: true });
      if (url.endsWith('/cart/quote')) return response(order);
      if (url.endsWith('/orders') && options?.method === 'POST') {
        changes.push('order');
        return response({ ...order, status: 'pending', payment: null }, 201);
      }
      if (url.endsWith('/orders/o1/pay')) {
        changes.push('payment');
        return response({ detail: 'درگاه آزمایشی' }, 502);
      }
      return response([]);
    }));
    wrap(<Checkout coupon="" />);
    await user.click(await screen.findByRole('button', { name: 'دریافت کد تأیید' }));
    await user.type(await screen.findByLabelText('کد تأیید شماره حساب'), '123456');
    await user.click(screen.getByRole('button', { name: 'تأیید شماره موبایل' }));
    const submit = await screen.findByRole<HTMLButtonElement>('button', { name: 'ثبت سفارش و پرداخت آزمایشی' });
    await user.click(screen.getByRole('checkbox', { name: /قوانین خرید/ }));
    expect(submit.disabled).toBe(true);
    await user.type(screen.getByLabelText('نام و نام خانوادگی حساب'), 'مشتری آزمایشی');
    expect(submit.disabled).toBe(false);
    await user.click(submit);
    await waitFor(() => expect(changes).toEqual(['verify', 'profile', 'order', 'payment']));
  });

  it('refreshes a changed total and waits for a new confirmation before payment', async () => {
    localStorage.setItem('zarrin-cart', JSON.stringify(order.items));
    const updated = { ...order, total: 225000, shipping: 125000 };
    const attemptedAmounts: number[] = [];
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response(customer);
      if (url.endsWith('/store')) return response({ payment_provider: 'development' });
      if (url.endsWith('/cart/quote')) return response(attemptedAmounts.length ? updated : order);
      if (url.endsWith('/orders')) {
        attemptedAmounts.push(JSON.parse(String(options?.body)).expected_total);
        return attemptedAmounts.length === 1
          ? response({ detail: 'مبلغ سفارش تغییر کرده است' }, 409)
          : response({ ...updated, status: 'pending' }, 201);
      }
      if (url.endsWith('/pay')) return response({ detail: 'درگاه آزمایشی' }, 502);
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    wrap(<Checkout coupon="" />);
    const agreement = await screen.findByRole<HTMLInputElement>('checkbox', { name: /قوانین خرید/ });
    const submit = () => screen.getByRole<HTMLButtonElement>('button', { name: 'ثبت سفارش و پرداخت آزمایشی' });
    await screen.findByText('۱۸۵٬۰۰۰');
    await user.click(agreement);
    await user.click(submit());
    expect(await screen.findByText('مبلغ سفارش تغییر کرده است')).toBeTruthy();
    await screen.findByText('۲۲۵٬۰۰۰');
    expect(agreement.checked).toBe(false);
    expect(submit().disabled).toBe(true);
    expect(fetcher.mock.calls.some(([url]) => url.endsWith('/pay'))).toBe(false);
    await user.click(agreement);
    await user.click(submit());
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => url.endsWith('/pay'))).toBe(true));
    expect(attemptedAmounts).toEqual([185000, 225000]);
  });

  it('requires confirmation again when the cart changes in another tab', async () => {
    localStorage.setItem('zarrin-cart', JSON.stringify(order.items));
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response(customer);
      if (url.endsWith('/store')) return response({ payment_provider: 'development' });
      if (url.endsWith('/cart/quote')) {
        const quantity = JSON.parse(String(options?.body)).items[0].quantity;
        const subtotal = 100000 * quantity;
        return response({ ...order, items: [{ ...order.items[0], quantity }], subtotal, total: subtotal + order.shipping });
      }
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    wrap(<Checkout coupon="" />);

    const agreement = await screen.findByRole<HTMLInputElement>('checkbox', { name: /قوانین خرید/ });
    const submit = () => screen.getByRole<HTMLButtonElement>('button', { name: 'ثبت سفارش و پرداخت آزمایشی' });
    await screen.findByText('۱۸۵٬۰۰۰');
    await user.click(agreement);
    expect(submit().disabled).toBe(false);

    const changedCart = JSON.stringify([{ ...order.items[0], quantity: 2 }]);
    localStorage.setItem('zarrin-cart', changedCart);
    fireEvent(window, new StorageEvent('storage', { key: 'zarrin-cart', newValue: changedCart }));

    await screen.findByText('۲۸۵٬۰۰۰');
    expect(agreement.checked).toBe(false);
    expect(submit().disabled).toBe(true);
    await user.click(agreement);
    expect(submit().disabled).toBe(false);
  });

  it('loads the default address, labels test payments, requires agreement and resets when choosing a new address', async () => {
    const user = userEvent.setup(); localStorage.setItem('zarrin-cart', JSON.stringify(order.items));
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(customer);
      if (url.endsWith('/store')) return response({ payment_provider: 'development', development: true });
      if (url.endsWith('/cart/quote')) return response(order);
      return response([]);
    }));
    wrap(<Checkout coupon="" />);
    const button = await screen.findByRole('button', { name: /ثبت سفارش و پرداخت آزمایشی/ });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect((screen.getByLabelText('شهر') as HTMLInputElement).value).toBe('تهران'));
    expect(screen.getByText('در محیط آزمایشی مبلغی از حساب کسر نمی‌شود.')).toBeTruthy();
    const agreement = screen.getByRole('checkbox', { name: /قوانین خرید/ });
    expect(button.previousElementSibling?.contains(agreement)).toBe(true);
    expect(screen.getByRole('link', { name: '۳. پرداخت' }).getAttribute('href')).toBe(`#${agreement.id}`);
    await user.click(agreement);
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    await user.selectOptions(screen.getByLabelText('انتخاب آدرس ذخیره‌شده'), '');
    expect((screen.getByLabelText('شهر') as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('checkbox', { name: /این آدرس برای خریدهای بعدی/ })).toBeTruthy();
  });

  it('uses the refreshed version of a selected saved address and asks for a new selection when it is removed', async () => {
    localStorage.setItem('zarrin-cart', JSON.stringify(order.items));
    const alternative = { ...address, id: 'a2', city: 'شیراز' };
    let current: User = { ...customer, addresses: [address, alternative] };
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(current);
      if (url.endsWith('/store')) return response({ payment_provider: 'development' });
      if (url.endsWith('/cart/quote')) return response(order);
      return response([]);
    }));
    const user = userEvent.setup();
    wrap(<Checkout coupon="" />);

    const city = await screen.findByLabelText<HTMLInputElement>('شهر');
    const selection = screen.getByLabelText<HTMLSelectElement>('انتخاب آدرس ذخیره‌شده');
    await waitFor(() => expect(selection.value).toBe(address.id));
    await screen.findByText('۱۸۵٬۰۰۰');
    await user.click(screen.getByRole('checkbox', { name: /قوانین خرید/ }));
    const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'ثبت سفارش و پرداخت آزمایشی' });
    await waitFor(() => expect(submit.disabled).toBe(false));
    current = { ...current, addresses: [{ ...address, city: 'کرج' }, alternative] };
    fireEvent.focus(window);
    await waitFor(() => expect(city.value).toBe('کرج'));
    expect(selection.value).toBe(address.id);

    current = { ...current, addresses: [alternative], default_address_id: alternative.id };
    fireEvent.focus(window);
    await screen.findByText(/آدرس انتخاب‌شده حذف شده است/);
    expect(city.value).toBe('');
    expect(selection.value).toBe('');
    expect(submit.disabled).toBe(true);
    await user.selectOptions(selection, alternative.id!);
    expect(city.value).toBe('شیراز');
    expect(screen.queryByText(/آدرس انتخاب‌شده حذف شده است/)).toBeNull();
    await waitFor(() => expect(submit.disabled).toBe(false));
  });

  it('does not request saving an edited shipping address when the address book is full', async () => {
    localStorage.setItem('zarrin-cart', JSON.stringify(order.items));
    const addresses = Array.from({ length: 10 }, (_, index) => ({ ...address, id: `a${index + 1}` }));
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response({ ...customer, addresses });
      if (url.endsWith('/store')) return response({ payment_provider: 'development' });
      if (url.endsWith('/cart/quote')) return response(order);
      if (url.endsWith('/orders')) return response({ detail: 'پایان آزمون ثبت سفارش' }, 422);
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    wrap(<Checkout coupon="" />);

    const city = await screen.findByLabelText<HTMLInputElement>('شهر');
    await waitFor(() => expect(city.value).toBe('تهران'));
    await user.clear(city);
    await user.type(city, 'کرج');
    expect(screen.queryByRole('checkbox', { name: /این آدرس برای خریدهای بعدی/ })).toBeNull();
    await screen.findByText('۱۸۵٬۰۰۰');
    await user.click(screen.getByRole('checkbox', { name: /قوانین خرید/ }));
    await user.click(screen.getByRole('button', { name: 'ثبت سفارش و پرداخت آزمایشی' }));

    await screen.findByText('پایان آزمون ثبت سفارش');
    const request = fetcher.mock.calls.find(([url]) => url.endsWith('/orders'))?.[1];
    expect(JSON.parse(String(request?.body))).toMatchObject({ address: { city: 'کرج' }, save_address: false });
  });
});

describe('Payment return', () => {
  it('links each order item to its product by ID, including legacy items without a slug', async () => {
    const legacy = { product_id: 'legacy-product', variant_id: 'v1', quantity: 1, name: 'پالتوی قدیمی', image: '', price: 200000, color: 'مشکی', size: 'L' };
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(customer);
      if (url.endsWith('/orders/o1')) return response({ ...order, status: 'delivered', items: [...order.items, legacy] });
      return response([]);
    }));
    wrap(<OrderDetails id="o1" />);

    const current = await screen.findByRole('link', { name: order.items[0].name });
    expect(current.getAttribute('href')).toBe('/product/id/p1');
    expect(within(current).getByRole('heading', { name: order.items[0].name })).toBeTruthy();
    expect(current.querySelector('img')?.getAttribute('src')).toBe('/photo.webp');
    expect(screen.getByRole('link', { name: legacy.name }).getAttribute('href')).toBe('/product/id/legacy-product');
  });

  it('keeps retrying payment and cancelling an order mutually exclusive', async () => {
    let finishPayment!: (value: Response) => void;
    const fetcher = vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(customer);
      if (url.endsWith('/orders/o1')) return response({ ...order, status: 'pending', payment: null });
      if (url.endsWith('/orders/o1/pay')) return new Promise<Response>((resolve) => { finishPayment = resolve; });
      return response({ ok: true });
    });
    vi.stubGlobal('fetch', fetcher);
    wrap(<OrderDetails id="o1" />);

    const pay = await screen.findByRole<HTMLButtonElement>('button', { name: 'پرداخت سفارش' });
    const cancel = screen.getByRole('button', { name: 'لغو سفارش' });
    act(() => {
      pay.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      pay.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      cancel.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/pay'))).toHaveLength(1);
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/cancel'))).toHaveLength(0);

    await act(async () => finishPayment(await response({ detail: 'درگاه موقتاً در دسترس نیست' }, 502)));
    expect((await screen.findByRole('alert')).textContent).toContain('درگاه موقتاً در دسترس نیست');
    expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'پرداخت سفارش' })).disabled).toBe(false);
  });

  it('cancels the gateway request when the customer leaves the order details page', async () => {
    let paymentSignal: AbortSignal | null | undefined;
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response(customer);
      if (url.endsWith('/orders/o1')) return response({ ...order, status: 'pending', payment: null });
      if (url.endsWith('/orders/o1/pay')) {
        paymentSignal = options?.signal;
        return new Promise<Response>((_, reject) => {
          paymentSignal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
        });
      }
      return response({});
    }));
    const user = userEvent.setup();
    const view = wrap(<OrderDetails id="o1" />);

    await user.click(await screen.findByRole('button', { name: 'پرداخت سفارش' }));
    expect(paymentSignal?.aborted).toBe(false);
    view.unmount();
    expect(paymentSignal?.aborted).toBe(true);
  });

  it('removes the payment action at the deadline and checks until the reservation is released', async () => {
    vi.useFakeTimers();
    try {
      const pending = { ...order, status: 'pending', payment: null, expires_at: new Date(Date.now() + 1000).toISOString() };
      let current = pending;
      const fetcher = vi.fn((url: string) => {
        if (url.endsWith('/me')) return response(customer);
        if (url.endsWith('/orders/o1')) return response(current);
        return response([]);
      });
      vi.stubGlobal('fetch', fetcher);
      await act(async () => { wrap(<OrderDetails id="o1" />); });
      expect(screen.getByRole('button', { name: 'پرداخت سفارش' })).toBeTruthy();

      await act(async () => { await vi.advanceTimersByTimeAsync(1001); });
      expect(screen.queryByRole('button', { name: 'پرداخت سفارش' })).toBeNull();
      expect(screen.getByText(/مهلت پرداخت تمام شده/)).toBeTruthy();
      expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/orders/o1'))).toHaveLength(2);

      current = { ...pending, status: 'expired' };
      await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
      expect(screen.getByText('مهلت پرداخت این سفارش تمام شده است')).toBeTruthy();

      await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
      expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/orders/o1'))).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('holds the order in verification and shows success only after a server confirmation', async () => {
    const user = userEvent.setup(); let current = structuredClone(order);
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(customer);
      if (url.endsWith('/orders/o1/verify-payment')) { current = { ...current, status: 'paid', payment: { ...current.payment!, ref_id: '123456' } }; return response(current); }
      if (url.endsWith('/orders/o1')) return response(current);
      return response([]);
    }));
    wrap(<OrderDetails id="o1" />);
    expect(await screen.findByText('در حال بررسی نتیجه پرداخت')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'پرداخت سفارش' })).toBeNull();
    expect(screen.queryByText('پرداخت سفارش تأیید شده است')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'بررسی مجدد نتیجه پرداخت' }));
    expect(await screen.findByText('پرداخت سفارش تأیید شده است')).toBeTruthy();
    expect(screen.queryByText('در حال بررسی نتیجه پرداخت')).toBeNull();
    expect(screen.getByRole('link', { name: 'پشتیبانی این سفارش' }).getAttribute('href')).toBe('/support?order=o1');
    expect(screen.queryByRole('link', { name: /تعویض|مرجوعی/ })).toBeNull();
  });

  it('keeps a confirmed payment visible when an older background request finishes late', async () => {
    vi.useFakeTimers();
    try {
      let reads = 0;
      let finishPoll!: (value: Response) => void;
      let pollSignal: AbortSignal | null | undefined;
      const paid = { ...order, status: 'paid', payment: { ...order.payment!, ref_id: '123456' } };
      vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
        if (url.endsWith('/me')) return response(customer);
        if (url.endsWith('/orders/o1/verify-payment')) return response(paid);
        if (url.endsWith('/orders/o1')) {
          if (++reads === 1) return response(order);
          pollSignal = options?.signal;
          return new Promise<Response>((resolve) => { finishPoll = resolve; });
        }
        return response([]);
      }));
      await act(async () => { wrap(<OrderDetails id="o1" />); });
      await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
      expect(reads).toBe(2);
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'بررسی مجدد نتیجه پرداخت' })); });
      expect(screen.getByText('پرداخت سفارش تأیید شده است')).toBeTruthy();

      await act(async () => finishPoll(await response(order)));
      expect(screen.getByText('پرداخت سفارش تأیید شده است')).toBeTruthy();
      expect(pollSignal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
