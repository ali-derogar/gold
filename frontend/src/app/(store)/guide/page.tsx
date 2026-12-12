import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Breadcrumb } from '@/components/ui';

export const metadata = { title: 'راهنمای خرید' };
const steps = [
  ['انتخاب زیورآلات', 'با جست‌وجوی نام یا کد کالا و فیلتر دسته، عیار و قیمت، مدل دلخواهتان را پیدا کنید.'],
  ['بررسی مشخصات و تعداد', 'عکس‌ها، وزن، عیار و اندازهٔ ثبت‌شده را ببینید. یک یا چند قطعه تا سقف موجودی به سبد اضافه کنید.'],
  ['مرور سبد خرید', 'قیمت هر قطعه، تعداد، تخفیف و هزینهٔ ارسال را بررسی کنید. اگر قیمت یا موجودی تغییر کند، سبد پیام به‌روزرسانی نشان می‌دهد.'],
  ['ورود و ثبت آدرس', 'وارد حساب شوید، آدرس و کد پستی را وارد کنید و مبلغ نهایی را پیش از پرداخت تأیید کنید.'],
  ['پرداخت و پیگیری', 'وضعیت پرداخت و کد مرسوله را در بخش سفارش‌های حساب کاربری بررسی کنید.'],
];

export default function GuidePage() {
  return <main className="container page-content info-page gold-info-page">
    <Breadcrumb current="راهنمای خرید" />
    <header className="gold-page-heading"><h1>راهنمای خرید</h1></header>
    <ol className="gold-info-list">{steps.map(([title, text]) => <li key={title}><h2>{title}</h2><p>{text}</p></li>)}</ol>
    <div className="gold-info-actions"><Link href="/shop" className="btn">مشاهدهٔ زیورآلات <ArrowLeft size={17} /></Link><Link className="gold-text-link" href="/faq">پرسش‌های متداول</Link></div>
  </main>;
}
