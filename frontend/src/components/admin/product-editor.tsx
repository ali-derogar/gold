'use client';

import { ArrowDown, ArrowLeft, ArrowUp, ExternalLink, ImageIcon, Save, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAdminReturn } from '@/components/admin-tools';
import { MediaPicker, Title } from '@/components/admin-widgets';
import { MoneyInput } from '@/components/money-input';
import { useStore } from '@/components/providers';
import { ErrorState, Loading, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import { MAX_UNIT_QUANTITY, parseQuantity } from '@/lib/cart';
import { createClientId } from '@/lib/client-id';
import { categoryLabel, digits, flattenCategories, type Category, type Product } from '@/lib/types';

const initial = {
  name: '', slug: '', sku: '', category_id: '', price: 0, compare_price: 0, stock: 0,
  karat: 18, size: '', description: '', size_guide: '', images: [] as string[],
  active: true, featured: false, revision: undefined as number | undefined,
};

export function ProductEditor({ id }: { id: string }) {
  const isNew = id === 'new';
  const router = useRouter();
  const returnTo = useAdminReturn('/admin/products');
  const { toast } = useStore();
  const product = useLoad<Product>(isNew ? null : '/admin/products/' + id);
  const categories = useLoad<Category[]>('/categories/tree');
  const [form, setForm] = useState(initial);
  const [weight, setWeight] = useState('');
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isNew) {
      setForm({ ...initial, sku: 'ZR-' + createClientId().slice(0, 7).toUpperCase() });
      setWeight('');
      return;
    }
    if (!product.data) return;
    const p = product.data;
    setForm({
      name: p.name, slug: p.slug, sku: p.sku, category_id: p.category_id,
      price: p.price, compare_price: p.compare_price, stock: p.stock ?? 0, karat: p.karat ?? 18,
      size: p.size || '', description: p.description, size_guide: p.size_guide || '',
      images: p.images, active: p.active, featured: p.featured, revision: p.revision,
    });
    setWeight(p.weight_mg ? String(p.weight_mg / 1000) : '');
  }, [id, isNew, product.data]);

  function update<K extends keyof typeof form>(name: K, value: (typeof form)[K]) {
    setForm(current => ({ ...current, [name]: value }));
  }

  function movePhoto(index: number, offset: number) {
    const reordered = [...form.images];
    const target = index + offset;
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    update('images', reordered);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const normalized = digits(weight).trim().replace(/[٫,]/g, '.');
    const [whole, fraction = ''] = normalized.split('.');
    const weightMg = Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
    if (!/^\d+(\.\d{1,3})?$/.test(normalized) || weightMg < 1 || weightMg > 100000000) {
      setError('وزن را به گرم و با حداکثر سه رقم اعشار وارد کنید.');
      return;
    }
    if (!Number.isInteger(form.stock) || form.stock < 0 || form.stock > MAX_UNIT_QUANTITY) {
      setError('موجودی را به‌صورت تعداد صحیح وارد کنید.');
      return;
    }
    if (form.compare_price && form.compare_price <= form.price) {
      setError('قیمت پیش از تخفیف باید بیشتر از قیمت هر قطعه باشد.');
      return;
    }
    const submittedForm = event.currentTarget;
    const slug = form.slug.trim() || form.name.trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      await api('/admin/products' + (isNew ? '' : '/' + id), {
        method: isNew ? 'POST' : 'PUT',
        body: JSON.stringify({ ...form, name: form.name.trim(), sku: form.sku.trim(), slug, size: form.size.trim(), weight_mg: weightMg }),
      });
      submittedForm.dispatchEvent(new Event('admin:saved', { bubbles: true }));
      toast('محصول ذخیره شد');
      router.push(returnTo);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  if (product.loading || categories.loading) return <Loading />;
  if (product.error || categories.error) return <ErrorState message={product.error || categories.error} retry={() => { product.refresh(); categories.refresh(); }} />;
  const archived = product.data?.catalog_kind === 'legacy';
  const rows = flattenCategories(categories.data || []);
  return <>
    <Title title={isNew ? 'زیورآلات جدید' : archived ? product.data?.name || 'محصول بایگانی' : 'ویرایش زیورآلات'} subtitle={archived ? 'محصول بایگانی‌شدهٔ کاتالوگ پیشین' : 'مشخصات، قیمت هر قطعه و موجودی را ثبت کنید.'}>
      <Link className="btn outline" href={returnTo}>بازگشت <ArrowLeft size={16} /></Link>
    </Title>
    {archived ? <div className="panel"><p>کد کالا <bdi>{product.data?.sku}</bdi></p><p>{product.data?.description}</p></div> : <>
      {!isNew && form.active && <p><Link className="text-link" href={`/product/${encodeURIComponent(product.data?.slug || '')}`} target="_blank" rel="noreferrer">مشاهده در گالری <ExternalLink size={15} /></Link></p>}
      <form className="admin-form" onSubmit={save}>
        <fieldset className="gold-admin-product admin-form-fields" disabled={busy}>
        <section className="panel form-stack">
          <h2>مشخصات زیورآلات</h2>
          <div className="gold-admin-fields">
            <label>نام محصول<input value={form.name} minLength={2} maxLength={180} required onChange={e => update('name', e.target.value)} /></label>
            <label>کد کالا<input value={form.sku} maxLength={80} required dir="ltr" onChange={e => update('sku', e.target.value)} /></label>
            <label>دسته‌بندی<select value={form.category_id} required onChange={e => update('category_id', e.target.value)}>
              <option value="">انتخاب دسته‌بندی</option>
              {form.category_id && !rows.some(row => row.id === form.category_id) && <option value={form.category_id}>دستهٔ فعلی (غیرفعال)</option>}
              {rows.map(row => <option key={row.id} value={row.id}>{categoryLabel(categories.data || [], row.id)}</option>)}
            </select></label>
            <label>نامک آدرس<input value={form.slug} placeholder="خودکار از نام محصول" maxLength={200} dir="auto" onChange={e => update('slug', e.target.value)} /></label>
            <label>وزن هر قطعه (گرم)<input value={weight} inputMode="decimal" placeholder="۲٫۴۲۰" required onChange={e => setWeight(e.target.value)} /></label>
            <label>عیار<input value={Number.isNaN(form.karat) ? '' : form.karat} type="number" min={1} max={24} required onChange={e => update('karat', e.target.valueAsNumber)} /></label>
            <label>اندازه<input value={form.size} maxLength={100} onChange={e => update('size', e.target.value)} /></label>
          </div>
          <label>توضیحات محصول<textarea value={form.description} maxLength={20000} rows={4} onChange={e => update('description', e.target.value)} /></label>
          <label>راهنمای اندازه<textarea value={form.size_guide} maxLength={5000} rows={3} onChange={e => update('size_guide', e.target.value)} /></label>
        </section>
        <section className="panel form-stack">
          <h2>فروش و موجودی</h2>
          <div className="gold-admin-fields">
            <label>قیمت هر قطعه (تومان)<MoneyInput min={1} max={1000000000} required value={form.price || ''} onValueChange={value => update('price', Number(value))} /></label>
            <label>قیمت پیش از تخفیف (تومان)<MoneyInput max={1000000000} value={form.compare_price || ''} onValueChange={value => update('compare_price', Number(value))} /></label>
            <label>موجودی (قطعه)<input inputMode="numeric" required value={Number.isNaN(form.stock) ? '' : form.stock} onChange={e => update('stock', parseQuantity(e.target.value))} /></label>
          </div>
          <label className="inline-check"><input type="checkbox" checked={form.active} onChange={e => update('active', e.target.checked)} /> نمایش و فروش در گالری</label>
          <label className="inline-check"><input type="checkbox" checked={form.featured} onChange={e => update('featured', e.target.checked)} /> نمایش در منتخب گالری</label>
        </section>
        <section className="panel form-stack">
          <h2>تصاویر محصول</h2>
          <div className="gold-admin-photos">
            {form.images.map((src, index) => <figure key={src}>
              <img src={src} alt={index === 0 ? 'تصویر اصلی' : 'تصویر محصول'} />
              <div>
                <button className="icon-button" type="button" data-draft-change disabled={!index} onClick={() => movePhoto(index, -1)} aria-label="انتقال تصویر به ابتدا"><ArrowUp size={16} /></button>
                <button className="icon-button" type="button" data-draft-change disabled={index === form.images.length - 1} onClick={() => movePhoto(index, 1)} aria-label="انتقال تصویر به انتها"><ArrowDown size={16} /></button>
                <button className="icon-button" type="button" data-draft-change onClick={() => update('images', form.images.filter(image => image !== src))} aria-label="حذف تصویر"><X size={16} /></button>
              </div>
            </figure>)}
          </div>
          <button type="button" className="btn outline" disabled={form.images.length >= 12} onClick={() => setPicker(true)}><ImageIcon size={17} /> انتخاب تصویر</button>
        </section>
        </fieldset>
        {error && <p className="error-inline" role="alert">{error}</p>}
        <div className="form-actions gold-admin-save"><button type="submit" className="btn" disabled={busy}><Save size={17} /> {busy ? 'در حال ذخیره…' : 'ذخیره محصول'}</button></div>
      </form>
      {picker && <MediaPicker onClose={() => setPicker(false)} onPick={src => {
        if (!form.images.includes(src)) update('images', [...form.images, src]);
      }} />}
    </>}
  </>;
}
