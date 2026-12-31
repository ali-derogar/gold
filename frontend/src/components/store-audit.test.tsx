import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Providers, useStore } from './providers';
import { Account, Cart, Checkout, Track, Wishlist } from './customer';
import { OrderPicker } from './order-picker';
import { AdminShell } from './admin';
import { Shop, ProductDetails } from './storefront';
import { SupportPage } from './support';
import { ProductReviews } from './reviews';
import { useLoad } from './ui';
import { AUTH_CHANGE_KEY } from '@/lib/api';
import { readCart } from '@/lib/cart';
import type { CartLine, Order, Product, Ticket } from '@/lib/types';

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/link', () => ({ default: ({ children, href, ...props }: React.PropsWithChildren<{ href: string }>) => <a href={href} {...props}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => navigation, usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));
const parts = [{ color: 'مشکی', size: 'L', quantity: 2 }];
const pack = { id: 'shared', parts, piece_count: 2, stock: 2, price: 100000, compare_price: 0 };
const product: Product = { id: 'p1', slug: 'one', name: 'هودی اول', sku: 'T1', category_id: 'c1', price: 100000, compare_price: 0, images: ['/one.webp'], description: 'محصول آزمایشی', variants: [{ id: 'shared', color: 'مشکی', hex: '#202020', size: 'L', stock: 2 }], active: true, featured: false, pack };
const line: CartLine = { product_id: 'p1', pack_id: 'shared', parts, piece_count: 2, name: 'هودی اول', quantity: 1, image: '/one.webp', price: 100000, slug: 'one' };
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
    const second = { ...line, product_id: 'p2', name: 'هودی دوم', price: 200000, slug: 'two' };
    localStorage.setItem('zarrin-cart', JSON.stringify([line, second]));
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.includes('/cart/quote')) { const items = JSON.parse(options?.body as string).items.map((item: CartLine) => ({ ...(item.product_id === 'p1' ? line : second), quantity: item.quantity })); return response({ items, subtotal: 300000, shipping: 0, discount: 0, total: 300000 }); }
      return response({}, 401);
    }));
    const user = userEvent.setup(); wrap(<Cart />);
    const row = (await screen.findAllByText('هودی دوم'))[0].closest('.cart-line') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: 'افزایش تعداد' }));
    await waitFor(() => expect(JSON.parse(screen.getByTestId('cart').textContent! ).map((l: CartLine) => l.quantity)).toEqual([1, 2]));
    await user.click(within(row).getByRole('button', { name: 'حذف' }));
    await waitFor(() => expect(JSON.parse(screen.getByTestId('cart').textContent!)).toEqual([line]));
  });
  it('handles rapid additions without exceeding available stock', async () => {
    const user = userEvent.setup(); wrap(<div />);
    await user.click(screen.getByRole('button', { name: 'افزودن سریع تست' }));
    expect(JSON.parse(screen.getByTestId('cart').textContent!)[0].quantity).toBe(2);
    expect(screen.getByText('تعداد انتخابی بیشتر از موجودی پک است')).toBeTruthy();
  });
  it('keeps the cart usable when browser storage is unavailable', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage blocked'); });
    const user = userEvent.setup(); wrap(<div />);
    await user.click(screen.getByRole('button', { name: 'افزودن سریع تست' }));
    expect(JSON.parse(screen.getByTestId('cart').textContent!)[0].quantity).toBe(2);
  });
});

