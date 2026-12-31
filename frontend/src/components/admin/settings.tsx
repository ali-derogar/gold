'use client';
import { ImageField, Title } from '@/components/admin-widgets';
import { MoneyInput } from '@/components/money-input';
import { useStore } from '@/components/providers';
import { ErrorState, Loading, useLoad } from '@/components/ui';
import { AdminAbout } from '@/components/website-admin';
import { MapPicker } from '@/components/admin/map-picker';
import { api } from '@/lib/api';
import { homeCategories, homeCategoryLimit } from '@/lib/home-categories';
import { mapShareUrl } from '@/lib/map';
import { categoryLabel, flattenCategories, money, type Category, type Store } from '@/lib/types';
import { Save } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

type SettingsDraft = Omit<Store, 'shipping_fee' | 'free_shipping_threshold'> & {
  shipping_fee: string;
  free_shipping_threshold: string;
};

function HomeCategoryFields({
  categoryIds,
  onChange,
}: {
  categoryIds: string[] | null;
  onChange: (ids: string[] | null) => void;
}) {
  const { data: categories, loading, error, refresh } = useLoad<Category[]>('/categories/tree');
  if (loading) return <Loading label="در حال دریافت دسته‌بندی‌ها…" />;
  if (error || !categories) return <ErrorState message={error} retry={refresh} />;

  const options = flattenCategories(categories);
  const selected = categoryIds ?? homeCategories(categories).map((category) => category.id);
  return (
    <div className="admin-settings-category-fields">
      <p className="admin-note">دسته‌بندی کارت‌های بخش «دنبال چه چیزی می‌گردید؟» را انتخاب کنید.</p>
      {categoryIds == null && <p className="admin-note">در حالت خودکار، سه دسته‌بندی اصلی اول نمایش داده می‌شوند.</p>}
      <div className="form-grid">
        {Array.from({ length: homeCategoryLimit }, (_, index) => {
          const currentId = selected[index] ?? '';
          return (
            <label key={index}>
              دسته‌بندی کارت {money(index + 1)}
              <select
                value={currentId}
                onChange={(event) => {
                  const id = event.target.value;
                  const next = [...selected];
                  const previousIndex = selected.indexOf(id);
                  if (id && previousIndex !== -1) next[previousIndex] = currentId;
                  next[index] = id;
                  onChange(next);
                }}
              >
                <option value="">بدون دسته‌بندی</option>
                {currentId && !options.some((category) => category.id === currentId) && (
                  <option value={currentId}>دسته‌بندی در دسترس نیست</option>
                )}
                {options.map((category) => (
                  <option key={category.id} value={category.id}>
                    {categoryLabel(categories, category.id)}
                  </option>
                ))}
              </select>
            </label>
          );
        })}
      </div>
      {categoryIds != null && (
        <div className="admin-settings-entity-links">
          <button type="button" className="btn outline small" onClick={() => onChange(null)}>
            بازگشت به انتخاب خودکار
          </button>
        </div>
      )}
    </div>
  );
}

