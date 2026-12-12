'use client';
import { type Product } from '@/lib/types';
import { AdminResults, useAdminList, useAdminQuery } from './admin-tools';
import { useLoad } from './ui';
export function ProductFilter({ value, change }: { value: string; change: (id: string) => void }) {
  const state=useAdminQuery('/admin/products',{},true), load=useAdminList<Product>('/admin/products',state), selected=useLoad<Product>(value?'/admin/products/'+encodeURIComponent(value):null);
  return <details className="product-filter"><summary>محصول: {value?selected.data?.name||'محصول انتخاب‌شده':'همه محصولات'}</summary><label>جستجوی محصول<input value={state.search} onChange={e=>state.setSearch(e.target.value)} placeholder="نام یا SKU" /></label><button type="button" className="text-link" onClick={()=>change('')}>همه محصولات</button><AdminResults load={load} state={state}>{items=><div className="product-filter-options">{items.map(p=><button type="button" key={p.id} aria-pressed={value===p.id} onClick={()=>change(p.id)}>{p.name}<small>{p.sku}</small></button>)}</div>}</AdminResults></details>;
}
