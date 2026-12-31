import 'server-only';

export class ServerApiError extends Error {
  constructor(public readonly status: number) {
    super('دریافت اطلاعات فروشگاه انجام نشد');
    this.name = 'ServerApiError';
  }
}

export async function serverApi<T>(path: string): Promise<T> {
  const response = await fetch(`${process.env.API_INTERNAL_URL || 'http://127.0.0.1:8000'}/api${path}`, { cache: 'no-store' });
  if (!response.ok) throw new ServerApiError(response.status);
  return response.json();
}