describe('Account separation and data freshness', () => {
  it('discards account data when another tab changes the login even if reloading the profile fails', async () => {
    let nextProfile = response(account);
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/me') ? nextProfile : response([])));
    wrap(<div />);
    await waitFor(() => expect(screen.getByTestId('actor').textContent).toBe('u1'));

    let finishOldProfile!: (value: Response) => void;
    nextProfile = new Promise(resolve => { finishOldProfile = resolve; });
    fireEvent.focus(window);
    localStorage.setItem(AUTH_CHANGE_KEY, 'changed-in-another-tab');
    nextProfile = response({ detail: 'دریافت حساب انجام نشد' }, 503);
    fireEvent(window, new StorageEvent('storage', { key: AUTH_CHANGE_KEY, newValue: 'changed-in-another-tab' }));
    await act(async () => finishOldProfile(await response(account)));
    expect(screen.getByTestId('actor').textContent).toBe('guest');

    nextProfile = response({ ...account, id: 'u2' });
    fireEvent.focus(window);
    await waitFor(() => expect(screen.getByTestId('actor').textContent).toBe('u2'));
  });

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
    localStorage.setItem('zarrin-wishes', JSON.stringify(['legacy-guest']));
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

  it('keeps guest favorites in sync with changes from another tab', async () => {
    const key = 'zarrin-wishes:guest';
    localStorage.setItem(key, JSON.stringify(['p1']));
    wrap(<div />);
    await waitFor(() => expect(screen.getByTestId('wishes').textContent).toBe('["p1"]'));

    const updated = JSON.stringify(['p1', 'p2']);
    localStorage.setItem(key, updated);
    fireEvent(window, new StorageEvent('storage', { key, newValue: updated }));
    expect(screen.getByTestId('wishes').textContent).toBe(updated);

    localStorage.clear();
    fireEvent(window, new StorageEvent('storage', { key: null }));
    expect(screen.getByTestId('wishes').textContent).toBe('[]');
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
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/products/p1?by=id') ? failed ? response({ detail: 'دریافت کالا موقتاً ممکن نیست' }, 503) : response(product) : response({}, 401)));
    const user = userEvent.setup(); wrap(<Wishlist />);
    expect(await screen.findByText('دریافت کالا موقتاً ممکن نیست')).toBeTruthy();
    expect(screen.queryByText('هنوز چیزی اینجا ذخیره نکردی')).toBeNull();
    failed = false;
    await user.click(screen.getByRole('button', { name: 'تلاش دوباره' }));
    expect(await screen.findByRole('heading', { name: 'هودی اول' })).toBeTruthy();
  });

  it('loads a guest wish by product ID even when another product uses it as a slug', async () => {
    localStorage.setItem('zarrin-wishes:guest', '["p1"]');
    const sameSlug = { ...product, id: 'p2', slug: 'p1', name: 'محصول دیگر' };
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/products/p1?by=id')) return response(product);
      if (url.endsWith('/products/p1')) return response(sameSlug);
      return response({}, 401);
    }));
    wrap(<Wishlist />);

    expect(await screen.findByRole('heading', { name: product.name })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: sameSlug.name })).toBeNull();
  });

  it('shows the account wishlist loading and lets the buyer retry a failed list request', async () => {
    let finishList!: (value: Response) => void;
    let requests = 0;
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(account);
      if (url.endsWith('/me/wishlist')) {
        if (++requests === 1) return new Promise<Response>(resolve => { finishList = resolve; });
        return response([product]);
      }
      if (url.endsWith('/products/p1?by=id')) return response(product);
      return response([]);
    }));
    const user = userEvent.setup();
    wrap(<Wishlist />);
    await waitFor(() => expect(finishList).toBeDefined());
    expect(screen.queryByText('هنوز چیزی اینجا ذخیره نکردی')).toBeNull();
    expect(screen.getByText('در حال دریافت اطلاعات…')).toBeTruthy();

    await act(async () => finishList(await response({ detail: 'فهرست حساب موقتاً در دسترس نیست' }, 503)));
    expect(await screen.findByText('فهرست حساب موقتاً در دسترس نیست')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'تلاش دوباره' }));
    expect(await screen.findByRole('heading', { name: product.name })).toBeTruthy();
    expect(requests).toBe(2);
  });

  it('merges the guest list after retrying a failed account load', async () => {
    localStorage.setItem('zarrin-wishes:guest', '["p1"]');
    let signedIn = false;
    let imported = 0;
    let requests = 0;
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return signedIn ? response(account) : response({}, 401);
      if (url.endsWith('/me/wishlist')) {
        if (++requests === 1) return response({ detail: 'فهرست حساب موقتاً در دسترس نیست' }, 503);
        return response(imported ? [product] : []);
      }
      if (url.endsWith('/me/wishlist/p1') && options?.method === 'PUT') {
        imported += 1;
        return response({ ok: true });
      }
      if (url.endsWith('/products/p1?by=id')) return response(product);
      return response([]);
    }));
    const user = userEvent.setup();
    wrap(<Wishlist />);
    await screen.findByRole('heading', { name: product.name });

    signedIn = true;
    await user.click(screen.getByRole('button', { name: 'تعویض حساب تست' }));
    await screen.findByText('فهرست حساب موقتاً در دسترس نیست');
    expect(imported).toBe(0);
    await user.click(screen.getByRole('button', { name: 'تلاش دوباره' }));
    await screen.findByRole('heading', { name: product.name });
    expect(imported).toBe(1);
    expect(localStorage.getItem('zarrin-wishes:guest')).toBe('[]');
  });

  it('lets the buyer retry only the guest wishes that could not be transferred', async () => {
    const second = { ...product, id: 'p2', name: 'هودی دوم' };
    localStorage.setItem('zarrin-wishes:guest', '["p1","p2"]');
    let signedIn = false;
    const imported = new Set<string>();
    const attempts: string[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return signedIn ? response(account) : response({}, 401);
      if (url.endsWith('/me/wishlist')) return response([product, second].filter(item => imported.has(item.id)));
      if (url.includes('/me/wishlist/') && options?.method === 'PUT') {
        const id = url.split('/').at(-1)!;
        if (id === second.id && !attempts.includes(id)) {
          attempts.push(id);
          return response({ detail: 'انتقال علاقه‌مندی موقتاً انجام نشد' }, 503);
        }
        attempts.push(id);
        imported.add(id);
        return response({ ok: true });
      }
      if (url.endsWith('/products/p1?by=id')) return response(product);
      if (url.endsWith('/products/p2?by=id')) return response(second);
      return response([]);
    }));
    const user = userEvent.setup();
    wrap(<Wishlist />);
    await screen.findByRole('heading', { name: second.name });

    signedIn = true;
    await user.click(screen.getByRole('button', { name: 'تعویض حساب تست' }));
    await screen.findByText('انتقال علاقه‌مندی موقتاً انجام نشد');
    expect(localStorage.getItem('zarrin-wishes:guest')).toBe('["p2"]');
    await user.click(screen.getByRole('button', { name: 'تلاش دوباره' }));
    await screen.findByRole('heading', { name: second.name });
    expect(screen.getByRole('heading', { name: product.name })).toBeTruthy();
    expect(attempts).toEqual(['p1', 'p2', 'p2']);
    expect(localStorage.getItem('zarrin-wishes:guest')).toBe('[]');
  });
});

