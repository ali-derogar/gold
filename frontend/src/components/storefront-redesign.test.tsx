import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Header, Home, ProductCard, Shop } from './storefront';
import { Providers } from './providers';
import type { Category, Product, Store } from '@/lib/types';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/link', () => ({ default: ({ children, href, ...props }: React.PropsWithChildren<{ href: string }>) => <a href={href} {...props}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }), usePathname: () => '/' }));

const store = { name: 'گالری زرین', hero_image: '/media/gold-custom.webp', home_hero_image_alt: 'تصویر گالری', home_show_promises: false } as Store;
const categories: Category[] = [{ id: 'rings', name: 'انگشتر', image: '/media/zarrin-ring.webp' }];
const ring: Product = {
  id: 'p1', slug: 'ring', name: 'انگشتر گره', sku: 'ZR1', category_id: 'rings', description: '',
  weight_mg: 2420, karat: 18, stock: 2, price: 34000000, compare_price: 0, images: [],
  active: true, featured: true,
};
const wrap = (ui: React.ReactNode) => render(<Providers>{ui}</Providers>);

beforeEach(() => {
  push.mockClear();
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}', { status: 401 }))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('opens search and routes to the requested jewelry code', () => {
  wrap(<Header store={store} categories={categories} />);
  fireEvent.click(screen.getByRole('button', { name: 'جستجو' }));
  const input = screen.getByRole('textbox', { name: 'نام یا کد کالا' });
  fireEvent.change(input, { target: { value: 'ZR1' } });
  fireEvent.submit(input.closest('form')!);
  expect(push).toHaveBeenCalledWith('/shop?q=ZR1');
  expect(screen.queryByRole('textbox', { name: 'نام یا کد کالا' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'خرید عمده' })).toBeNull();
});

it('honors gallery photography, jewellery categories and the featured-products setting', () => {
  const props = { categories, latest: { items: [ring] }, sale: { items: [] } };
  const view = wrap(<Home {...props} store={store} />);
  expect(screen.getByAltText('تصویر گالری').getAttribute('src')).toBe('/media/gold-custom.webp');
  expect(screen.getByRole('link', { name: 'انگشتر' }).getAttribute('href')).toBe('/shop?category=rings');
  expect(screen.getByRole('heading', { name: ring.name })).toBeTruthy();
  view.rerender(<Providers><Home {...props} store={{ ...store, home_show_arrivals: false }} /></Providers>);
  expect(screen.queryByRole('heading', { name: ring.name })).toBeNull();
});

it('preserves catalog filters through category navigation and pagination', () => {
  wrap(<Shop categories={categories} karats={[18, 22]} filters={{ q: 'گره', karat: '18', in_stock: 'true', min_price: '30000000', page: '2' }} data={{ items: [ring], total: 15, page: 2, pages: 2 }} />);
  fireEvent.click(screen.getByRole('button', { name: /فیلترها/ }));
  const form = screen.getByRole('form', { name: 'فیلتر محصولات' });
  expect(within(form).getByLabelText<HTMLSelectElement>('عیار').value).toBe('18');
  expect(within(form).getByLabelText<HTMLInputElement>('فقط موجودها').checked).toBe(true);
  expect(within(form).getByLabelText<HTMLInputElement>('از قیمت (تومان)').value).toBe('30000000');
  const category = screen.getByRole('link', { name: 'انگشتر' }).getAttribute('href')!;
  expect(Object.fromEntries(new URLSearchParams(category.split('?')[1]))).toEqual({ q: 'گره', karat: '18', in_stock: 'true', min_price: '30000000', category: 'rings' });
  expect(screen.getByRole('link', { name: 'قبلی' }).getAttribute('href')).toContain('page=1');
  const removed = screen.getByRole('link', { name: 'حذف فیلتر ۱۸ عیار' }).getAttribute('href')!;
  expect(Object.fromEntries(new URLSearchParams(removed.split('?')[1]))).toEqual({ q: 'گره', in_stock: 'true', min_price: '30000000' });
});

it('shows weight, karat and an unavailable model alongside its product link', () => {
  wrap(<ProductCard p={{ ...ring, stock: 0 }} />);
  expect(screen.getByText('ناموجود')).toBeTruthy();
  expect(screen.getByText(/۱۸ عیار.*۲٫۴۲ گرم/)).toBeTruthy();
  expect(within(screen.getByRole('heading', { name: ring.name })).getByRole('link').getAttribute('href')).toBe('/product/ring');
});
