import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Breadcrumb } from '@/components/ui';
export const metadata = { title: 'راهنمای خرید' };
const steps = [
  ['انتخاب زیورآلات', 'محصول دلخواه را با دسته‌بندی، نام یا کد کالا پیدا کنید.'],
  ['انتخاب سایز و وزن', 'در صفحهٔ محصول، ترکیب موجودِ سایز، وزن و عیار را انتخاب کنید. هر ترکیب قیمت نهایی و موجودی جداگانه دارد.'],
  ['تعیین تعداد', 'تعداد قطعه را مشخص کنید و گزینه را به سبد خرید بیفزایید.'],
  ['مرور سبد', 'قیمت و موجودی از سرور بررسی می‌شود. کد تخفیف و هزینهٔ ارسال نیز پیش از پرداخت محاسبه می‌شوند.'],
  ['ورود و ثبت نشانی', 'با شماره موبایل وارد شوید و نشانی گیرنده را انتخاب یا ثبت کنید.'],
  ['پرداخت و پیگیری', 'پس از ثبت سفارش به درگاه پرداخت بروید و وضعیت سفارش و کد مرسوله را از حساب کاربری پیگیری کنید.'],
];
export default function GuidePage() { return <main className="container page-content info-page guide-page"><Breadcrumb current="راهنمای خرید" /><header className="page-heading store-page-heading info-masthead"><div><span className="eyebrow">گالری زرین · راهنمای خرید</span><h1>از انتخاب تا تحویل</h1><p>خرید تکی طلا با جزئیات روشن برای هر گزینه.</p></div><span className="page-heading-stamp">زرین<br />راهنما</span></header><article className="content-copy info-page-copy guide-copy"><div className="guide-steps">{steps.map(([title, text], index) => <section className="guide-step" key={title}><span dir="ltr">{String(index + 1).padStart(2, '0')}</span><div><h2>{title}</h2><p>{text}</p></div></section>)}</div><div className="guide-footer"><Link href="/shop" className="btn">شروع انتخاب <ArrowLeft size={17} /></Link><p>پرسشی دارید؟ <Link className="underlined" href="/faq">پرسش‌های متداول</Link> یا <Link className="underlined" href="/support">پشتیبانی</Link> را ببینید.</p></div></article></main>; }