export function AdminSettings() {
  const { data, loading, error, refresh } = useLoad<Store>('/store'),
    { toast } = useStore(),
    router = useRouter();
  const [saveError, setSaveError] = useState('');
  const [form, setForm] = useState<SettingsDraft | null>(null),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data) setForm({
      ...data,
      shipping_fee: String(data.shipping_fee ?? ''),
      free_shipping_threshold: String(data.free_shipping_threshold ?? ''),
    });
  }, [data]);
  if (loading) return <Loading />;
  if (error || !form) return <ErrorState message={error} retry={refresh} />;
  const change = <K extends keyof SettingsDraft>(key: K, value: SettingsDraft[K]) =>
    setForm((f) => (f ? { ...f, [key]: value } : f));
  type HomeTextKey = keyof Pick<
    Store,
    | 'home_hero_kicker'
    | 'home_hero_title'
    | 'home_hero_emphasis'
    | 'home_hero_description'
    | 'home_hero_primary_cta'
    | 'home_hero_secondary_cta'
    | 'home_hero_index'
    | 'home_hero_note_title'
    | 'home_hero_note_subtitle'
    | 'home_hero_image_alt'
    | 'home_ticker'
    | 'home_categories_kicker'
    | 'home_categories_title'
    | 'home_categories_emphasis'
    | 'home_categories_cta'
    | 'home_arrivals_kicker'
    | 'home_arrivals_title'
    | 'home_arrivals_description'
    | 'home_arrivals_cta'
    | 'home_editorial_kicker'
    | 'home_editorial_title'
    | 'home_editorial_emphasis'
    | 'home_editorial_description'
    | 'home_editorial_cta'
    | 'home_sale_kicker'
    | 'home_sale_title'
    | 'home_sale_emphasis'
    | 'home_sale_cta'
    | 'home_sale_description'
    | 'home_sale_product_cta'
    | 'home_manifesto_kicker'
    | 'home_manifesto_title'
    | 'home_manifesto_emphasis'
    | 'home_manifesto_description'
    | 'home_manifesto_cta'
    | 'home_promise_1_title'
    | 'home_promise_1_description'
    | 'home_promise_2_title'
    | 'home_promise_2_description'
    | 'home_promise_3_title'
    | 'home_promise_3_description'
    | 'header_motto'
    | 'header_sale_cta'
    | 'footer_cta_kicker'
    | 'footer_cta_title'
    | 'footer_cta_emphasis'
    | 'footer_cta_button'
    | 'footer_marquee'
    | 'footer_products_heading'
    | 'footer_guide_heading'
    | 'footer_contact_heading'
    | 'footer_copyright_label'
  >;
  type HomeTextListKey =
    | 'home_editorial_image_kickers'
    | 'home_editorial_image_titles'
    | 'home_editorial_image_alts';
  type HomeToggleKey =
    | 'home_show_ticker'
    | 'home_show_categories'
    | 'home_show_arrivals'
    | 'home_show_editorial'
    | 'home_show_sales'
    | 'home_show_manifesto'
    | 'home_show_promises';
  const textField = (key: HomeTextKey, label: string, maxLength = 200, multiline = false) => (
    <label>
      {label}
      {multiline ? (
        <textarea
          value={form[key] || ''}
          maxLength={maxLength}
          onChange={(e) => change(key, e.target.value)}
        />
      ) : (
        <input
          value={form[key] || ''}
          maxLength={maxLength}
          onChange={(e) => change(key, e.target.value)}
        />
      )}
    </label>
  );
  const listField = (key: HomeTextListKey, index: number, label: string) => {
    const fallbacks =
      key === 'home_editorial_image_kickers'
        ? ['ZARRIN JEWELRY / 01', 'GOLD DETAILS / 02']
        : key === 'home_editorial_image_titles'
          ? ['جزئیات درخشان', 'انتخاب شخصی شما']
          : ['زیورآلات طلای گالری زرین', 'جزئیات یک قطعه طلا'];
    return (
      <label>
        {label}
        <input
          value={form[key]?.[index] ?? fallbacks[index]}
          maxLength={120}
          onChange={(e) =>
            setForm((current) => {
              if (!current) return current;
              const values = [...(current[key] || fallbacks)];
              values[index] = e.target.value;
              return { ...current, [key]: values };
            })
          }
        />
      </label>
    );
  };
  const toggleLabels: [HomeToggleKey, string][] = [
    ['home_show_ticker', 'نوار متحرک'],
    ['home_show_categories', 'دسته‌بندی‌ها'],
    ['home_show_arrivals', 'تازه‌رسیده‌ها'],
    ['home_show_editorial', 'تصاویر و داستان کالکشن'],
    ['home_show_sales', 'پیشنهادهای تخفیف'],
    ['home_show_manifesto', 'راهنمای انتخاب'],
    ['home_show_promises', 'مزیت‌های خرید'],
  ];
  return (
    <>
      <Title
        title="تنظیمات فروشگاه"
        subtitle="اطلاعات فروشگاه، متن‌ها و تصویرهای صفحهٔ اصلی، و شرایط ارسال."
      />
      <nav className="admin-section-nav" aria-label="بخش‌های تنظیمات">
        {['اطلاعات فروشگاه', 'ارسال سفارش', 'صفحهٔ اصلی و سربرگ', 'پابرگ', 'درباره ما'].map(
          (title, i) => (
            <a key={title} href={'#settings-' + i}>
              {title}
            </a>
          ),
        )}
      </nav>
      <form
        className="admin-form admin-settings-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const submittedForm = e.currentTarget;
          if (busy) return;
          setBusy(true);
          setSaveError('');
          try {
            await api('/admin/settings', {
              method: 'PUT',
              body: JSON.stringify({
                ...form,
                home_category_ids: form.home_category_ids?.filter(Boolean) ?? null,
                shipping_fee: Number(form.shipping_fee),
                free_shipping_threshold: Number(form.free_shipping_threshold),
              }),
            });
            submittedForm.dispatchEvent(new Event('admin:saved', { bubbles: true }));
            toast('تنظیمات ذخیره شد');
            refresh();
            router.refresh();
          } catch (e) {
            setSaveError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <fieldset className="admin-form-fields" disabled={busy}>
          <div className="admin-settings-grid">
            <section className="panel admin-settings-panel" id="settings-0">
              <h2>اطلاعات فروشگاه و تماس</h2>
              <div className="form-grid">
                <label>
                  نام فروشگاه
                  <input
                    value={form.name}
                    required
                    maxLength={100}
                    onChange={(e) => change('name', e.target.value)}
                  />
                </label>
                <label>
                  متن نوار اطلاع‌رسانی
                  <input
                    value={form.announcement}
                    maxLength={200}
                    onChange={(e) => change('announcement', e.target.value)}
                  />
                </label>
                <label>
                  شماره پشتیبانی
                  <input
                    value={form.support_phone}
                    dir="ltr"
                    required
                    pattern="09[0-9]{9}"
                    onChange={(e) => change('support_phone', e.target.value)}
                  />
                </label>
                <label>
                  ایمیل پشتیبانی
                  <input
                    value={form.support_email || ''}
                    dir="ltr"
                    type="email"
                    maxLength={254}
                    onChange={(e) => change('support_email', e.target.value)}
                  />
                </label>
                <label>
                  آدرس اینستاگرام
                  <input
                    value={form.instagram}
                    dir="ltr"
                    type="url"
                    onChange={(e) => change('instagram', e.target.value)}
                  />
                </label>
                <div className="admin-map-setting">
                  <strong>موقعیت فروشگاه روی نقشه</strong>
                  <MapPicker
                    latitude={form.map_latitude ?? null}
                    longitude={form.map_longitude ?? null}
                    onLocationChange={(latitude, longitude) =>
                      setForm((current) => current ? {
                        ...current,
                        map_latitude: latitude,
                        map_longitude: longitude,
                        map_url: mapShareUrl(latitude, longitude),
                      } : current)
                    }
                  />
                  {(form.map_latitude != null || form.map_longitude != null) && (
                    <button
                      type="button"
                      className="btn outline small"
                      onClick={() => setForm((current) => current ? {
                        ...current,
                        map_latitude: null,
                        map_longitude: null,
                        map_url: '',
                      } : current)}
                    >
                      حذف موقعیت نقشه
                    </button>
                  )}
                </div>
                <label>
                  لینک نقشه
                  <input
                    value={form.map_url || ''}
                    dir="ltr"
                    type="url"
                    maxLength={500}
                    placeholder="با انتخاب نقطه ساخته می‌شود"
                    onChange={(e) => change('map_url', e.target.value)}
                  />
                  <small className="admin-note">برای تنظیمات قبلی، لینک نقشه را می‌توان اینجا نگه داشت یا ویرایش کرد.</small>
                </label>
                <label>
                  عنوان صفحه تماس
                  <input
                    value={form.contact_heading || ''}
                    maxLength={120}
                    onChange={(e) => change('contact_heading', e.target.value)}
                  />
                </label>
                <label>
                  متن معرفی صفحه تماس
                  <textarea
                    value={form.contact_intro || ''}
                    maxLength={500}
                    onChange={(e) => change('contact_intro', e.target.value)}
                  />
                </label>
                <label>
                  آدرس فروشگاه
                  <textarea
                    value={form.address}
                    maxLength={1000}
                    onChange={(e) => change('address', e.target.value)}
                  />
                </label>
                <label>
                  ساعات پاسخ‌گویی
                  <textarea
                    value={form.working_hours || ''}
                    maxLength={500}
                    placeholder="شنبه تا پنجشنبه: ۱۰:۳۰ تا ۲۲:۰۰"
                    onChange={(e) => change('working_hours', e.target.value)}
                  />
                </label>
              </div>
              <small className="admin-note">
                برای چند روز، هر روز را در یک خط بنویس. محتوای «درباره ما» جداگانه در بخش پایین همین
                صفحه ذخیره می‌شود.
              </small>
            </section>
            <section className="panel admin-settings-panel" id="settings-1">
              <h2>ارسال سفارش</h2>
              <div className="form-grid">
                <label>
                  هزینه ارسال (تومان)
                  <MoneyInput
                    max={10_000_000}
                    required
                    value={form.shipping_fee}
                    onValueChange={(value) => change('shipping_fee', value)}
                  />
                </label>
                <label>
                  حداقل خرید برای ارسال رایگان (صفر: غیرفعال)
                  <MoneyInput
                    max={1_000_000_000}
                    required
                    value={form.free_shipping_threshold}
                    onValueChange={(value) => change('free_shipping_threshold', value)}
                  />
                </label>
              </div>
            </section>
            <section className="panel admin-settings-panel admin-settings-home" id="settings-2">
              <h2>محتوای صفحهٔ اصلی</h2>
              <p className="admin-note">
                متن‌ها، تصویرها و نمایش بخش‌های صفحهٔ اصلی را از اینجا عوض کنید. کارت‌های کالا و
                دسته‌بندی از اطلاعات همین کالاها و دسته‌ها ساخته می‌شوند.
              </p>
              <div className="admin-settings-entity-links">
                <Link className="btn outline small" href="/admin/categories">
                  ویرایش دسته‌بندی‌ها
                </Link>
                <Link className="btn outline small" href="/admin/products">
                  ویرایش کالاهای صفحهٔ اصلی
                </Link>
              </div>
              <div className="admin-settings-toggles" aria-label="نمایش بخش‌های صفحه اصلی">
                {toggleLabels.map(([key, label]) => (
                  <label className="inline-check" key={key}>
                    <input
                      type="checkbox"
                      checked={form[key] !== false}
                      onChange={(e) => change(key, e.target.checked)}
                    />
                    <span>نمایش {label}</span>
                  </label>
                ))}
              </div>
              <div className="admin-settings-subgrid">
                <section className="admin-settings-subpanel" aria-labelledby="home-hero-settings">
                  <h3 id="home-hero-settings">بنر اصلی</h3>
                  <ImageField
                    label="تصویر بنر"
                    ratioHint="تصویر افقی با نسبت پیشنهادی ۱۶:۹، مثلاً ۱۶۰۰ در ۹۰۰ پیکسل. در موبایل کناره‌های تصویر برش می‌خورند."
                    value={form.hero_image}
                    change={(url) => change('hero_image', url)}
                  />
                  <div className="form-grid">
                    {textField('home_hero_kicker', 'متن بالای تیتر', 100)}
                    {textField('home_hero_title', 'تیتر اصلی', 100)}
                    {textField('home_hero_emphasis', 'ادامهٔ تیتر با رنگ تأکیدی', 100)}
                    {textField('home_hero_image_alt', 'متن جایگزین تصویر', 200)}
                    {textField('home_hero_description', 'متن معرفی', 500, true)}
                    {textField('home_hero_index', 'نوشتهٔ گوشهٔ بنر', 120)}
                    {textField('home_hero_primary_cta', 'متن دکمهٔ اصلی', 80)}
                    {textField('home_hero_secondary_cta', 'متن پیوند راهنمای خرید', 80)}
                    {textField('home_hero_note_title', 'عنوان کارت دسته‌بندی', 100)}
                    {textField('home_hero_note_subtitle', 'زیرعنوان کارت دسته‌بندی', 120)}
                  </div>
                </section>
                <section className="admin-settings-subpanel" aria-labelledby="home-header-settings">
                  <h3 id="home-header-settings">سربرگ و نوار متحرک</h3>
                  <div className="form-grid">
                    {textField('header_motto', 'نوشتهٔ بالای سربرگ', 120)}
                    {textField('header_sale_cta', 'پیوند تخفیف‌ها', 80)}
                    {textField('home_ticker', 'متن نوار متحرک', 120)}
                  </div>
                  <ImageField
                    label="لوگوی فروشگاه"
                    ratioHint="لوگوی افقی با نسبت پیشنهادی ۲:۱، مثلاً ۸۰۰ در ۴۰۰ پیکسل."
                    value={form.logo || ''}
                    change={(url) => change('logo', url)}
                  />
                </section>
                <section
                  className="admin-settings-subpanel"
                  aria-labelledby="home-categories-settings"
                >
                  <h3 id="home-categories-settings">دسته‌بندی‌ها</h3>
                  <HomeCategoryFields
                    categoryIds={form.home_category_ids ?? null}
                    onChange={(ids) => change('home_category_ids', ids)}
                  />
                  <div className="form-grid">
                    {textField('home_categories_kicker', 'متن بالای عنوان', 100)}
                    {textField('home_categories_title', 'عنوان', 100)}
                    {textField('home_categories_emphasis', 'ادامهٔ عنوان', 100)}
                    {textField('home_categories_cta', 'متن پیوند همهٔ محصولات', 80)}
                  </div>
                </section>
                <section
                  className="admin-settings-subpanel"
                  aria-labelledby="home-arrivals-settings"
                >
                  <h3 id="home-arrivals-settings">تازه‌رسیده‌ها</h3>
                  <div className="form-grid">
                    {textField('home_arrivals_kicker', 'متن بالای عنوان', 100)}
                    {textField('home_arrivals_title', 'عنوان', 100)}
                    {textField('home_arrivals_description', 'توضیح بخش', 300, true)}
                    {textField('home_arrivals_cta', 'متن پیوند محصولات', 80)}
                  </div>
                </section>
                <section
                  className="admin-settings-subpanel"
                  aria-labelledby="home-editorial-settings"
                >
                  <h3 id="home-editorial-settings">تصویرها و داستان کالکشن</h3>
                  <div className="form-grid">
                    {textField('home_editorial_kicker', 'متن بالای عنوان', 100)}
                    {textField('home_editorial_title', 'عنوان', 100)}
                    {textField('home_editorial_emphasis', 'ادامهٔ عنوان', 100)}
                    {textField('home_editorial_description', 'توضیح', 500, true)}
                    {textField('home_editorial_cta', 'متن دکمه', 80)}
                  </div>
                  <div className="admin-settings-subgrid admin-settings-image-grid">
                    {[0, 1].map((i) => (
                      <div className="admin-settings-image-card" key={i}>
                        <ImageField
                          label={'تصویر کالکشن ' + (i + 1)}
                          ratioHint="تصویر عمودی با نسبت پیشنهادی ۳:۴، مثلاً ۹۰۰ در ۱۲۰۰ پیکسل."
                          value={form.editorial_images?.[i] || ''}
                          change={(url) => {
                            const images = [...(form.editorial_images || [])];
                            images[i] = url;
                            change('editorial_images', images);
                          }}
                        />
                        {listField('home_editorial_image_kickers', i, 'نوشتهٔ کوچک روی تصویر')}
                        {listField('home_editorial_image_titles', i, 'عنوان روی تصویر')}
                        {listField('home_editorial_image_alts', i, 'متن جایگزین تصویر')}
                      </div>
                    ))}
                  </div>
                </section>
                <section className="admin-settings-subpanel" aria-labelledby="home-sale-settings">
                  <h3 id="home-sale-settings">پیشنهادهای تخفیف</h3>
                  <div className="form-grid">
                    {textField('home_sale_kicker', 'متن بالای عنوان', 100)}
                    {textField('home_sale_title', 'عنوان', 100)}
                    {textField('home_sale_emphasis', 'ادامهٔ عنوان', 100)}
                    {textField('home_sale_cta', 'متن پیوند تخفیف‌ها', 80)}
                    {textField('home_sale_description', 'توضیح محصول', 300, true)}
                    {textField('home_sale_product_cta', 'متن پیوند محصول', 80)}
                  </div>
                </section>
                <section
                  className="admin-settings-subpanel"
                  aria-labelledby="home-manifesto-settings"
                >
                  <h3 id="home-manifesto-settings">راهنمای انتخاب</h3>
                  <div className="form-grid">
                    {textField('home_manifesto_kicker', 'متن بالای عنوان', 100)}
                    {textField('home_manifesto_title', 'عنوان', 100)}
                    {textField('home_manifesto_emphasis', 'ادامهٔ عنوان', 100)}
                    {textField('home_manifesto_description', 'متن راهنما', 500, true)}
                    {textField('home_manifesto_cta', 'متن دکمهٔ تماس', 80)}
                  </div>
                </section>
                <section
                  className="admin-settings-subpanel"
                  aria-labelledby="home-promises-settings"
                >
                  <h3 id="home-promises-settings">مزیت‌های خرید</h3>
                  <div className="form-grid">
                    {textField('home_promise_1_title', 'عنوان اول', 100)}
                    {textField('home_promise_1_description', 'توضیح اول', 160)}
                    {textField('home_promise_2_title', 'عنوان دوم', 100)}
                    {textField('home_promise_2_description', 'توضیح دوم', 160)}
                    {textField('home_promise_3_title', 'عنوان سوم', 100)}
                    {textField('home_promise_3_description', 'توضیح سوم', 160)}
                  </div>
                </section>
                <section
                  className="admin-settings-subpanel"
                  id="settings-3"
                  aria-labelledby="home-footer-settings"
                >
                  <h3 id="home-footer-settings">پابرگ فروشگاه</h3>
                  <div className="form-grid">
                    <div className="span-2">
                      <label>
                        کد یا لینک اینماد
                        <textarea
                          value={form.enamad_url ?? ''}
                          dir="ltr"
                          rows={3}
                          maxLength={4000}
                          placeholder="https://trustseal.enamad.ir/?id=...&Code=..."
                          aria-describedby="enamad-url-help"
                          onChange={(e) => change('enamad_url', e.target.value)}
                        />
                      </label>
                      <small id="enamad-url-help" className="admin-note">
                        کد کامل HTML دریافتی از پنل اینماد را اینجا بچسبانید. لینک استعلام یا تصویر هم پذیرفته می‌شود.
                      </small>
                    </div>
                    {textField('footer_cta_kicker', 'متن بالای دعوت به خرید', 100)}
                    {textField('footer_cta_title', 'عنوان دعوت به خرید', 100)}
                    {textField('footer_cta_emphasis', 'ادامهٔ عنوان', 100)}
                    {textField('footer_cta_button', 'متن دکمه', 80)}
                    {textField('footer_marquee', 'متن نوار متحرک پابرگ', 120)}
                    {textField('footer_products_heading', 'عنوان ستون محصولات', 80)}
                    {textField('footer_guide_heading', 'عنوان ستون راهنما', 80)}
                    {textField('footer_contact_heading', 'عنوان ستون تماس', 80)}
                    {textField('footer_copyright_label', 'نوشتهٔ پایین پابرگ', 100)}
                  </div>
                </section>
              </div>
            </section>
            <div className="notice admin-settings-notice">
              {form.development
                ? 'محیط توسعه فعال است. کلیدهای سرویس پیامک و درگاه از تنظیمات سرور خوانده می‌شوند.'
                : 'تغییر کلیدهای درگاه و پیامک از تنظیمات امن سرور انجام می‌شود.'}
            </div>
            <p className="error-inline admin-settings-error" role="alert" hidden={!saveError}>
              {saveError}
            </p>
            <div className="form-actions admin-settings-actions">
              <button className="btn green" disabled={busy}>
                <Save size={16} />
                {busy ? 'در حال ذخیره…' : 'ذخیره تنظیمات'}
              </button>
            </div>
          </div>
        </fieldset>
      </form>
      <section id="settings-4" className="admin-settings-about">
        <AdminAbout />
      </section>
    </>
  );
}
