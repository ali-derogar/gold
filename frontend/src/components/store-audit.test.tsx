import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Providers, useStore } from './providers';
import { Account, Cart, Checkout, Wishlist } from './customer';
import { OrderPicker } from './order-picker';
import { AdminShell } from './admin';
import { ProductDetails } from './storefront';
import { SupportPage } from './support';
import { ProductReviews } from './reviews';
import { useLoad } from './ui';
import { readCart } from '@/lib/cart';
import type { CartLine, Order, Product, Ticket } from '@/lib/types';

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/link', () => ({ default: ({ children, href, ...props }: React.PropsWithChildren<{ href: string }>) => <a href={href} {...props}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => navigation, usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));
const specs = { weight_mg: 2200, karat: 18, sku: 'T1', size: '' };
const product: Product = { id: 'p1', slug: 'one', name: 'انگشتر اول', category_id: 'c1', price: 100000, compare_price: 0, images: ['/one.webp'], description: 'محصول آزمایشی', active: true, featured: false, stock: 2, ...specs };
const line: CartLine = { product_id: 'p1', name: product.name, quantity: 1, image: '/one.webp', price: 100000, slug: 'one', ...specs };
const account = { id: 'u1', name: 'مشتری تست', phone: '09121112222', role: 'customer', phone_verified: true, addresses: [] };
const address = { id: 'a1', name: account.name, phone: account.phone, province: 'تهران', city: 'تهران', address: 'خیابان آزمایشی، پلاک دوازده', postal_code: '1234567890' };
const order: Order = { id: 'o1', number: 'VG-NEW', status: 'pending', items: [line], subtotal: 100000, shipping: 85000, discount: 0, total: 185000, coupon: '', address, phone: account.phone, created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 1800000).toISOString(), tracking_code: '', note: '' };
const response = (data: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }));
function Inspector() { const { user, cart, wishlist, refreshUser, logout, add } = useStore(); return <><div data-testid="actor">{user?.id || "guest"}</div><output data-testid="cart">{JSON.stringify(cart)}</output><output data-testid="wishes">{JSON.stringify(wishlist)}</output><button onClick={refreshUser}>تعویض حساب تست</button><button onClick={logout}>خروج تست</button><button onClick={() => { add(product, 1); add(product, 1); add(product, 1); }}>افزودن سریع تست</button></>; }
const wrap = (ui: React.ReactNode) => render(<Providers>{ui}<Inspector /></Providers>);
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); navigation.push.mockClear(); vi.stubGlobal('fetch', vi.fn(() => response({}, 401))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Cart identity and persistence', () => {
  it('changes and removes only the selected product when pack identifiers are shared', async () => {
    const second = { ...line, product_id: 'p2', name: 'انگشتر دوم', price: 200000, slug: 'two' };
    localStorage.setItem('zarrin-cart', JSON.stringify([line, second]));
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.includes('/cart/quote')) { const items = JSON.parse(options?.body as string).items.map((item: CartLine) => ({ ...(item.product_id === 'p1' ? line : second), quantity: item.quantity })); return response({ items, subtotal: 300000, shipping: 0, discount: 0, total: 300000 }); }
      return response({}, 401);
    }));
    const user = userEvent.setup(); wrap(<Cart />);
    const row = (await screen.findAllByText('انگشتر دوم'))[0].closest('.cart-line') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: 'افزایش تعداد' }));
    await waitFor(() => expect(JSON.parse(screen.getByTestId('cart').textContent! ).map((l: CartLine) => l.quantity)).toEqual([1, 2]));
    await user.click(within(row).getByRole('button', { name: 'حذف' }));
    await waitFor(() => expect(JSON.parse(screen.getByTestId('cart').textContent!)).toEqual([line]));
  });
  it('handles rapid additions without exceeding available stock', async () => {
    const user = userEvent.setup(); wrap(<div />);
    await user.click(screen.getByRole('button', { name: 'افزودن سریع تست' }));
    expect(JSON.parse(screen.getByTestId('cart').textContent!)[0].quantity).toBe(2);
    expect(screen.getByText('تعداد انتخابی بیشتر از موجودی محصول است')).toBeTruthy();
  });
  it('keeps the cart usable when browser storage is unavailable', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage blocked'); });
    const user = userEvent.setup(); wrap(<div />);
    await user.click(screen.getByRole('button', { name: 'افزودن سریع تست' }));
    expect(JSON.parse(screen.getByTestId('cart').textContent!)[0].quantity).toBe(2);
  });
});

