import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Providers } from './providers';
import { ProductDetails } from './storefront/product-details';
import type { Product } from '@/lib/types';
import { readCart } from '@/lib/cart';

vi.mock('next/link', () => ({ default: ({ children, href, ...props }: React.PropsWithChildren<{ href: string }>) => <a href={href} {...props}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));

const product: Product = {
  id: 'ring-1', slug: 'test-ring', name: 'انگشتر آزمایشی', sku: 'R-100', category_id: 'rings',
  price: 25000000, compare_price: 0, images: ['/ring.webp'], description: 'توضیحات آزمایشی محصول',
  variants: [
    { id: 'r54-light', size: '54', weight_mg: 2400, karat: 18, price: 25000000, compare_price: 27000000, stock: 2 },
    { id: 'r54-heavy', size: '54', weight_mg: 3000, karat: 18, price: 33000000, compare_price: 0, stock: 0 },
    { id: 'r56', size: '56', weight_mg: 3200, karat: 18, price: 42000000, compare_price: 0, stock: 1 },
  ],
  active: true, featured: false,
};
const response = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const wrap = (value: Product) => render(<Providers><ProductDetails p={value} categories={[]} related={[]} /></Providers>);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal('fetch', vi.fn(() => response({ detail: 'ابتدا وارد شوید' }, 401)));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('redesigned product details', () => {
  it('groups weights under a size and adds the selected variant to the cart', async () => {
    const user = userEvent.setup();
    wrap(product);
    const size = await screen.findByLabelText('سایز') as HTMLSelectElement;
    expect(size.value).toBe('54');
    expect(screen.getByLabelText('وزن و عیار').textContent).toContain('ناموجود');

    await user.selectOptions(size, '56');
    expect(screen.queryByLabelText('وزن و عیار')).toBeNull();
    expect(screen.getByText('۳٫۲ گرم')).toBeTruthy();
    expect(screen.getAllByText('۴۲٬۰۰۰٬۰۰۰').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'افزودن به سبد خرید' }));

    await waitFor(() => expect(readCart(JSON.parse(localStorage.getItem('zarrin-cart') || '[]'))).toMatchObject([
      { product_id: 'ring-1', variant_id: 'r56', quantity: 1, price: 42000000 },
    ]));
  });

  it('keeps unavailable weight options visible and disables purchase for them', async () => {
    const user = userEvent.setup();
    wrap(product);
    const weights = await screen.findByLabelText('وزن و عیار');
    await user.selectOptions(weights, 'r54-heavy');
    expect(screen.getByText('این گزینه ناموجود است')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'افزودن به سبد خرید' }).hasAttribute('disabled')).toBe(true);
  });

  it('shows direct weight choices for products without sizes and no selector for a single option', async () => {
    const user = userEvent.setup();
    const noSize = { ...product, variants: product.variants.slice(0, 2).map(variant => ({ ...variant, size: '' })) };
    const view = wrap(noSize);
    const weights = await screen.findByLabelText('انتخاب وزن و عیار');
    expect(screen.queryByLabelText('سایز')).toBeNull();
    await user.selectOptions(weights, 'r54-heavy');
    expect(screen.getByText('این گزینه ناموجود است')).toBeTruthy();
    view.unmount();

    wrap({ ...product, variants: [product.variants[0]] });
    await screen.findByRole('button', { name: 'افزودن به سبد خرید' });
    expect(screen.queryByLabelText('سایز')).toBeNull();
    expect(screen.queryByLabelText('وزن و عیار')).toBeNull();
  });

  it('keeps four information accordions and reflects the chosen variant price', async () => {
    const user = userEvent.setup();
    wrap(product);
    const accordions = screen.getAllByText(/^(اطلاعات کالا|جزئیات قیمت|توضیحات محصول|شرایط نگهداری)$/u);
    expect(accordions).toHaveLength(4);
    expect(screen.queryByText(/دیجی پی|میلی/u)).toBeNull();
    await user.click(screen.getByText('سایز'));
    await user.selectOptions(screen.getByLabelText('سایز'), '56');

    const summary = screen.getByText('جزئیات قیمت');
    await user.click(summary);
    const details = summary.closest('details');
    expect(details?.open).toBe(true);
    expect(within(details as HTMLDetailsElement).getByText('۴۲٬۰۰۰٬۰۰۰')).toBeTruthy();
  });
});
