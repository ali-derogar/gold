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
import { categoryLabel, flattenCategories, money } from '@/lib/types';
import { ArrowLeft, ExternalLink, Plus, RefreshCw, Save, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';

type VariantDraft = Omit<Variant, 'weight_mg' | 'price' | 'compare_price'> & { weight_g: string };
type ProductDraft = Pick<Product, 'id' | 'name' | 'slug' | 'sku' | 'category_id' | 'images' | 'studio_model_url' | 'description' | 'size_guide' | 'active' | 'featured' | 'revision'> & {
  gold_price_per_gram: string; tax_percent: string; labor_percent: string; profit_percent: string; vat_percent: string; discount_percent: string;
  variants: VariantDraft[];
};
const freshVariant = (): VariantDraft => ({ id: createClientId(), size: '', weight_g: '', karat: 18, stock: 0 });
const emptyProduct = (): ProductDraft => ({ id: '', name: '', slug: '', sku: '', category_id: '', images: [], studio_model_url: '', description: '', size_guide: '', gold_price_per_gram: '', tax_percent: '0', labor_percent: '0', profit_percent: '0', vat_percent: '0', discount_percent: '0', variants: [freshVariant()], active: true, featured: false });
const productImageRatioHint = 'عکس واضح و ترجیحاً مربعی یا عمودی از خود قطعهٔ طلا.';
const normalizeDecimal = (value: string) => value.replace(/[۰-۹٠-٩]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.includes(digit) ? '۰۱۲۳۴۵۶۷۸۹'.indexOf(digit) : '٠١٢٣٤٥٦٧٨٩'.indexOf(digit))).replace(/[٫٬،]/g, '.').replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1');
const percentValue = (value: string) => Number(normalizeDecimal(value));
function previewVariantPrice(variant: VariantDraft, form: ProductDraft) {
  const goldRate = Number(form.gold_price_per_gram), grams = normalizeDecimal(variant.weight_g), weightMg = Number(grams) * 1000;
  const labor = percentValue(form.labor_percent), profit = percentValue(form.profit_percent), tax = percentValue(form.tax_percent), vat = percentValue(form.vat_percent), discount = percentValue(form.discount_percent);
  if (!Number.isSafeInteger(goldRate) || goldRate < 1 || !/^\d+(?:\.\d{1,3})?$/.test(grams) || !Number.isInteger(weightMg) || weightMg < 1 || [labor, profit, tax, vat, discount].some(value => !Number.isFinite(value))) return null;
  const gold = goldRate * weightMg * variant.karat / 18_000;
  const laborAmount = gold * labor / 100, profitAmount = gold * profit / 100, taxAmount = gold * tax / 100;
  const regular = Math.round(gold + laborAmount + profitAmount + taxAmount + (laborAmount + profitAmount + taxAmount) * vat / 100);
  return { regular, sale: Math.round(regular * (100 - discount) / 100) };
}