describe('Account separation and data freshness', () => {
  it('ignores an expired response from the previous account after another account signs in', async () => {
    let current = account, finishOld!: (response: Response) => void;
    function PrivateOrders() { const { user } = useStore(); const orders = useLoad<{ label: string }>(user ? '/orders' : null); return <div>{orders.data?.label}</div>; }
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(current);
      if (url.endsWith('/orders')) return current.id === 'u1' ? new Promise<Response>(resolve => { finishOld = resolve; }) : response({ label: 'سفارش‌های حساب دوم' });
      return response([]);
    }));
    const user = userEvent.setup(); wrap(<PrivateOrders />);
    await waitFor(() => expect(finishOld).toBeDefined());
    current = { ...account, id: 'u2' };
    await user.click(screen.getByRole('button', { name: 'تعویض حساب تست' }));
    expect(await screen.findByText('سفارش‌های حساب دوم')).toBeTruthy();
    await act(async () => finishOld(new Response(JSON.stringify({ detail: 'نشست قبلی منقضی شد' }), { status: 401 })));
    expect(screen.getByTestId('actor').textContent).toBe('u2');
    expect(screen.getByText('سفارش‌های حساب دوم')).toBeTruthy();
  });
  it('removes private orders and an unsaved address draft when the signed-in account changes', async () => {
    let current = { ...account, addresses: [address] }, resolveOld!: (response: Response) => void, calls = 0;
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(current);
      if (url.includes('/orders?')) {
        if (current.id === 'u1') return response({ items: [order], page: 1, pages: 1, total: 1, counts: { pending: 1 } });
        return ++calls === 1 ? new Promise<Response>(resolve => { resolveOld = resolve; }) : response({ items: [], page: 1, pages: 1, total: 0, counts: {} });
      }
      return response([]);
    }));
    const user = userEvent.setup(); wrap(<Account />);
    expect(await screen.findByText('VG-NEW')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'آدرس‌ها' }));
    await user.click(screen.getByRole('button', { name: 'ویرایش' }));
    await user.type(screen.getByLabelText('شهر'), ' خصوصی');
    current = { ...account, id: 'u2', name: 'مشتری دوم', addresses: [] };
    await user.click(screen.getByRole('button', { name: 'تعویض حساب تست' }));
    await waitFor(() => expect(screen.getByTestId('actor').textContent).toBe('u2'));
    expect(screen.queryByLabelText('شهر')).toBeNull();
    expect(screen.queryByText('VG-NEW')).toBeNull();
    await act(async () => resolveOld(new Response(JSON.stringify({ items: [], page: 1, pages: 1, total: 0, counts: {} }))));
    await user.click(screen.getByRole('button', { name: 'آدرس‌ها' }));
    await user.click(screen.getByRole('button', { name: 'افزودن آدرس' }));
    expect((screen.getByLabelText('شهر') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('نام و نام خانوادگی') as HTMLInputElement).value).toBe('مشتری دوم');
  });
  it('loads each account wishlist from the server without importing a previous account cache', async () => {
    let current = account;
    localStorage.setItem('zarrin-wishes:guest', JSON.stringify(['legacy-guest']));
    const fetcher = vi.fn((url: string) => url.endsWith('/me') ? response(current) : url.endsWith('/me/wishlist') ? response([{ ...product, id: current.id === 'u1' ? 'first-account' : 'second-account' }]) : response({}));
    vi.stubGlobal('fetch', fetcher); const user = userEvent.setup(); wrap(<div />);
    await waitFor(() => expect(screen.getByTestId('wishes').textContent).toBe('["first-account"]'));
    current = { ...account, id: 'u2' };
    await user.click(screen.getByRole('button', { name: 'تعویض حساب تست' }));
    await waitFor(() => expect(screen.getByTestId('wishes').textContent).toBe('["second-account"]'));
    expect(fetcher.mock.calls.some(([url]) => url.includes('/wishlist/'))).toBe(false);
    await user.click(screen.getByRole('button', { name: 'خروج تست' }));
    await waitFor(() => expect(screen.getByTestId('wishes').textContent).toBe('["legacy-guest"]'));
  });
  it('does not restore a logged-out session when an older account refresh finishes late', async () => {
    let calls = 0, resolveOld!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return ++calls === 1 ? response(account) : new Promise<Response>(resolve => { resolveOld = resolve; });
      if (url.endsWith('/me/wishlist')) return response([product]);
      return response({});
    }));
    const user = userEvent.setup(); wrap(<div />);
    await waitFor(() => expect(screen.getByTestId('actor').textContent).toBe('u1'));
    await user.click(screen.getByRole('button', { name: 'تعویض حساب تست' }));
    await user.click(screen.getByRole('button', { name: 'خروج تست' }));
    await waitFor(() => expect(screen.getByTestId('actor').textContent).toBe('guest'));
    await act(async () => resolveOld(new Response(JSON.stringify(account), { status: 200 })));
    expect(screen.getByTestId('actor').textContent).toBe('guest');
    expect(screen.getByTestId('wishes').textContent).toBe('[]');
  });
  it('clears previous record details immediately when a request path changes', async () => {
    let resolveSecond!: (value: Response) => void;
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/first') ? response({ name: 'گفتگوی قبلی' }) : new Promise<Response>(resolve => { resolveSecond = resolve; })));
    let oldSetter!: (value: { name: string }) => void;
    function Probe({ path }: { path: string }) { const data = useLoad<{ name: string }>(path); if (path === '/first') oldSetter = data.setData; return <div>{data.data?.name || 'در حال دریافت رکورد جدید'}</div>; }
    const view = render(<Probe path="/first" />);
    expect(await screen.findByText('گفتگوی قبلی')).toBeTruthy();
    view.rerender(<Probe path="/second" />);
    expect(screen.queryByText('گفتگوی قبلی')).toBeNull();
    resolveSecond(new Response(JSON.stringify({ name: 'گفتگوی جدید' }), { status: 200 }));
    expect(await screen.findByText('گفتگوی جدید')).toBeTruthy();
    await act(async () => oldSetter({ name: 'پاسخ قدیمی' }));
    expect(screen.queryByText('پاسخ قدیمی')).toBeNull();
    expect(screen.getByText('گفتگوی جدید')).toBeTruthy();
  });
});

