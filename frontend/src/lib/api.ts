export class ApiError extends Error {
  constructor(message: string, public status: number, public detail?: unknown) { super(message); }
}

export const AUTH_CHANGE_KEY = 'zarrin-auth-change';
const AUTH_WRITES = new Set(['/auth/verify', '/auth/register', '/auth/login', '/auth/admin', '/auth/logout', '/me/credentials', '/me/password/reset']);
const CSRF_HEADER = 'X-Zarrin-Request';
let sessionVersion = 0;
let refreshVersion = 0;
let refreshSucceeded = false;
let authQueue = Promise.resolve();

export function invalidateSessionRequests() { sessionVersion++; }

function authChange() {
  try { return localStorage.getItem(AUTH_CHANGE_KEY); } catch { return null; }
}

export function captureSession() {
  const version = sessionVersion;
  const marker = authChange();
  return () => version === sessionVersion && marker === authChange();
}

function announceAuthChange() {
  invalidateSessionRequests();
  try {
    localStorage.setItem(AUTH_CHANGE_KEY, `${Date.now()}-${Math.random()}`);
  } catch { /* Other tabs recheck on focus when browser storage is unavailable. */ }
}

async function withAuthLock<T>(work: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request('zarrin-auth', work);
  }
  const result = authQueue.then(work);
  authQueue = result.then(() => undefined, () => undefined);
  return result;
}

async function send(path: string, options: RequestInit) {
  const form = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers = new Headers(options.headers);
  if (!form && options.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes((options.method || 'GET').toUpperCase())) {
    headers.set(CSRF_HEADER, '1');
  }

  try {
    return await fetch(`/api${path}`, {
      ...options,
      credentials: 'include',
      headers,
      cache: 'no-store',
    });
  } catch (error) {
    if (options.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
    throw new ApiError('ارتباط با سرور برقرار نشد؛ اتصال اینترنت را بررسی و دوباره تلاش کن.', 0);
  }
}

async function apiError(response: Response) {
  const payload: unknown = await response.json().catch(() => ({}));
  const detail = payload && typeof payload === 'object' && 'detail' in payload ? payload.detail : undefined;
  let message = '';
  if (typeof detail === 'string') {
    message = detail;
  } else if (Array.isArray(detail)) {
    message = detail.map(item => item && typeof item === 'object' && 'msg' in item ? String(item.msg) : String(item)).filter(Boolean).join('، ');
  } else if (detail && typeof detail === 'object' && 'message' in detail && typeof detail.message === 'string') {
    message = detail.message;
  }
  return new ApiError(message || 'ارتباط با سرور برقرار نشد', response.status, detail);
}

async function readJson<T>(response: Response, options: RequestInit = {}): Promise<T> {
  if (response.status === 204 || response.status === 205 || options.method?.toUpperCase() === 'HEAD') return {} as T;
  try {
    return await response.json() as T;
  } catch (error) {
    if (options.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
    throw new ApiError('پاسخ دریافتی از سرور معتبر نیست؛ دوباره تلاش کنید.', 502);
  }
}

async function request<T>(path: string, options: RequestInit, decode: (response: Response) => Promise<T>) {
  const isCurrent = captureSession();
  const renewal = refreshVersion;
  const authPath = path.startsWith('/auth/');
  const needsRefresh = (response: Response) => !authPath && response.status === 401 && response.headers.get('X-Zarrin-Refresh') === '1';
  const renewAndRetry = async (response: Response) => {
    if (!isCurrent()) return response;
    options.signal?.throwIfAborted();
    if (renewal === refreshVersion) {
      const refreshed = await send('/auth/refresh', { method: 'POST' });
      if (!refreshed.ok && refreshed.status !== 401) throw await apiError(refreshed);
      if (refreshed.ok) await readJson(refreshed);
      refreshSucceeded = refreshed.ok;
      refreshVersion++;
    }
    if (!refreshSucceeded || !isCurrent()) return response;
    options.signal?.throwIfAborted();
    return send(path, options);
  };

  const decodeResponse = async (response: Response) => {
    if (response.status === 401 && !authPath && path !== '/me' && isCurrent() && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('zarrin:unauthorized'));
    }
    if (!response.ok) throw await apiError(response);
    return decode(response);
  };

  if (AUTH_WRITES.has(path) && options.method) {
    return withAuthLock(async () => {
      if (!authPath && !isCurrent()) throw new ApiError('حساب کاربری تغییر کرده است؛ دوباره تلاش کنید', 409);
      const initial = await send(path, options);
      const result = needsRefresh(initial) ? await renewAndRetry(initial) : initial;
      const payload = await decodeResponse(result);
      announceAuthChange();
      return payload;
    });
  }

  const initial = await send(path, options);
  const response = needsRefresh(initial) ? await withAuthLock(() => renewAndRetry(initial)) : initial;
  return decodeResponse(response);
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  return request<T>(path, options, response => readJson<T>(response, options));
}

export async function apiBlob(path: string): Promise<Blob> {
  return request(path, {}, response => response.blob());
}

export const post = <T>(path: string, data?: unknown) => api<T>(path, { method: 'POST', body: data === undefined ? undefined : JSON.stringify(data) });
