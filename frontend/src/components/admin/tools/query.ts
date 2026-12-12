'use client';
import { useLoad } from '@/components/ui';
import { type Paginated } from '@/lib/types';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

type Values = Record<string, string>;
export function useAdminQuery(base: string, defaults: Values = {}, local = false) {
  const url = useSearchParams().toString(),
    router = useRouter();
  const defaultKey = JSON.stringify({ page: '1', limit: '20', ...defaults });
  const read = useCallback(
    (s: string): Values => {
      const result: Values = {
        ...JSON.parse(defaultKey),
        ...Object.fromEntries(new URLSearchParams(s)),
      };
      if (!/^\d+$/.test(result.page) || Number(result.page) < 1) result.page = '1';
      if (!['20', '50', '100'].includes(result.limit)) result.limit = '20';
      return result;
    },
    [defaultKey],
  );
  const [values, setValues] = useState<Values>(() => read(local ? '' : url)),
    [search, setSearch] = useState(values.q || '');
  const current = useRef(values);
  current.current = values;
  const searchDraft = useRef(search);
  searchDraft.current = search;
  useEffect(() => {
    if (!local) {
      const next = read(url);
      current.current = next;
      setValues(next);
      setSearch(next.q || '');
    }
  }, [url, read, local]);
  const update = useCallback(
    (changes: Values, replace = false) => {
      const next = { ...current.current, q: searchDraft.current, page: '1', ...changes };
      current.current = next;
      setValues(next);
      if ('q' in changes) setSearch(changes.q);
      const params = new URLSearchParams(
        Object.entries(next).filter(([k, v]) => v !== '' || !!JSON.parse(defaultKey)[k]),
      );
      if (!local)
        router[replace ? 'replace' : 'push'](base + '?' + params.toString(), { scroll: false });
    },
    [base, local, router, defaultKey],
  );
  const updateRef = useRef(update);
  updateRef.current = update;
  useEffect(() => {
    if (search === (values.q || '')) return;
    const timer = setTimeout(() => updateRef.current({ q: search.slice(0, 100) }, true), 300);
    return () => clearTimeout(timer);
  }, [search, values.q]);
  const reset = () => {
    const next = read('');
    for (const key of ['q', 'status', 'date_from', 'date_to', 'rating', 'product_id'])
      if (key in next) next[key] = '';
    const blank = Object.fromEntries(Object.keys(current.current).map((k) => [k, '']));
    update({ ...blank, ...next, ticket: current.current.ticket || '' });
  };
  const query = new URLSearchParams(
    Object.entries(values).filter(([k, v]) => v !== '' || !!JSON.parse(defaultKey)[k]),
  ).toString();
  const href = (path: string) =>
    path + (path.includes('?') ? '&' : '?') + 'returnTo=' + encodeURIComponent(base + '?' + query);
  return {
    values,
    search,
    setSearch,
    update,
    reset,
    query,
    href,
    defaults: JSON.parse(defaultKey) as Values,
  };
}
export type AdminQuery = ReturnType<typeof useAdminQuery>;
export function useAdminList<T>(endpoint: string, state: AdminQuery) {
  const load = useLoad<Paginated<T>>(endpoint + '?' + state.query);
  useEffect(() => {
    if (load.data && String(load.data.page) !== state.values.page)
      state.update({ page: String(load.data.page) }, true);
  }, [load.data, state.values.page, state.update]);
  return load;
}
export function useAdminReturn(fallback: string, ...allowed: string[]) {
  const params = useSearchParams(),
    value = params.get('returnTo');
  return value && !value.includes('\\') && [fallback, ...allowed].some((path) => value === path || value.startsWith(path + '?'))
    ? value
    : fallback;
}