describe('Complete order history and recovery', () => {
  it('keeps new packs added to the cart during checkout in another tab', async () => {
    localStorage.setItem('zarrin-cart', JSON.stringify([line]));
    let finishOrder!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return response({ ...account, addresses: [address], default_address_id: address.id });
      if (url.endsWith('/store')) return response({ payment_provider: 'development' });
      if (url.endsWith('/cart/quote')) return response(order);
      if (url.endsWith('/orders')) return new Promise<Response>(resolve => { finishOrder = resolve; });
      if (url.endsWith('/pay')) return response({ detail: 'خطای درگاه آزمایشی' }, 502);
      return response([]);
    }));
    const user = userEvent.setup();
    wrap(<Checkout coupon="" />);
    const submit = await screen.findByRole('button', { name: 'ثبت سفارش و پرداخت آزمایشی' });
    await user.click(screen.getByRole('checkbox', { name: /قوانین خرید/ }));
    await user.click(submit);
    await waitFor(() => expect(finishOrder).toBeDefined());

    const extra = { ...line, product_id: 'p2', slug: 'two' };
    localStorage.setItem('zarrin-cart', JSON.stringify([{ ...line, quantity: 3 }, extra]));
    await act(async () => finishOrder(new Response(JSON.stringify(order), { status: 201 })));
    await waitFor(() => expect(JSON.parse(localStorage.getItem('zarrin-cart')!)).toEqual([
      { ...line, quantity: 2 }, extra,
    ]));
  });

  it('does not clear the new account cart or start its payment when an old checkout response arrives', async () => {
    localStorage.setItem('zarrin-cart', JSON.stringify([line]));
    let current = { ...account, addresses: [address], default_address_id: address.id }, finishOrder!: (response: Response) => void;
    const fetcher = vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(current);
      if (url.endsWith('/store')) return response({ payment_provider: 'development', development: true });
      if (url.endsWith('/cart/quote')) return response(order);
      if (url.endsWith('/orders')) return new Promise<Response>(resolve => { finishOrder = resolve; });
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher); const user = userEvent.setup(); wrap(<Checkout coupon="" />);
    await screen.findByRole('button', { name: /ثبت سفارش و پرداخت آزمایشی/ });
    await user.click(screen.getByRole('checkbox', { name: /قوانین خرید/ }));
    await user.click(screen.getByRole('button', { name: /ثبت سفارش و پرداخت آزمایشی/ }));
    await waitFor(() => expect(finishOrder).toBeDefined());
    current = { ...current, id: 'u2' };
    await user.click(screen.getByRole('button', { name: 'تعویض حساب تست' }));
    await waitFor(() => expect(screen.getByTestId('actor').textContent).toBe('u2'));
    await act(async () => finishOrder(new Response(JSON.stringify(order), { status: 201 })));
    expect(JSON.parse(screen.getByTestId('cart').textContent!)).toEqual([line]);
    expect(fetcher.mock.calls.some(([url]) => url.endsWith('/pay'))).toBe(false);
    expect(navigation.push).not.toHaveBeenCalled();
  });
  it('uses full-history counts, pagination and server search in the customer account', async () => {
    const fetcher = vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(account);
      if (url.includes('/orders?')) {
        const params = new URL(url, 'http://localhost').searchParams;
        return response({ items: [{ ...order, number: params.get('q') ? 'VG-SEARCH-OLD' : params.get('page') === '2' ? 'VG-OLD-124' : 'VG-NEW' }], page: Number(params.get('page')), pages: params.get('q') ? 1 : 13, total: params.get('q') ? 1 : 125, counts: { pending: 117, delivered: 8 } });
      }
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher); const user = userEvent.setup(); wrap(<Account />);
    expect(await screen.findByText('۱۱۷')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'سفارش‌ها' }));
    await user.click(await screen.findByRole('button', { name: 'بعدی' }));
    expect(await screen.findByText('VG-OLD-124')).toBeTruthy();
    await user.type(screen.getByLabelText('جستجوی سفارش‌های من'), 'POST-124');
    await user.click(screen.getByRole('button', { name: 'جستجو' }));
    expect(await screen.findByText('VG-SEARCH-OLD')).toBeTruthy();
    expect(fetcher.mock.calls.some(([url]) => url.includes('page=1') && url.includes('q=POST-124'))).toBe(true);
  });

  it('keeps an older selected order available in the support form while paging and searching', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(account);
      if (url.endsWith('/orders/old-order')) return response({ ...order, id: 'old-order', number: 'VG-OLDER-ORDER' });
      if (url.includes('/orders?')) return response({ items: [order], total: 125, page: 1, pages: 13, counts: {} });
      return response([]);
    }));
    wrap(<OrderPicker value="old-order" required onChange={() => {}} />);
    expect(await screen.findByRole('option', { name: /VG-OLDER-ORDER/ })).toBeTruthy();
    expect((screen.getByLabelText('سفارش مرتبط') as HTMLSelectElement).value).toBe('old-order');
    expect(screen.getByRole('button', { name: 'بعدی' })).toBeTruthy();
  });

  it('starts a new order search on the first page even if pagination is used while typing', async () => {
    const fetcher = vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(account);
      if (url.includes('/orders?')) {
        const params = new URL(url, 'http://localhost').searchParams;
        return response({ items: [order], total: 30, page: Number(params.get('page')), pages: 3, counts: {} });
      }
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher);
    wrap(<OrderPicker value="" required onChange={() => {}} />);
    const next = await screen.findByRole('button', { name: 'بعدی' });
    fireEvent.change(screen.getByLabelText('جستجوی سفارش مرتبط'), { target: { value: 'VG-NEW' } });
    fireEvent.click(next);
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => url.includes('q=VG-NEW'))).toBe(true));
    const searchRequest = fetcher.mock.calls.find(([url]) => url.includes('q=VG-NEW'))![0];
    expect(new URL(searchRequest, 'http://localhost').searchParams.get('page')).toBe('1');
  });

  it('continues payment recovery after order creation when session storage cannot be cleared', async () => {
    localStorage.setItem('zarrin-cart', JSON.stringify([line]));
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('Storage blocked'); });
    const fetcher = vi.fn((url: string) => {
      if (url.endsWith('/me')) return response({ ...account, addresses: [address], default_address_id: address.id });
      if (url.endsWith('/store')) return response({ payment_provider: 'development', development: true });
      if (url.endsWith('/cart/quote') || url.endsWith('/orders')) return response(order);
      if (url.endsWith('/orders/o1/pay')) return response({ detail: 'درگاه در دسترس نیست' }, 502);
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher); const user = userEvent.setup(); wrap(<Checkout coupon="" />);
    const submit = await screen.findByRole('button', { name: /ثبت سفارش و پرداخت آزمایشی/ });
    await user.click(screen.getByRole('checkbox', { name: /قوانین خرید/ }));
    await user.click(submit);
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/account/orders/o1'));
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/orders')).length).toBe(1);
    expect(JSON.parse(screen.getByTestId('cart').textContent!)).toEqual([]);
  });

  it('shows a recoverable server error instead of an empty wishlist when product loading fails', async () => {
    localStorage.setItem('zarrin-wishes:guest', JSON.stringify(['p1']));
    let failed = true;
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/products/p1') ? failed ? response({ detail: 'دریافت کالا موقتاً ممکن نیست' }, 503) : response(product) : response({}, 401)));
    const user = userEvent.setup(); wrap(<Wishlist />);
    expect(await screen.findByText('دریافت کالا موقتاً ممکن نیست')).toBeTruthy();
    expect(screen.queryByText('هنوز چیزی اینجا ذخیره نکردی')).toBeNull();
    failed = false;
    await user.click(screen.getByRole('button', { name: 'تلاش دوباره' }));
    expect(await screen.findByRole('heading', { name: 'انگشتر اول' })).toBeTruthy();
  });
});