describe('Discovery and product presentation', () => {
  it('applies colour, size, available-stock and price filters together', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.includes('/catalogue/filters')) return response({ colors: ['مشکی', 'سفید'], sizes: ['L', 'M'] });
      if (url.includes('/products?')) return response({ items: [product], page: 1, pages: 1, total: 1 });
      return response({}, 401);
    }));
    const user = userEvent.setup(); wrap(<Shop categories={[]} />);
    await user.click(screen.getByRole('button', { name: 'فیلتر محصولات' }));
    await user.selectOptions(screen.getByLabelText('رنگ'), 'سفید');
    await user.selectOptions(screen.getByLabelText('سایز'), 'M');
    await user.click(screen.getByRole('checkbox', { name: 'فقط پک‌های موجود' }));
    const minimum = screen.getByLabelText<HTMLInputElement>('از قیمت (تومان)');
    const maximum = screen.getByLabelText<HTMLInputElement>('تا قیمت (تومان)');
    await user.type(minimum, '۵۰۰۰۰');
    await user.click(maximum);
    await user.paste('19.000.000');
    expect(minimum.value).toBe('50.000');
    expect(maximum.value).toBe('19.000.000');
    maximum.setSelectionRange(2, 2);
    await user.keyboard('{Delete}');
    expect(maximum.value).toBe('19.000.000');
    expect(maximum.selectionStart).toBe(3);
    maximum.setSelectionRange(1, 2);
    await user.keyboard('8');
    expect(maximum.value).toBe('18.000.000');
    await user.click(screen.getByRole('button', { name: 'اعمال فیلتر' }));
    const params = new URLSearchParams(navigation.push.mock.calls.at(-1)![0].split('?')[1]);
    expect(Object.fromEntries(params)).toMatchObject({ color: 'سفید', size: 'M', in_stock: 'true', min_price: '50000', max_price: '18000000' });
  });
  it('opens the product size guide and image zoom and closes either with Escape', async () => {
    const user = userEvent.setup(); wrap(<ProductDetails p={{ ...product, size_guide: 'سایز L: عرض سینه ۶۰ سانتی‌متر' }} categories={[]} related={[]} />);
    await user.click(screen.getByRole('button', { name: 'راهنمای سایز' }));
    expect(screen.getByText('سایز L: عرض سینه ۶۰ سانتی‌متر')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'بزرگ‌نمایی تصویر محصول' }));
    expect(screen.getByRole('dialog', { name: 'تصویر بزرگ محصول' })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.style.overflow).not.toBe('hidden');
  });
});

