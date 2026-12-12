import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Breadcrumb } from '@/components/ui';

export const metadata = { title: 'پرسش‌های متداول' };

const questions = [
  ['وزن و عیار طلا را کجا ببینم؟', 'وزن هر قطعه به گرم، عیار و اندازه در صورت ثبت، در صفحهٔ محصول نمایش داده می‌شوند.'],
  ['از هر مدل چند قطعه می‌توانم بخرم؟', 'از هر مدل می‌توانید یک یا چند قطعه تا سقف موجودی سفارش دهید. قیمت نمایش‌داده‌شده برای هر قطعه است.'],
  ['هزینهٔ ارسال چطور محاسبه می‌شود؟', 'هزینهٔ ارسال و جمع نهایی در سبد و پیش از پرداخت نمایش داده می‌شود.'],
  ['پرداخت نامشخص را چطور بررسی کنم؟', 'جزئیات سفارش را از حساب کاربری باز کنید و وضعیت پرداخت را بررسی کنید. در وضعیت «در حال تأیید»، گزینهٔ بررسی دوباره را بزنید.'],
  ['سفارش پرداخت‌نشده را چطور ادامه بدهم؟', 'سفارش در انتظار پرداخت را باز کنید. تا پایان مهلت رزرو می‌توانید پرداخت را ادامه دهید یا سفارش را لغو کنید.'],
  ['کد مرسوله را کجا ببینم؟', 'پس از ارسال، کد مرسوله در جزئیات سفارش ثبت می‌شود. از همان صفحه می‌توانید کد را کپی کنید و وارد سامانهٔ پیگیری شوید.'],
];

export default function FAQPage() {
  return <main className="container page-content info-page gold-info-page">
    <Breadcrumb current="پرسش‌های متداول" />
    <header className="gold-page-heading"><h1>پرسش‌های متداول</h1></header>
    <div className="gold-faq-list">{questions.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div>
    <Link href="/support" className="gold-text-link">گفتگو با پشتیبانی <ArrowLeft size={16} /></Link>
  </main>;
}