describe('Discovery and product presentation', () => {
  it('previews the selected product photo and opens its size guide', async () => {
    const user = userEvent.setup();
    wrap(<ProductDetails p={{ ...product, images: ['/first.webp', '/second.webp'], size_guide: 'قطر داخلی ۱۷ میلی‌متر' }} categories={[]} related={[]} />);
    await user.click(screen.getByText('راهنمای اندازه'));
    expect(screen.getByText('قطر داخلی ۱۷ میلی‌متر').closest('details')?.open).toBe(true);
    await user.click(screen.getByRole('button', { name: 'نمای ۲' }));
    expect(within(screen.getByRole('button', { name: 'بزرگ‌نمایی تصویر' })).getByRole('img').getAttribute('src')).toBe('/second.webp');
  });

});

describe('Customer support and verified reviews', () => {
  it('refreshes an open conversation without discarding a draft reply', async () => {
    const user = userEvent.setup();
    const ticket: Ticket = {
      id: 't1', subject: 'راهنمای سایز', kind: 'question', status: 'open', order_id: '', order_number: '',
      name: account.name, phone: account.phone, created_at: order.created_at, updated_at: order.created_at,
      messages: [{ id: 'm1', author: 'customer', body: 'لطفاً اندازه را بررسی کنید.', created_at: order.created_at }],
    };
    let updated = ticket;
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(account);
      if (url.endsWith('/me/tickets/t1')) return response(updated);
      if (url.endsWith('/me/tickets')) return response([updated]);
      return response([]);
    }));
    wrap(<SupportPage />);

    await user.click(await screen.findByRole('button', { name: /راهنمای سایز/ }));
    const draft = 'یک پرسش تکمیلی دارم.';
    await user.type(await screen.findByLabelText('پیام شما'), draft);
    updated = { ...ticket, status: 'answered', messages: [...ticket.messages, {
      id: 'm2', author: 'admin', body: 'اندازه‌ها بررسی شدند.', created_at: order.created_at,
    }] };
    await user.click(screen.getByRole('button', { name: 'دریافت پیام‌های تازه' }));
    expect(await screen.findByText('اندازه‌ها بررسی شدند.')).toBeTruthy();
    expect(screen.getByLabelText<HTMLTextAreaElement>('پیام شما').value).toBe(draft);
  });

  it('only offers purchase guidance and order follow-up and keeps the selected order', async () => {
    const user = userEvent.setup(); let ticket: Ticket | null = null;
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response(account);
      if (url.includes('/orders?')) return response({ items: [{ id: 'o1', number: 'VG1', status: 'delivered', created_at: new Date().toISOString() }], page: 1, pages: 1, total: 1, counts: { delivered: 1 } });
      if (url.endsWith('/orders/o1')) return response({ id: 'o1', number: 'VG1', status: 'delivered', created_at: new Date().toISOString() });
      if (url.endsWith('/me/tickets') && options?.method === 'POST') {
        const body = JSON.parse(options.body as string);
        ticket = { id: 't1', subject: body.subject, kind: body.kind, status: 'open', order_id: body.order_id, order_number: 'VG1', name: account.name, phone: account.phone, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), messages: [{ id: 'm1', author: 'customer', body: body.message, created_at: new Date().toISOString() }] };
        return response(ticket, 201);
      }
      if (url.endsWith('/me/tickets/t1')) return response(ticket);
      if (url.endsWith('/me/tickets')) return response(ticket ? [ticket] : []);
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher); wrap(<SupportPage orderId="o1" />);
    const topics = await screen.findByLabelText<HTMLSelectElement>('موضوع درخواست');
    expect([...topics.options].map((option) => option.value)).toEqual(['question', 'order']);
    expect(topics.value).toBe('order');
    await user.type(await screen.findByLabelText('عنوان'), 'بررسی اندازه سفارش');
    await user.type(screen.getByLabelText('شرح درخواست'), 'سایز سفارش برای من مناسب نیست و راهنمایی می‌خواهم.');
    await user.type(screen.getByLabelText('جستجوی سفارش مرتبط'), 'VG1{Enter}');
    expect(ticket).toBeNull();
    await user.click(screen.getByRole('button', { name: 'ثبت درخواست' }));
    expect(await screen.findByText('سایز سفارش برای من مناسب نیست و راهنمایی می‌خواهم.')).toBeTruthy();
    expect(ticket).toMatchObject({ kind: 'order', order_id: 'o1', status: 'open' });
    expect(screen.getByLabelText('پیام شما')).toBeTruthy();
  });

  it('keeps the support draft open while a new ticket is being submitted', async () => {
    const user = userEvent.setup();
    const previous = {
      id: 't0', subject: 'گفتگوی قبلی', kind: 'question', status: 'open', order_id: '', order_number: '',
      name: account.name, phone: account.phone, created_at: order.created_at, updated_at: order.created_at,
      messages: [],
    } satisfies Ticket;
    let finish!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response(account);
      if (url.endsWith('/me/tickets') && options?.method === 'POST') {
        return new Promise<Response>(resolve => { finish = resolve; });
      }
      if (url.endsWith('/me/tickets')) return response([previous]);
      return response([]);
    }));
    wrap(<SupportPage />);

    const oldTicket = await screen.findByRole<HTMLButtonElement>('button', { name: /گفتگوی قبلی/ });
    const newTicket = screen.getByRole<HTMLButtonElement>('button', { name: 'درخواست جدید' });
    await user.click(newTicket);
    await user.type(screen.getByLabelText('عنوان'), 'راهنمای خرید');
    const draft = 'برای انتخاب سایز راهنمایی می‌خواهم.';
    await user.type(screen.getByLabelText('شرح درخواست'), draft);
    await user.click(screen.getByRole('button', { name: 'ثبت درخواست' }));
    expect(oldTicket.disabled).toBe(true);
    expect(newTicket.disabled).toBe(true);

    await act(async () => finish(new Response(JSON.stringify({ detail: 'ثبت درخواست انجام نشد' }), { status: 503 })));
    expect(await screen.findByText('ثبت درخواست انجام نشد')).toBeTruthy();
    expect(screen.getByLabelText<HTMLTextAreaElement>('شرح درخواست').value).toBe(draft);
    expect(oldTicket.disabled).toBe(false);
    expect(newTicket.disabled).toBe(false);
  });
  it('submits an eligible review for moderation before publication', async () => {
    const user = userEvent.setup(); let saved: unknown = null;
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response(account);
      if (url.endsWith('/me/reviews/p1')) return response({ can_review: true, review: saved });
      if (url.endsWith('/products/p1/reviews')) return response({ items: [], count: 0, average: 0 });
      if (url.endsWith('/products/p1/review') && options?.method === 'PUT') { saved = { ...JSON.parse(options.body as string), id: 'r1', status: 'pending' }; return response(saved); }
      return response([]);
    }));
    wrap(<ProductReviews productId="p1" />);
    await user.type(await screen.findByLabelText('متن دیدگاه'), 'کیفیت خوب و اندازه مناسبی دارد.');
    await user.selectOptions(screen.getByLabelText('امتیاز'), '4');
    await user.click(screen.getByRole('button', { name: 'ثبت دیدگاه' }));
    expect(await screen.findByText('در انتظار بررسی')).toBeTruthy();
    expect(saved).toMatchObject({ rating: 4, message: 'کیفیت خوب و اندازه مناسبی دارد.', status: 'pending' });
  });

  it('enables saving an existing review only when its text or rating changes', async () => {
    const user = userEvent.setup();
    const review = { id: 'r1', rating: 4, message: 'کیفیت خوب و اندازه مناسبی دارد.', status: 'approved' };
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(account);
      if (url.endsWith('/me/reviews/p1')) return response({ can_review: true, review });
      return response({ items: [], count: 0, average: 0 });
    }));
    wrap(<ProductReviews productId="p1" />);

    const save = await screen.findByRole<HTMLButtonElement>('button', { name: 'ذخیره دیدگاه' });
    expect(save.disabled).toBe(true);
    await user.selectOptions(screen.getByLabelText('امتیاز'), '3');
    expect(save.disabled).toBe(false);
    await user.selectOptions(screen.getByLabelText('امتیاز'), '4');
    expect(save.disabled).toBe(true);
  });
});


