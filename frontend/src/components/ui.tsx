'use client';
import { useCallback, useEffect, useRef, useState, type ReactNode, type SetStateAction } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronLeft, ChevronRight, LoaderCircle, RefreshCw, ShoppingBag } from 'lucide-react';
import { api } from '@/lib/api';
import { money } from '@/lib/types';

export function Pagination({ page, pages, total, onChange }: { page: number; pages: number; total: number; onChange: (page: number) => void }) {
  if (pages <= 1) return null;
  return <nav className="list-pagination" aria-label="صفحه‌بندی"><button type="button" className="btn outline small" disabled={page <= 1} onClick={() => onChange(page - 1)}><ChevronRight size={16} />قبلی</button><span aria-live="polite">صفحه {money(page)} از {money(pages)}<small>{money(total)} نتیجه</small></span><button type="button" className="btn outline small" disabled={page >= pages} onClick={() => onChange(page + 1)}>بعدی<ChevronLeft size={16} /></button></nav>;
}

export function useLoad<T>(path: string | null, initial?: T) {
  const [state, setState] = useState<{ path: string | null; data: T | undefined; error: string; loading: boolean }>({ path, data: initial, error: '', loading: !initial });
  const [revision, setRevision] = useState(0);
  const pending = useRef<{ path: string; controller: AbortController } | null>(null);
  useEffect(() => {
    if (!path) { setState({ path, data: undefined, error: '', loading: false }); return; }
    const controller = new AbortController();
    const request = { path, controller };
    pending.current = request;
    const { signal } = controller;
    setState(old => old.path === path && old.data !== undefined
      ? { ...old, loading: true }
      : { path, data: undefined, error: '', loading: true });
    api<T>(path, { signal })
      .then(data => { if (!signal.aborted) setState({ path, data, error: '', loading: false }); })
      .catch(e => { if (!signal.aborted) setState(old => ({ ...old, error: e.message, loading: false })); })
      .finally(() => { if (pending.current === request) pending.current = null; });
    return () => controller.abort();
  }, [path, revision]);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  const setData = useCallback((value: SetStateAction<T | undefined>) => {
    if (pending.current?.path === path) pending.current.controller.abort();
    setState(old => old.path !== path ? old : ({ path, data: typeof value === 'function' ? (value as (old: T | undefined) => T | undefined)(old.data) : value, error: '', loading: false }));
  }, [path]);
  return { data: state.path === path ? state.data : undefined, error: state.path === path ? state.error : '', loading: !!path && (state.path !== path || state.loading), refresh, setData };
}
export function Loading({ label = 'در حال دریافت اطلاعات…' }: { label?: string }) { return <div className="loading" role="status"><LoaderCircle className="spin" size={24} /><span>{label}</span></div>; }
export function ErrorState({ message, retry }: { message: string; retry?: () => void }) { return <div className="empty-state"><RefreshCw size={32} /><div role="alert"><h3>دریافت اطلاعات انجام نشد</h3><p>{message}</p></div>{retry && <button type="button" className="btn" onClick={retry}>تلاش دوباره</button>}</div>; }
export function Empty({ title, text, action = 'مشاهده محصولات', href = '/shop', icon }: { title: string; text?: string; action?: string; href?: string; icon?: ReactNode }) { return <div className="empty-state">{icon || <ShoppingBag size={42} strokeWidth={1} />}<h2>{title}</h2>{text && <p>{text}</p>}<Link className="btn" href={href}>{action}<ArrowLeft size={16} /></Link></div>; }
export function Breadcrumb({ current }: { current: string }) { return <nav className="breadcrumb" aria-label="مسیر صفحه"><Link href="/">خانه</Link><span aria-hidden="true">/</span><span aria-current="page">{current}</span></nav>; }
export function Price({ value, compare = 0 }: { value: number; compare?: number }) { return <span className="price">{compare > value && <del>{money(compare)}</del>}<strong>{money(value)}</strong><small>تومان</small></span>; }
