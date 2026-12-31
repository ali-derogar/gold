import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, apiBlob, AUTH_CHANGE_KEY, post } from './api';

const expired = () => new Response('{}', { status: 401, headers: { 'X-Zarrin-Refresh': '1' } });
const ok = () => new Response('{"ok":true}');

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('browser token renewal', () => {
  it('reports invalid successful JSON as an error while accepting an empty response', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response('<html>Proxy error</html>', { headers: { 'Content-Type': 'text/html' } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetcher);
    await expect(post('/auth/login', { identifier: 'customer' })).rejects.toMatchObject({ status: 502 });
    expect(localStorage.getItem(AUTH_CHANGE_KEY)).toBeNull();
    await expect(api('/admin/music/test', { method: 'DELETE' })).resolves.toEqual({});
  });

  it('keeps an interrupted session refresh recoverable when the proxy returns HTML', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(new Response('<html>Proxy error</html>'))
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(ok());
    vi.stubGlobal('fetch', fetcher);
    await expect(api('/me')).rejects.toMatchObject({ status: 502 });
    await expect(api('/me')).resolves.toEqual({ ok: true });
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      '/api/me', '/api/auth/refresh', '/api/me', '/api/auth/refresh', '/api/me',
    ]);
  });

  it('shares a single refresh across concurrent requests and retries the original method and body', async () => {
    let renewed = false;
    const fetcher = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.credentials).toBe('include');
      if (url === '/api/auth/refresh') {
        expect(options.method).toBe('POST');
        expect(new Headers(options.headers).get('X-Zarrin-Request')).toBe('1');
        renewed = true;
        return ok();
      }
      if (url === '/api/orders') {
        expect(options.method).toBe('POST');
        expect(options.body).toBe('{"quantity":2}');
      }
      return renewed ? ok() : expired();
    });
    vi.stubGlobal('fetch', fetcher);

    await expect(Promise.all([api('/me'), post('/orders', { quantity: 2 })])).resolves.toEqual([{ ok: true }, { ok: true }]);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      '/api/me', '/api/orders', '/api/auth/refresh', '/api/me', '/api/orders',
    ]);
  });

  it('renews the credentials change and private file requests through the same client', async () => {
    const fetcher = vi.fn<(url: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(expired()).mockImplementationOnce(async () => ok()).mockImplementationOnce(async () => ok())
      .mockResolvedValueOnce(expired()).mockImplementationOnce(async () => ok())
      .mockResolvedValueOnce(new Response('private document', { headers: { 'Content-Type': 'application/pdf' } }));
    vi.stubGlobal('fetch', fetcher);

    await expect(api('/me/credentials', { method: 'PUT', body: '{}' })).resolves.toEqual({ ok: true });
    const document = await apiBlob('/media/123/content');
    expect(document.type).toBe('application/pdf');
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      '/api/me/credentials', '/api/auth/refresh', '/api/me/credentials',
      '/api/media/123/content', '/api/auth/refresh', '/api/media/123/content',
    ]);
  });

  it('does not retry a late response under a different login', async () => {
    let respond!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { respond = resolve; });
    const fetcher = vi.fn(async (url: string) => url === '/api/orders' ? pending : ok());
    vi.stubGlobal('fetch', fetcher);
    const unauthorized = vi.fn();
    window.addEventListener('zarrin:unauthorized', unauthorized);
    try {
      const orders = api('/orders');
      await post('/auth/logout');
      respond(expired());
      await expect(orders).rejects.toMatchObject({ status: 401 });
      expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/api/orders', '/api/auth/logout']);
      expect(unauthorized).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('zarrin:unauthorized', unauthorized);
    }
  });
});