describe('Admin fulfillment', () => {
  it('lists support without exchange and return filters', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return response({ ...account, role: 'admin' });
      if (url.includes('/admin/tickets?')) return response({ items: [], total: 0, page: 1, pages: 1 });
      return response([]);
    }));
    wrap(<AdminShell section={['support']} />);
    expect(await screen.findByRole('heading', { name: 'پشتیبانی' })).toBeTruthy();
    const filter = screen.getByLabelText<HTMLSelectElement>('نوع درخواست');
    expect([...filter.options].map((option) => option.value)).toEqual(['', 'question', 'order']);
  });

  it('paginates all orders and searches on the server rather than the loaded page', async () => {
    const fetcher = vi.fn((url: string) => {
      if (url.endsWith('/me')) return response({ ...account, role: 'admin' });
      if (url.includes('/admin/orders?')) {
        const params = new URL(url, 'http://localhost').searchParams;
        return response({ items: [{ ...order, number: params.get('q') ? 'VG-ARCHIVE-604' : params.get('page') === '2' ? 'VG-NEXT-PAGE' : 'VG-NEW' }], page: Number(params.get('page')), pages: params.get('q') ? 1 : 31, total: params.get('q') ? 1 : 605, counts: {} });
      }
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher); const user = userEvent.setup(); wrap(<AdminShell section={['orders']} />);
    await user.click(await screen.findByRole('button', { name: 'بعدی' }));
    expect(await screen.findByText('VG-NEXT-PAGE')).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: 'شماره، نام، موبایل یا کد مرسوله…' }), 'ARCHIVE-604');
    expect(await screen.findByText('VG-ARCHIVE-604')).toBeTruthy();
    expect(fetcher.mock.calls.some(([url]) => url.includes('page=1') && url.includes('q=ARCHIVE-604'))).toBe(true);
  });
  it('marks delivery without overwriting the existing postal tracking code', async () => {
    let current = { id: 'o1', number: 'VG1', status: 'shipped', created_at: new Date().toISOString(), expires_at: new Date().toISOString(), items: [line], subtotal: 100000, shipping: 85000, discount: 0, total: 185000, coupon: '', phone: account.phone, address: { name: account.name, province: 'تهران', city: 'تهران', address: 'آدرس آزمایشی', postal_code: '1234567890', phone: account.phone }, note: '', tracking_code: 'POST123456', payment: { ref_id: 'TEST1' } };
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response({ ...account, role: 'admin' });
      if (url.endsWith('/admin/orders/o1')) {
        if (options?.method === 'PATCH') { expect(JSON.parse(options.body as string)).toEqual({ status: 'delivered' }); current = { ...current, status: 'delivered' }; }
        return response(current);
      }
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher); const user = userEvent.setup(); wrap(<AdminShell section={['orders', 'o1']} />);
    await user.selectOptions(await screen.findByLabelText('وضعیت جدید'), 'delivered');
    await user.click(screen.getByRole('button', { name: 'ذخیره وضعیت' }));
    await waitFor(() => expect(current.status).toBe('delivered'));
    expect(await screen.findByText('POST123456')).toBeTruthy();
  });
});


describe('Saved retail cart', () => {
  it('preserves the saved photo and drops old pack and variant records', () => {
    const saved = { ...line, image: '/media/custom-photo.webp', quantity: 2 };
    expect(readCart([saved, { ...saved, pack_id: 'old-pack' }, { ...saved, variant_id: 'old-option' }])).toEqual([saved]);
  });
});
