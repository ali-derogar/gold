import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Breadcrumb } from '@/components/ui';
export const metadata = { title: 'پرسش‌های متداول' };
const questions = [
  ['چطور وارد حسابم شوم؟', 'شماره موبایل را وارد کنید و کد شش‌رقمی پیامک‌شده را بنویسید. کد دو دقیقه اعتبار دارد.'],
  ['چطور سایز و وزن را انتخاب کنم؟', 'در صفحهٔ محصول، یکی از ترکیب‌های موجود را انتخاب کنید. قیمت نهایی و موجودی هر ترکیب جداگانه نمایش داده می‌شود.'],
  ['آیا می‌توانم یک قطعه بخرم؟', 'بله، هر محصول به‌صورت تکی فروخته می‌شود. تعداد قطعه را در صفحهٔ محصول انتخاب کنید.'],
  ['هزینه ارسال چقدر است؟', 'هزینه ارسال و شرط ارسال رایگان، بر اساس تنظیمات فعلی فروشگاه، در سبد و پیش از پرداخت محاسبه و نمایش داده می‌شود.'],
  ['درگاه باز نشد یا نتیجه پرداخت مشخص نیست؛ چه کنم؟', 'سفارش ثبت‌شده در حساب کاربری باقی می‌ماند. جزئیات آن را باز کن و نتیجه پرداخت را بررسی کن. اگر وضعیت «در حال تأیید» است، دوباره پرداخت نکن. دکمه بررسی مجدد، نتیجه را از درگاه دریافت می‌کند.'],
  ['چطور سفارش پرداخت‌نشده را ادامه دهم؟', 'در بخش سفارش‌های حساب کاربری، سفارش در انتظار پرداخت را باز کن. تا پایان مهلت رزرو می‌توانی پرداخت را ادامه بدهی. پس از انقضا، موجودی و قیمت خرید جدید دوباره بررسی می‌شوند.'],
  ['چطور مرسوله را پیگیری کنم؟', 'پس از ارسال، کد مرسوله در جزئیات سفارش قرار می‌گیرد. آن را کپی کن و در سامانه شرکت ملی پست وارد کن.'],
  ['آیا می‌توانم آدرس سفارش را تغییر دهم؟', 'آدرس‌های ذخیره‌شده برای خریدهای بعدی قابل ویرایش‌اند. آدرس سفارش ثبت‌شده با این کار تغییر نمی‌کند؛ برای تغییر آن پیش از ارسال با پشتیبانی هماهنگ کن.'],
  ['چطور سفارش پرداخت‌نشده را لغو کنم؟', 'در جزئیات سفارش، گزینهٔ لغو سفارش را بزن. برای پیگیری سفارش پرداخت‌شده با پشتیبانی تماس بگیر.'],
];
export default function FAQPage() { return <main className="container page-content info-page faq-page"><Breadcrumb current="پرسش‌های متداول" /><header className="page-heading store-page-heading info-masthead"><div><span className="eyebrow">ZARRIN / QUICK ANSWERS</span><h1>پرسش تو هم همین است؟</h1><p>پاسخ‌های کوتاه برای خرید، پرداخت و پیگیری سفارش.</p></div><span className="page-heading-stamp" dir="ltr">ZARRIN<br />FAQ</span></header><article className="content-copy info-page-copy faq-copy"><div className="faq-list">{questions.map(([q,a], index) => <details key={q}><summary><span className="faq-number" dir="ltr">{String(index + 1).padStart(2, '0')}</span><span>{q}</span></summary><p>{a}</p></details>)}</div><aside className="info-help-callout"><div><span className="eyebrow">STILL NEED A HAND?</span><p>پاسخت را پیدا نکردی؟ تیم پشتیبانی همراهت است.</p></div><Link href="/support" className="btn">گفتگو با پشتیبانی <ArrowLeft size={15} /></Link></aside></article></main>; }