describe('Customer support and verified reviews', () => {
  it('refreshes the tracked order when the same tracking code is submitted again', async () => {
    const user = userEvent.setup();
    let status: Order['status'] = 'shipped';
    const fetcher = vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(account);
      if (url.includes('/orders?')) return response({ items: [{ ...order, status }], total: 1, page: 1, pages: 1, counts: {} });
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher);
    wrap(<Track />);
    await user.type(await screen.findByLabelText('شماره سفارش'), 'POST-123');
    const search = screen.getByRole('button', { name: 'پیگیری سفارش' });
    await user.click(search);
    await screen.findByText('ارسال شده');
    expect(fetcher.mock.calls.filter(([url]) => url.includes('q=POST-123'))).toHaveLength(1);
    status = 'delivered';
    await user.click(search);
    await screen.findByText('تحویل شده');
    expect(fetcher.mock.calls.filter(([url]) => url.includes('q=POST-123'))).toHaveLength(2);
  });

  it('keeps separate reply drafts when the customer switches conversations', async () => {
    const user = userEvent.setup();
    const conversations = ['راهنمای سایز', 'بررسی ارسال'].map((subject, index): Ticket => ({
      id: `t${index}`, subject, kind: 'question', status: 'open', order_id: '', order_number: '',
      name: account.name, phone: account.phone, created_at: order.created_at, updated_at: order.created_at, messages: [],
    }));
    let finishReply!: (value: Response) => void;
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return response(account);
      if (url.endsWith('/me/tickets')) return response(conversations);
      if (url.endsWith('/me/tickets/t1/messages')) return new Promise<Response>(resolve => { finishReply = resolve; });
      return response(conversations.find(ticket => url.endsWith(`/tickets/${ticket.id}`)) ?? []);
    }));
    wrap(<SupportPage />);
    const first = await screen.findByRole('button', { name: /راهنمای سایز/ });
    const second = screen.getByRole('button', { name: /بررسی ارسال/ });
    const reply = () => screen.findByLabelText<HTMLTextAreaElement>('پیام شما');
    await user.click(first);
    await user.type(await reply(), 'راهنمای اندازهٔ محصول');
    await user.click(second);
    expect((await reply()).value).toBe('');
    await user.type(await reply(), 'پرسش دربارهٔ مرسوله');
    await user.click(first);
    expect((await reply()).value).toBe('راهنمای اندازهٔ محصول');
    await user.click(second);
    expect((await reply()).value).toBe('پرسش دربارهٔ مرسوله');

    await user.click(screen.getByRole('button', { name: 'ارسال پاسخ' }));
    expect((first as HTMLButtonElement).disabled).toBe(true);
    conversations[1].messages = [{ id: 'm1', author: 'customer', body: 'پرسش دربارهٔ مرسوله', created_at: order.created_at }];
    await act(async () => finishReply(await response(conversations[1])));
    expect((await reply()).value).toBe('');
    await user.click(await screen.findByRole('button', { name: /راهنمای سایز/ }));
    expect((await reply()).value).toBe('راهنمای اندازهٔ محصول');
  });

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

  it('shows the accepted review even if reloading the account review would fail', async () => {
    const user = userEvent.setup();
    let saved = false;
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response(account);
      if (url.endsWith('/me/reviews/p1')) {
        return saved ? response({ detail: 'دریافت دیدگاه حساب انجام نشد' }, 503) : response({ can_review: true, review: null });
      }
      if (url.endsWith('/products/p1/review')) {
        saved = true;
        return response({ ...JSON.parse(String(options?.body)), id: 'r1', status: 'pending' });
      }
      return response({ items: [], count: 0, average: 0 });
    });
    vi.stubGlobal('fetch', fetcher);
    wrap(<ProductReviews productId="p1" />);
    const message = 'اندازهٔ محصول مطابق توضیحات بود.';
    await user.type(await screen.findByLabelText('متن دیدگاه'), message);
    await user.click(screen.getByRole('button', { name: 'ثبت دیدگاه' }));
    await screen.findByText('در انتظار بررسی');
    expect(screen.getByLabelText<HTMLTextAreaElement>('متن دیدگاه').value).toBe(message);
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/me/reviews/p1'))).toHaveLength(1);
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
  it('keeps a contact message unread until its receipt succeeds and preserves the open note', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const contact = {
      id: 'contact', name: 'فرستنده', email: '', phone: '', subject: 'پیام دریافتی',
      message: 'متن پیام', status: 'new', admin_note: '', created_at: order.created_at,
    };
    let unreadVersion: string | undefined = 'original-version';
    let finishReceipt!: (value: Response) => void;
    const receipts: string[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response({ ...account, role: 'admin' });
      if (url.endsWith('/admin/activity-counts')) return response({ 'contact-messages': unreadVersion ? 1 : 0 });
      if (url.includes('/admin/contact-messages?')) return response({ items: [
        { ...contact, unread_version: unreadVersion },
        { ...contact, id: 'read', subject: 'پیام قبل', status: 'read' },
        { ...contact, id: 'replied', subject: 'پیام پاسخ‌داده‌شده', status: 'replied' },
      ], total: 3, page: 1, pages: 1 });
      if (url.endsWith('/admin/contact-messages/contact')) return response({ ...contact, unread_version: unreadVersion });
      if (url.endsWith('/admin/activity/contact-messages/contact/seen')) {
        receipts.push(JSON.parse(options!.body as string).version);
        if (receipts.length === 1) return new Promise<Response>(resolve => { finishReceipt = resolve; });
        unreadVersion = undefined;
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return response([]);
    }));
    wrap(<AdminShell section={['contact-messages']} />);
    const user = userEvent.setup();
    const row = (await screen.findByText(contact.subject)).closest('tr')!;
    expect(row.hasAttribute('data-unread')).toBe(true);
    expect(within(row).getByText('خوانده‌نشده')).toBeTruthy();
    expect(screen.getByText('خوانده‌شده', { selector: '.admin-status-badge' }).getAttribute('data-status-tone')).toBe('neutral');
    expect(screen.getByText('پاسخ‌داده‌شده', { selector: '.admin-status-badge' }).getAttribute('data-status-tone')).toBe('success');

    const open = within(row).getByRole('button', { name: 'مشاهده' });
    open.focus();
    await user.keyboard('{Enter}');
    const note = await screen.findByLabelText<HTMLTextAreaElement>('یادداشت داخلی');
    await waitFor(() => expect(receipts).toEqual(['original-version']));
    expect(document.activeElement).toBe(open);
    await user.type(note, 'پیگیری فردا');
    await act(async () => finishReceipt(await response({}, 503)));
    expect(within(row).getByText('خوانده‌نشده')).toBeTruthy();

    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(row.hasAttribute('data-unread')).toBe(false));
    expect(receipts).toEqual(['original-version', 'original-version']);
    expect(within(row).queryByText('خوانده‌نشده')).toBeNull();
    expect(within(row).getByText('در انتظار پیگیری')).toBeTruthy();
    expect(note.value).toBe('پیگیری فردا');
    expect(await screen.findByRole('link', { name: 'پیام‌های تماس' })).toBeTruthy();
  });

  it('updates the menu counters without navigation and marks only the displayed support version', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const ticket = {
      id: 't1', subject: 'راهنمای خرید', kind: 'question', status: 'open', order_id: '', order_number: '',
      phone: account.phone, name: account.name, created_at: order.created_at, updated_at: order.created_at,
      unread_version: 'shown-version', messages: [],
    };
    let orders = 2;
    let unreadSupport = 1;
    let countsStatus = 200;
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response({ ...account, role: 'admin' });
      if (url.endsWith('/admin/activity-counts')) return response({ orders, support: unreadSupport }, countsStatus);
      if (url.includes('/admin/tickets?')) return response({ items: [{ ...ticket, unread_version: unreadSupport ? ticket.unread_version : undefined }], total: 1, page: 1, pages: 1 });
      if (url.endsWith('/admin/tickets/t1')) return response(ticket);
      if (url.endsWith('/admin/activity/support/t1/seen')) {
        expect(JSON.parse(options!.body as string)).toEqual({ version: 'shown-version' });
        unreadSupport = 0;
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher);
    wrap(<AdminShell section={['support']} />);
    const user = userEvent.setup();
    const menu = within(await screen.findByRole('navigation', { name: 'بخش‌های مدیریت' }));
    expect(await menu.findByRole('link', { name: 'پشتیبانی، ۱ مورد دیده‌نشده' })).toBeTruthy();
    expect(menu.getByRole('link', { name: 'سفارش‌ها، ۲ مورد دیده‌نشده' })).toBeTruthy();
    expect(menu.getByRole('link', { name: 'مشتریان' })).toBeTruthy();
    expect(fetcher.mock.calls.some(([url]) => url.endsWith('/seen'))).toBe(false);

    const row = await screen.findByRole('button', { name: /راهنمای خرید/ });
    expect(within(row).getByText('خوانده‌نشده')).toBeTruthy();
    await user.click(row);
    expect(await menu.findByRole('link', { name: 'پشتیبانی' })).toBeTruthy();
    await waitFor(() => expect(within(row).queryByText('خوانده‌نشده')).toBeNull());
    expect(within(row).getByText('در انتظار پاسخ')).toBeTruthy();

    orders = 3;
    countsStatus = 503;
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(menu.getByRole('link', { name: 'سفارش‌ها، ۲ مورد دیده‌نشده' })).toBeTruthy();
    countsStatus = 200;
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(await menu.findByRole('link', { name: 'سفارش‌ها، ۳ مورد دیده‌نشده' })).toBeTruthy();

    orders = 4;
    visibility.mockReturnValue('hidden');
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(menu.getByRole('link', { name: 'سفارش‌ها، ۳ مورد دیده‌نشده' })).toBeTruthy();
    visibility.mockReturnValue('visible');
    fireEvent(document, new Event('visibilitychange'));
    expect(await menu.findByRole('link', { name: 'سفارش‌ها، ۴ مورد دیده‌نشده' })).toBeTruthy();
  });

  it('keeps a support ticket highlighted when a new message arrives before the displayed version is marked', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const ticket = {
      id: 't1', subject: 'پیگیری سفارش تازه', kind: 'question', status: 'open', order_id: '', order_number: '',
      phone: account.phone, name: account.name, created_at: order.created_at, updated_at: order.created_at,
      messages: [],
    };
    let version: string | undefined = 'first';
    const receipts: string[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response({ ...account, role: 'admin' });
      if (url.endsWith('/admin/activity-counts')) return response({ support: version ? 1 : 0 });
      if (url.includes('/admin/tickets?')) return response({ items: [{ ...ticket, unread_version: version }], total: 1, page: 1, pages: 1 });
      if (url.endsWith('/admin/tickets/t1')) return response({ ...ticket, unread_version: version });
      if (url.endsWith('/admin/activity/support/t1/seen')) {
        const receipt = JSON.parse(options!.body as string).version;
        receipts.push(receipt);
        if (receipt === 'first') {
          version = 'next';
          return response({}, 409);
        }
        version = undefined;
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return response([]);
    }));
    wrap(<AdminShell section={['support']} />);
    const user = userEvent.setup();
    const row = await screen.findByRole('button', { name: /پیگیری سفارش تازه/ });
    await user.click(row);
    await waitFor(() => expect(receipts).toEqual(['first']));
    expect(within(row).getByText('خوانده‌نشده')).toBeTruthy();

    await user.click(await screen.findByRole('button', { name: 'دریافت پیام‌های تازه' }));
    await waitFor(() => expect(within(row).queryByText('خوانده‌نشده')).toBeNull());
    expect(receipts).toEqual(['first', 'next']);
  });

  it('clears a new customer from the menu only after using the row action', async () => {
    let unread = true;
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response({ ...account, role: 'admin' });
      if (url.endsWith('/admin/activity-counts')) return response({ customers: unread ? 1 : 0 });
      if (url.includes('/admin/customers?')) return response({
        items: [{ ...account, created_at: order.created_at, unread_version: unread ? 'customer-version' : undefined }],
        total: 1, page: 1, pages: 1,
      });
      if (url.endsWith(`/admin/activity/customers/${account.id}/seen`)) {
        expect(JSON.parse(options!.body as string)).toEqual({ version: 'customer-version' });
        unread = false;
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return response([]);
    }));
    wrap(<AdminShell section={['customers']} />);
    const user = userEvent.setup();
    expect(await screen.findByRole('link', { name: 'مشتریان، ۱ مورد دیده‌نشده' })).toBeTruthy();
    await user.click(await screen.findByRole('button', { name: 'خواندم' }));
    expect(await screen.findByRole('link', { name: 'مشتریان' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'خواندم' })).toBeNull();
  });

  it('keeps the current support conversation open while the reply is being saved', async () => {
    const tickets = ['پیگیری مرسوله', 'راهنمای سایز'].map((subject, index): Ticket => ({
      id: `ticket-${index}`, subject, kind: 'question', status: 'open', order_id: '', order_number: '',
      phone: account.phone, name: account.name, updated_at: order.created_at, created_at: order.created_at,
      messages: [],
    }));
    let finishReply!: (value: Response) => void;
    let aborted = false;
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response({ ...account, role: 'admin' });
      if (url.includes('/admin/tickets?')) return response({ items: tickets, total: 2, page: 1, pages: 1 });
      if (url.endsWith('/admin/tickets/ticket-0/messages')) {
        options?.signal?.addEventListener('abort', () => { aborted = true; });
        return new Promise<Response>(resolve => { finishReply = resolve; });
      }
      if (url.endsWith('/admin/tickets/ticket-0')) return response(tickets[0]);
      if (url.endsWith('/admin/tickets/ticket-1')) return response(tickets[1]);
      return response([]);
    }));
    const user = userEvent.setup();
    wrap(<AdminShell section={['support']} />);
    await user.click(await screen.findByRole('button', { name: /پیگیری مرسوله/ }));
    const draft = 'مرسوله فردا ارسال می‌شود.';
    await user.type(await screen.findByLabelText('پیام شما'), draft);
    await user.click(screen.getByRole('button', { name: 'ارسال پاسخ' }));

    const second = screen.getByRole<HTMLButtonElement>('button', { name: /راهنمای سایز/ });
    expect(second.disabled).toBe(true);
    await user.click(second);
    expect(aborted).toBe(false);
    await act(async () => finishReply(await response({ ...tickets[0], status: 'answered', messages: [
      { id: 'm1', author: 'admin', body: draft, created_at: order.created_at },
    ] })));
    expect(await screen.findByText(draft)).toBeTruthy();
    const available = await screen.findByRole<HTMLButtonElement>('button', { name: /راهنمای سایز/ });
    expect(available.disabled).toBe(false);
    await user.click(available);
    expect(await screen.findByRole('heading', { name: 'راهنمای سایز' })).toBeTruthy();
  });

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
    expect(await screen.findByText('تحویل شده')).toBeTruthy();
    expect(await screen.findByText('POST123456')).toBeTruthy();
    expect(fetcher.mock.calls.filter(([url, options]) => url.endsWith('/admin/orders/o1') && !options?.method)).toHaveLength(1);
  });

  it('refreshes conflicting orders and discards a status change that is no longer valid', async () => {
    let current = { ...order, status: 'processing' };
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me')) return response({ ...account, role: 'admin' });
      if (url.endsWith('/admin/orders/o1')) {
        if (options?.method === 'PATCH') {
          current = { ...current, status: 'shipped', tracking_code: 'POST-NOW' };
          return response({ detail: 'تغییر وضعیت مجاز نیست' }, 409);
        }
        return response(current);
      }
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    wrap(<AdminShell section={['orders', 'o1']} />);

    await user.selectOptions(await screen.findByLabelText('وضعیت جدید'), 'shipped');
    await user.type(screen.getByLabelText('کد مرسوله'), 'POST-OLD');
    await user.click(screen.getByRole('button', { name: 'ذخیره وضعیت' }));
    await screen.findByText('POST-NOW');
    expect(screen.getByRole('alert').textContent).toContain('تغییر وضعیت مجاز نیست');
    expect(screen.getByLabelText<HTMLSelectElement>('وضعیت جدید').value).toBe('');
    expect(screen.queryByLabelText('کد مرسوله')).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'ذخیره وضعیت' }).disabled).toBe(true);
  });

  it('downloads an admin shipment report with a single PDF extension', async () => {
    const report = { id: 'r1', title: 'گزارش ارسال.PDF', date: '2026-12-01', media_id: 'pdf1', published: false };
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/me')) return response({ ...account, role: 'admin' });
      if (url.includes('/admin/shipment-reports?')) return response({ items: [report], page: 1, pages: 1, total: 1 });
      return response([]);
    }));
    wrap(<AdminShell section={['shipments']} />);
    const link = await screen.findByRole('link', { name: 'دریافت PDF' });
    expect(link.getAttribute('download')).toBe(report.title);
  });
});
