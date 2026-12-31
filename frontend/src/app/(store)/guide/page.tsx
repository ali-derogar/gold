import Link from 'next/link';
import { ArrowLeft, Ruler } from 'lucide-react';
import { Breadcrumb } from '@/components/ui';
import { money } from '@/lib/types';

export const metadata = { title: 'راهنمای خرید' };
const steps = [
  ['انتخاب زیورآلات', 'محصول دلخواه را با دسته‌بندی، نام یا کد کالا پیدا کنید.'],
  ['سایز، وزن و تعداد', 'در صفحهٔ محصول، ترکیب سایز، وزن و عیار را انتخاب کنید. تعداد قطعه را وارد کنید و مبلغ را پیش از افزودن به سبد ببینید.'],
  ['مرور سبد خرید', 'قیمت و موجودی دوباره بررسی می‌شود. کد تخفیف و هزینهٔ ارسال نیز پیش از پرداخت محاسبه می‌شوند.'],
  ['ثبت نشانی و پرداخت', 'با شمارهٔ موبایل وارد شوید، نشانی گیرنده را وارد کنید و پس از ثبت سفارش به درگاه پرداخت بروید.'],
  ['پیگیری سفارش', 'وضعیت سفارش و کد مرسوله را در حساب کاربری یا صفحهٔ پیگیری بررسی کنید.'],
];

export default function GuidePage() {
  return (
    <main className="container page-content info-page guide-page">
      <Breadcrumb current="راهنمای خرید" />
      <header className="page-heading store-page-heading info-masthead"><div><h1>راهنمای خرید</h1><p>از انتخاب سایز تا تحویل سفارش</p></div></header>
      <div className="atelier-guide-layout">
        <section id="ring-size" className="panel atelier-sizing">
          <Ruler size={28} strokeWidth={1.5} aria-hidden="true" />
          <h2>اندازه‌گیری سایز انگشتر</h2>
          <ol>
            <li>انگشتری را که برای همان انگشت مناسب است، روی سطح صاف بگذارید.</li>
            <li>با خط‌کش، قطر داخلی حلقه را از یک لبهٔ داخلی تا لبهٔ مقابل، بر حسب میلی‌متر اندازه بگیرید.</li>
            <li>اندازه را با راهنمای همان محصول تطبیق دهید. اگر بین دو سایز هستید، پیش از خرید از گالری بپرسید.</li>
          </ol>
          <Link href="/support" className="atelier-section-link">پرسش دربارهٔ سایز<ArrowLeft size={17} /></Link>
        </section>
        <article className="content-copy info-page-copy guide-copy">
          <h2>مراحل سفارش</h2>
          <div className="guide-steps">{steps.map(([title, description], index) => (
            <section className="guide-step" key={title}><span>{money(index + 1)}</span><div><h3>{title}</h3><p>{description}</p></div></section>
          ))}</div>
          <div className="guide-footer"><Link href="/shop" className="btn">دیدن زیورآلات <ArrowLeft size={17} /></Link><Link className="text-link" href="/faq">پرسش‌های متداول</Link></div>
        </article>
      </div>
    </main>
  );
}
