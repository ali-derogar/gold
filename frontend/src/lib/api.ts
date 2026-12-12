export class ApiError extends Error {
  constructor(message: string, public status: number, public detail?: unknown) { super(message); }
}
let sessionVersion = 0;
export function invalidateSessionRequests() { sessionVersion++; }
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const version = sessionVersion;
  const form = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers = new Headers(options.headers);
  if (!form && options.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      ...options,
      credentials: 'include',
      headers,
      cache: 'no-store',
    });
  } catch (error) {
    if (options.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
    throw new ApiError('ارتباط با سرور برقرار نشد؛ اتصال اینترنت را بررسی و دوباره تلاش کن.', 0);
  }

  const payload: unknown = await response.json().catch(() => ({}));
  const data = payload && typeof payload === 'object' ? payload as { detail?: unknown } : {};
  if (!response.ok) {
    if (response.status === 401 && version === sessionVersion && !path.startsWith('/auth/') && path !== '/me' && typeof window !== 'undefined') window.dispatchEvent(new Event('zarrin:unauthorized'));
    const { detail } = data;
    let message = '';
    if (typeof detail === 'string') {
      message = detail;
    } else if (Array.isArray(detail)) {
      message = detail.map(item => item && typeof item === 'object' && 'msg' in item ? String(item.msg) : String(item)).filter(Boolean).join('، ');
    } else if (detail && typeof detail === 'object' && 'message' in detail && typeof detail.message === 'string') {
      message = detail.message;
    }
    throw new ApiError(message || 'ارتباط با سرور برقرار نشد', response.status, detail);
  }
  if (['/auth/verify', '/auth/register', '/auth/login', '/auth/admin', '/auth/logout', '/me/credentials', '/me/password/reset'].includes(path)) invalidateSessionRequests();
  return payload as T;
}
export const post = <T>(path: string, data?: unknown) => api<T>(path, { method: 'POST', body: data === undefined ? undefined : JSON.stringify(data) });
