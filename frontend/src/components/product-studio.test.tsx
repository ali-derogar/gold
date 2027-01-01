import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ProductEditor } from './admin/product-editor';
import { Providers } from './providers';
import { ProductDetails } from './storefront/product-details';
import type { Product } from '@/lib/types';

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/link', () => ({ default: ({ children, href, ...props }: React.PropsWithChildren<{ href: string }>) => <a href={href} {...props}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => navigation, useSearchParams: () => new URLSearchParams(), usePathname: () => '/product/test-ring' }));
vi.mock('@google/model-viewer', () => ({}));

const response = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const modelUrl = '/api/media/11111111-1111-4111-8111-111111111111/content';
const product: Product = {
  id: 'p1', name: 'انگشتر تست', slug: 'test-ring', sku: 'RING-1', category_id: 'c1',
  price: 25000000, compare_price: 0, images: ['/ring.webp'], description: 'توضیح انگشتر',
  variants: [{ id: 'ring-18', size: '54', weight_mg: 2400, karat: 18, price: 25000000, compare_price: 0, stock: 2 }],
  active: true, featured: false, revision: 4,
};
const wrap = (children: React.ReactNode) => render(<Providers>{children}</Providers>);

beforeEach(() => {
  navigation.push.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('product GLB management', () => {
  it('uploads a GLB from the picker when creating a product', async () => {
    const fetcher = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/categories')) return response([{ id: 'c1', name: 'انگشتر', image: '' }]);
      if (url.endsWith('/admin/media') && init?.method === 'POST') return response({ id: 'model-1', name: 'انگشتر.glb', type: 'model/gltf-binary', public: true, url: modelUrl, size: 64000 }, 201);
      if (url.endsWith('/admin/products') && init?.method === 'POST') return response(JSON.parse(String(init.body)), 201);
      return response({ detail: 'Unauthorized' }, 401);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    wrap(<ProductEditor id="new" />);

    await user.type(await screen.findByLabelText('نام محصول'), 'انگشتر تازه');
    await user.selectOptions(screen.getByLabelText('دسته‌بندی'), 'c1');
    await user.type(screen.getByLabelText('وزن (گرم)'), '2.4');
    await user.type(screen.getByLabelText('قیمت نهایی (تومان)'), '25000000');
    await user.click(screen.getByRole('button', { name: 'بارگذاری فایل GLB' }));
    const picker = within(screen.getByRole('dialog', { name: 'انتخاب مدل GLB' }));
    const file = new File([new Uint8Array([0x67, 0x6c, 0x54, 0x46])], 'انگشتر.glb', { type: 'model/gltf-binary' });
    await user.upload(picker.getByLabelText(/بارگذاری رسانه جدید/), file);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'انتخاب مدل GLB' })).toBeNull());
    await user.click(screen.getByRole('button', { name: 'ذخیرهٔ محصول' }));

    await waitFor(() => expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true));
    const create = fetcher.mock.calls.find(([url, init]) => url.endsWith('/admin/products') && init?.method === 'POST');
    expect(JSON.parse(String(create?.[1]?.body))).toMatchObject({ name: 'انگشتر تازه', studio_model_url: modelUrl });
  });

  it('preserves an existing model while editing and sends an explicit clear when removed', async () => {
    const saved = { ...product, studio_model_url: modelUrl };
    const fetcher = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/admin/products/p1')) return response(init?.method === 'PUT' ? JSON.parse(String(init.body)) : saved);
      if (url.endsWith('/categories')) return response([{ id: 'c1', name: 'انگشتر', image: '' }]);
      return response({ detail: 'Unauthorized' }, 401);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    wrap(<ProductEditor id="p1" />);

    expect(await screen.findByLabelText('فایل مدل انتخاب‌شده')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'حذف مدل سه‌بعدی' }));
    await user.click(screen.getByRole('button', { name: 'ذخیرهٔ محصول' }));

    await waitFor(() => expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true));
    const update = fetcher.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(update?.[1]?.body))).toMatchObject({ revision: 4, studio_model_url: '' });
  });
});

describe('product studio viewer', () => {
  it('shows the studio action only for a product with a model and opens a closable 3D dialog', async () => {
    const user = userEvent.setup();
    const withoutModel = wrap(<ProductDetails p={product} categories={[]} related={[]} />);
    expect(screen.queryByRole('button', { name: 'مشاهدهٔ سه‌بعدی در استودیو' })).toBeNull();
    withoutModel.unmount();

    const withModel = { ...product, studio_model_url: modelUrl };
    const view = wrap(<ProductDetails p={withModel} categories={[]} related={[]} />);
    await user.click(screen.getByRole('button', { name: 'مشاهدهٔ سه‌بعدی در استودیو' }));
    const dialog = within(screen.getByRole('dialog', { name: product.name }));
    const model = view.container.querySelector('model-viewer');
    expect(model?.getAttribute('src')).toBe(modelUrl);
    expect(model?.getAttribute('camera-controls')).toBe('');
    expect(dialog.getByRole('status').textContent).toContain('بارگذاری');

    await user.click(dialog.getByRole('button', { name: 'بستن استودیو' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