export function ProductEditor({ id }: { id: string }) {
  const isNew = id === 'new', router = useRouter(), { toast } = useStore();
  const returnTo = useAdminReturn('/admin/products'), editorForm = useRef<HTMLFormElement>(null), imageHintId = useId();
  const product = useLoad<Product>(!isNew ? '/admin/products/' + id : null), categories = useLoad<Category[]>('/categories');
  const [form, setForm] = useState<ProductDraft>(emptyProduct()), [busy, setBusy] = useState(false), [fetchingGold, setFetchingGold] = useState(false), [error, setError] = useState(''), [picker, setPicker] = useState(false);
  const categoryRows = flattenCategories(categories.data || []);
  useEffect(() => {
    if (isNew) { setForm(current => ({ ...current, sku: `ZR-${createClientId().slice(0, 8).toUpperCase()}` })); return; }
    if (!product.data) return;
    const value = product.data;
    const variants = value.variants?.length ? value.variants.map(variant => ({ id: variant.id, size: variant.size, weight_g: variant.weight_mg ? String(Number((variant.weight_mg / 1000).toFixed(3))) : '', karat: variant.karat, stock: variant.stock })) : [freshVariant()];
    setForm({ id: value.id, name: value.name || '', slug: value.slug || '', sku: value.sku || '', category_id: value.category_id || '', images: value.images || [], studio_model_url: value.studio_model_url || '', description: value.description || '', size_guide: value.size_guide || '', gold_price_per_gram: value.gold_price_per_gram ? String(value.gold_price_per_gram) : '', tax_percent: String(value.tax_percent ?? 0), labor_percent: String(value.labor_percent ?? 0), profit_percent: String(value.profit_percent ?? 0), vat_percent: String(value.vat_percent ?? 0), discount_percent: String(value.discount_percent ?? 0), variants, active: value.active !== false, featured: Boolean(value.featured), revision: value.revision });
  }, [isNew, product.data, id]);
  const update = <K extends keyof ProductDraft>(key: K, value: ProductDraft[K]) => setForm(current => ({ ...current, [key]: value }));
  const changeVariant = (variantId: string, changes: Partial<VariantDraft>) => update('variants', form.variants.map(variant => variant.id === variantId ? { ...variant, ...changes } : variant));
  const fetchGoldPrice = async () => {
    if (fetchingGold) return;
    setFetchingGold(true); setError('');
    try {
      const quote = await api<{ price_toman_per_gram: number }>('/admin/gold-price');
      update('gold_price_per_gram', String(quote.price_toman_per_gram));
    } catch (failure) { setError((failure as Error).message); }
    finally { setFetchingGold(false); }
  };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (busy) return;
    setError('');
    if (!form.category_id) return setError('یک دسته‌بندی انتخاب کنید.');
    if (!form.variants.length) return setError('حداقل یک گزینهٔ سایز و وزن لازم است.');
    const goldPrice = Number(form.gold_price_per_gram);
    if (!Number.isSafeInteger(goldPrice) || goldPrice < 1 || goldPrice > 1_000_000_000) return setError('قیمت هر گرم طلای ۱۸ عیار را به تومان وارد کنید.');
    const percentageDrafts = [form.tax_percent, form.labor_percent, form.profit_percent, form.vat_percent, form.discount_percent];
    if (percentageDrafts.some(value => !value.trim())) return setError('همهٔ درصدها را وارد کنید؛ در صورت نداشتن مقدار، صفر بنویسید.');
    const percentages = percentageDrafts.map(percentValue);
    if (percentages.some(value => !Number.isFinite(value) || value < 0 || value > 100) || percentages[4] >= 100) return setError('درصدها باید بین صفر تا ۱۰۰ باشند و تخفیف باید کمتر از ۱۰۰ درصد باشد.');
    const variants: { id: string; size: string; weight_mg: number; karat: number; stock: number }[] = [];
    for (const variant of form.variants) {
      const normalizedWeight = normalizeDecimal(variant.weight_g), weight = Number(normalizedWeight) * 1000;
      if (!/^\d+(?:\.\d{1,3})?$/.test(normalizedWeight) || !Number.isInteger(weight) || weight < 1) return setError('وزن هر گزینه را به گرم و با حداکثر سه رقم اعشار وارد کنید.');
      if (!Number.isInteger(variant.stock) || variant.stock < 0) return setError('موجودی هر گزینه باید عدد صحیح و صفر یا بیشتر باشد.');
      const preview = previewVariantPrice(variant, form);
      if (!preview || preview.sale < 1 || preview.regular > 1_000_000_000) return setError('قیمت محاسبه‌شدهٔ یکی از گزینه‌ها خارج از بازهٔ مجاز است.');
      variants.push({ id: variant.id, size: variant.size.trim(), weight_mg: weight, karat: variant.karat, stock: variant.stock });
    }
    setBusy(true);
    try {
      const body = { ...(form.revision !== undefined ? { revision: form.revision } : {}), name: form.name, slug: form.slug, sku: form.sku, category_id: form.category_id, images: form.images, studio_model_url: form.studio_model_url, description: form.description, size_guide: form.size_guide || '', gold_price_per_gram: goldPrice, tax_percent: percentages[0], labor_percent: percentages[1], profit_percent: percentages[2], vat_percent: percentages[3], discount_percent: percentages[4], variants, active: form.active, featured: form.featured };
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
        <section className="panel jewelry-pricing-editor"><h2>محاسبهٔ قیمت</h2><p className="admin-note">مبنای طلا از نرخ هر گرم، وزن و عیار به‌دست می‌آید. اجرت، سود و مالیات از این مبلغ و ارزش افزوده از مجموع اجرت، سود و مالیات محاسبه می‌شود.</p>
          <div className="form-grid jewelry-pricing-grid">
            <label>قیمت هر گرم طلای ۱۸ عیار (تومان)<div className="jewelry-gold-price-control"><MoneyInput required min={1} max={1_000_000_000} value={form.gold_price_per_gram} onValueChange={value => update('gold_price_per_gram', value)} /><button className="btn outline small" type="button" disabled={fetchingGold} onClick={fetchGoldPrice}><RefreshCw size={14} className={fetchingGold ? 'spin' : undefined} />{fetchingGold ? 'در حال دریافت…' : 'دریافت نرخ روز'}</button></div></label>
            {([
              ['tax_percent', 'درصد مالیات'], ['labor_percent', 'درصد اجرت'], ['profit_percent', 'درصد سود'], ['vat_percent', 'درصد مالیات بر ارزش افزوده'], ['discount_percent', 'درصد تخفیف'],
            ] as const).map(([key, label]) => <label key={key}>{label}<input required type="text" inputMode="decimal" dir="ltr" placeholder="۰" value={form[key]} onChange={event => update(key, normalizeDecimal(event.target.value))} /><small>{key === 'discount_percent' ? 'اعشار مجاز است؛ روی جمع قیمت محاسبه‌شده اعمال می‌شود.' : 'اعشار مجاز است.'}</small></label>)}
          </div>
        </section>
        <section className="panel jewelry-variants-editor"><div className="section-head"><div><h2>گزینه‌های فروش</h2><p className="admin-note">وزن، عیار و موجودی هر گزینه را وارد کنید؛ قیمت از همین اطلاعات محاسبه می‌شود.</p></div><button type="button" className="btn outline small" disabled={form.variants.length >= 200} onClick={() => update('variants', [...form.variants, freshVariant()])}><Plus size={15} />گزینهٔ جدید</button></div>
          <div className="jewelry-admin-variants">{form.variants.map((variant, index) => <div className="jewelry-admin-variant" key={variant.id}><div className="jewelry-admin-variant-title"><strong>گزینهٔ {index + 1}</strong><button type="button" className="icon-button" aria-label={`حذف گزینه ${index + 1}`} disabled={form.variants.length <= 1} onClick={() => update('variants', form.variants.filter(item => item.id !== variant.id))}><Trash2 size={16} /></button></div>
            <div className="form-grid"><label>سایز<input maxLength={60} placeholder="مثلاً ۵۴" value={variant.size} onChange={event => changeVariant(variant.id, { size: event.target.value })} /></label>
              <label>وزن (گرم)<input inputMode="decimal" required placeholder="مثلاً ۲٫۴۲۰" value={variant.weight_g} onChange={event => changeVariant(variant.id, { weight_g: normalizeDecimal(event.target.value) })} /></label>
              <label>عیار<select value={variant.karat} onChange={event => changeVariant(variant.id, { karat: Number(event.target.value) })}>{[14, 18, 21, 22, 24].map(value => <option key={value} value={value}>{value} عیار</option>)}</select></label>
              <label>موجودی این ترکیب<input type="number" required min={0} max={100000} value={variant.stock} onChange={event => changeVariant(variant.id, { stock: event.target.value === '' ? 0 : event.target.valueAsNumber })} /></label>
            </div>{(() => { const preview = previewVariantPrice(variant, form); return <div className="jewelry-price-preview" aria-live="polite">{preview ? <><span>قیمت پیش از تخفیف: {money(preview.regular)} تومان</span><strong>قیمت نهایی: {money(preview.sale)} تومان</strong></> : <span>برای نمایش قیمت، نرخ طلا و وزن را وارد کنید.</span>}</div>; })()}</div>)}</div>
        </section>
        <section className="panel"><div className="form-grid"><label className="inline-check"><input type="checkbox" checked={form.active} onChange={event => update('active', event.target.checked)} />نمایش در فروشگاه</label><label className="inline-check"><input type="checkbox" checked={form.featured} onChange={event => update('featured', event.target.checked)} />محصول منتخب</label></div></section>
        {error && <div className="error-inline" role="alert">{error}</div>}
        <div className="form-actions"><button className="btn green" disabled={busy} type="submit"><Save size={16} />{busy ? 'در حال ذخیره…' : 'ذخیرهٔ محصول'}</button><Link className="btn outline" href={returnTo}>انصراف</Link></div>
      </fieldset>
    </form>
    {picker && <MediaPicker ratioHint={productImageRatioHint} onPick={url => { update('images', [...form.images, url]); markAdminDraft(editorForm.current); }} onClose={() => setPicker(false)} />}
  </>;
}
