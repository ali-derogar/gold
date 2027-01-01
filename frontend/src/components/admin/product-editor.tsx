'use client';
import { markAdminDraft, useAdminReturn } from '@/components/admin-tools';
import { MediaPicker, ModelField, Title } from '@/components/admin-widgets';
import { MoneyInput } from '@/components/money-input';
import { useStore } from '@/components/providers';
import { ErrorState, Loading, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import { createClientId } from '@/lib/client-id';
import { fallbackToPlaceholder } from '@/lib/image-fallback';
import type { Category, Product, Variant } from '@/lib/types';
import { categoryLabel, flattenCategories } from '@/lib/types';
import { ArrowLeft, ExternalLink, Plus, Save, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';

type VariantDraft = Omit<Variant, 'weight_mg'> & { weight_g: string };
type ProductDraft = Pick<Product, 'id' | 'name' | 'slug' | 'sku' | 'category_id' | 'images' | 'studio_model_url' | 'description' | 'size_guide' | 'active' | 'featured' | 'revision'> & { variants: VariantDraft[] };
const freshVariant = (): VariantDraft => ({ id: createClientId(), size: '', weight_g: '', karat: 18, price: 0, compare_price: 0, stock: 0 });
const emptyProduct = (): ProductDraft => ({ id: '', name: '', slug: '', sku: '', category_id: '', images: [], studio_model_url: '', description: '', size_guide: '', variants: [freshVariant()], active: true, featured: false });
const productImageRatioHint = 'عکس واضح و ترجیحاً مربعی یا عمودی از خود قطعهٔ طلا.';

export function ProductEditor({ id }: { id: string }) {
  const isNew = id === 'new', router = useRouter(), { toast } = useStore();
  const returnTo = useAdminReturn('/admin/products'), editorForm = useRef<HTMLFormElement>(null), imageHintId = useId();
  const product = useLoad<Product>(!isNew ? '/admin/products/' + id : null), categories = useLoad<Category[]>('/categories');
  const [form, setForm] = useState<ProductDraft>(emptyProduct()), [busy, setBusy] = useState(false), [error, setError] = useState(''), [picker, setPicker] = useState(false);
  const categoryRows = flattenCategories(categories.data || []);
  useEffect(() => {
    if (isNew) { setForm(current => ({ ...current, sku: `ZR-${createClientId().slice(0, 8).toUpperCase()}` })); return; }
    if (!product.data) return;
    const value = product.data;
    const variants = value.variants?.length ? value.variants.map(variant => ({ ...variant, weight_g: variant.weight_mg ? String(Number((variant.weight_mg / 1000).toFixed(3))) : '' })) : [{ ...freshVariant(), weight_g: '', karat: 18, price: value.price || 0, stock: 0 }];
    setForm({ id: value.id, name: value.name || '', slug: value.slug || '', sku: value.sku || '', category_id: value.category_id || '', images: value.images || [], studio_model_url: value.studio_model_url || '', description: value.description || '', size_guide: value.size_guide || '', variants, active: value.active !== false, featured: Boolean(value.featured), revision: value.revision });
  }, [isNew, product.data, id]);
  const update = <K extends keyof ProductDraft>(key: K, value: ProductDraft[K]) => setForm(current => ({ ...current, [key]: value }));
  const changeVariant = (variantId: string, changes: Partial<VariantDraft>) => update('variants', form.variants.map(variant => variant.id === variantId ? { ...variant, ...changes } : variant));
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (busy) return;
    setError('');
    if (!form.category_id) return setError('یک دسته‌بندی انتخاب کنید.');
    if (!form.variants.length) return setError('حداقل یک گزینهٔ سایز و وزن لازم است.');
    const variants: Variant[] = [];
    for (const variant of form.variants) {
      const weight = Math.round(Number(variant.weight_g) * 1000);
      if (!Number.isInteger(weight) || weight < 1) return setError('وزن هر گزینه را به گرم و با حداکثر سه رقم اعشار وارد کنید.');
      if (!Number.isInteger(variant.price) || variant.price < 1) return setError('قیمت نهایی همهٔ گزینه‌ها را وارد کنید.');
      if (variant.compare_price && variant.compare_price <= variant.price) return setError('قیمت قبل از تخفیف باید بیشتر از قیمت نهایی باشد.');
      if (!Number.isInteger(variant.stock) || variant.stock < 0) return setError('موجودی هر گزینه باید عدد صحیح و صفر یا بیشتر باشد.');
      variants.push({ id: variant.id, size: variant.size.trim(), weight_mg: weight, karat: variant.karat, price: variant.price, compare_price: variant.compare_price, stock: variant.stock });
    }
    setBusy(true);
    try {
      const body = { ...(form.revision !== undefined ? { revision: form.revision } : {}), name: form.name, slug: form.slug, sku: form.sku, category_id: form.category_id, images: form.images, studio_model_url: form.studio_model_url, description: form.description, size_guide: form.size_guide || '', variants, active: form.active, featured: form.featured };
      await api('/admin/products' + (isNew ? '' : '/' + id), { method: isNew ? 'POST' : 'PUT', body: JSON.stringify(body) });
      editorForm.current?.dispatchEvent(new Event('admin:saved', { bubbles: true }));
      toast('محصول و گزینه‌های آن ذخیره شدند.'); router.push(returnTo);
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  };
  if ((!isNew && product.loading) || categories.loading) return <Loading />;
  if (product.error || categories.error) return <ErrorState message={product.error || categories.error} retry={() => { product.refresh(); categories.refresh(); }} />;
  return <>
    <Title title={isNew ? 'افزودن زیورآلات' : 'ویرایش محصول'} subtitle="مشخصات محصول و موجودی مستقل هر سایز و وزن را ثبت کنید."><Link className="btn outline" href={returnTo}>بازگشت <ArrowLeft size={15} /></Link></Title>
    <div className="admin-editor-links">{!isNew && form.active && <Link className="text-link" href={'/product/' + form.slug} target="_blank" rel="noreferrer">مشاهده در فروشگاه <ExternalLink size={14} /></Link>}</div>
    <form ref={editorForm} className="admin-form jewelry-admin-form" onSubmit={save}>
      <fieldset className="admin-form-fields" disabled={busy}>
        <section className="panel"><h2>اطلاعات محصول</h2><div className="form-grid">
          <label>نام محصول<input required minLength={2} maxLength={180} value={form.name} onChange={event => { const name = event.target.value; setForm(current => ({ ...current, name, ...(isNew ? { slug: name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') } : {}) })); }} /></label>
          <label>کد کالا<input dir="ltr" required maxLength={80} value={form.sku} onChange={event => update('sku', event.target.value)} /></label>
          <label>نامک صفحه<input required maxLength={200} value={form.slug} onChange={event => update('slug', event.target.value)} /></label>
          <label>دسته‌بندی<select required value={form.category_id} onChange={event => update('category_id', event.target.value)}><option value="">انتخاب دسته‌بندی</option>{categoryRows.map(category => <option key={category.id} value={category.id}>{categoryLabel(categories.data || [], category.id) || category.name}</option>)}</select></label>
          <label className="span-2">توضیحات<textarea maxLength={20000} value={form.description} onChange={event => update('description', event.target.value)} /></label>
          <label className="span-2">راهنمای سایز<textarea maxLength={5000} placeholder="مثلاً روش تعیین سایز انگشتر" value={form.size_guide || ''} onChange={event => update('size_guide', event.target.value)} /></label>
        </div></section>
        <section className="panel"><h2>تصاویر محصول</h2><p className="admin-note">تصویر اول، عکس اصلی فروشگاه است. حداکثر ۱۲ تصویر.</p>
          <div className="admin-images">{form.images.map((src, index) => <div className="admin-image" key={`${src}-${index}`}><img src={src} alt={`تصویر ${index + 1}`} onError={fallbackToPlaceholder} /><button type="button" aria-label="حذف تصویر" onClick={() => update('images', form.images.filter((_, i) => i !== index))}><X size={13} /></button><div className="image-order-actions"><button type="button" disabled={!index} onClick={() => update('images', [src, ...form.images.filter((_, i) => i !== index)])}>{index ? 'تصویر اصلی' : 'اصلی'}</button><button type="button" disabled={!index} aria-label="جابجایی به قبل" onClick={() => { const images = [...form.images]; [images[index - 1], images[index]] = [images[index], images[index - 1]]; update('images', images); }}>→</button><button type="button" disabled={index === form.images.length - 1} aria-label="جابجایی به بعد" onClick={() => { const images = [...form.images]; [images[index + 1], images[index]] = [images[index], images[index + 1]]; update('images', images); }}>←</button></div></div>)}</div>
          <button className="btn outline small" type="button" aria-describedby={imageHintId} disabled={form.images.length >= 12} onClick={() => setPicker(true)}><Plus size={15} />افزودن تصویر</button><p className="image-ratio-hint" id={imageHintId}>{productImageRatioHint}</p>
        </section>
        <section className="panel"><h2>مدل سه‌بعدی محصول</h2><p className="admin-note">با ثبت مدل، دکمهٔ مشاهدهٔ سه‌بعدی در جزئیات محصول نمایش داده می‌شود.</p><ModelField value={form.studio_model_url || ''} change={url => update('studio_model_url', url)} /></section>
        <section className="panel jewelry-variants-editor"><div className="section-head"><div><h2>گزینه‌های فروش</h2><p className="admin-note">برای هر سایز و وزن، قیمت نهایی و موجودی جداگانه وارد کنید.</p></div><button type="button" className="btn outline small" disabled={form.variants.length >= 200} onClick={() => update('variants', [...form.variants, freshVariant()])}><Plus size={15} />گزینهٔ جدید</button></div>
          <div className="jewelry-admin-variants">{form.variants.map((variant, index) => <div className="jewelry-admin-variant" key={variant.id}><div className="jewelry-admin-variant-title"><strong>گزینهٔ {index + 1}</strong><button type="button" className="icon-button" aria-label={`حذف گزینه ${index + 1}`} disabled={form.variants.length <= 1} onClick={() => update('variants', form.variants.filter(item => item.id !== variant.id))}><Trash2 size={16} /></button></div>
            <div className="form-grid"><label>سایز<input maxLength={60} placeholder="مثلاً ۵۴" value={variant.size} onChange={event => changeVariant(variant.id, { size: event.target.value })} /></label>
              <label>وزن (گرم)<input inputMode="decimal" required placeholder="مثلاً ۲٫۴۲۰" value={variant.weight_g} onChange={event => changeVariant(variant.id, { weight_g: event.target.value.replace(/[^0-9.]/g, '') })} /></label>
              <label>عیار<select value={variant.karat} onChange={event => changeVariant(variant.id, { karat: Number(event.target.value) })}>{[14, 18, 21, 22, 24].map(value => <option key={value} value={value}>{value} عیار</option>)}</select></label>
              <label>قیمت نهایی (تومان)<MoneyInput required min={1} max={1_000_000_000} value={variant.price || ''} onValueChange={value => changeVariant(variant.id, { price: Number(value) })} /></label>
              <label>قیمت پیش از تخفیف (اختیاری)<MoneyInput max={1_000_000_000} value={variant.compare_price || ''} onValueChange={value => changeVariant(variant.id, { compare_price: Number(value) })} /></label>
              <label>موجودی این ترکیب<input type="number" required min={0} max={100000} value={variant.stock} onChange={event => changeVariant(variant.id, { stock: event.target.value === '' ? 0 : event.target.valueAsNumber })} /></label>
            </div></div>)}</div>
        </section>
        <section className="panel"><div className="form-grid"><label className="inline-check"><input type="checkbox" checked={form.active} onChange={event => update('active', event.target.checked)} />نمایش در فروشگاه</label><label className="inline-check"><input type="checkbox" checked={form.featured} onChange={event => update('featured', event.target.checked)} />محصول منتخب</label></div></section>
        {error && <div className="error-inline" role="alert">{error}</div>}
        <div className="form-actions"><button className="btn green" disabled={busy} type="submit"><Save size={16} />{busy ? 'در حال ذخیره…' : 'ذخیرهٔ محصول'}</button><Link className="btn outline" href={returnTo}>انصراف</Link></div>
      </fieldset>
    </form>
    {picker && <MediaPicker ratioHint={productImageRatioHint} onPick={url => { update('images', [...form.images, url]); markAdminDraft(editorForm.current); }} onClose={() => setPicker(false)} />}
  </>;
}
