import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AdminCategories } from './admin-lists';
import { Providers } from './providers';

vi.mock('next/navigation', () => ({ usePathname: () => '/admin/categories', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('next/link', () => ({ default: ({ children, href, ...props }: React.PropsWithChildren<{ href: string }>) => <a href={href} {...props}>{children}</a> }));
const response = (data: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }));
const wrap = (content: React.ReactNode) => render(<Providers>{content}</Providers>);
const image = { id: 'new-media', url: '/api/media/new-media/content', public: true, type: 'image/webp', name: 'new.png', size: 64 };
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); vi.stubGlobal('fetch', vi.fn(() => response({}, 401))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Category media', () => {
  it('saves a jewelry category photo selected from the media library', async () => {
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url === '/api/admin/categories/tree') return response([{ id: 'c1', name: 'انگشتر', image: '', children: [] }]);
      if (url.startsWith('/api/admin/media?')) return response({ items: [image], page: 1, pages: 1, total: 1 });
      if (url === '/api/admin/categories/c1') return response(JSON.parse(options?.body as string));
      return response([], url === '/api/me' ? 401 : 200);
    }); vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup(); wrap(<AdminCategories />);
    await user.click(await screen.findByRole('button', { name: 'ویرایش انگشتر' }));
    await user.click(screen.getByRole('button', { name: 'انتخاب تصویر' }));
    await user.click(await screen.findByRole('button', { name: /new.png/ }));
    await user.click(screen.getByRole('button', { name: 'ذخیره دسته‌بندی' }));
    await waitFor(() => expect(fetcher.mock.calls.some(([url, options]) => url === '/api/admin/categories/c1' && JSON.parse(options?.body as string).image === image.url)).toBe(true));
    expect(await screen.findByText('دسته‌بندی ذخیره شد')).toBeTruthy();
  });

});
