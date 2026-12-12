import Link from 'next/link';
import { Breadcrumb } from '@/components/ui';

export const metadata = { title: 'شرایط خرید' };
const sections = [
  ['ثبت سفارش', 'پیش از ثبت، وزن، عیار، اندازه و تعداد قطعات را مرور کنید. قیمت‌ها به تومان هستند و مبلغ نهایی با هزینهٔ ارسال و تخفیف نمایش داده می‌شود.'],
  ['رزرو و پرداخت', 'با ثبت سفارش، موجودی برای پرداخت به مدت ۳۰ دقیقه رزرو می‌شود. پس از تأیید پرداخت، وضعیت سفارش به‌روز می‌شود.'],
  ['ارسال و پیگیری', 'اطلاعات گیرنده و آدرس را پیش از ثبت بررسی کنید. پس از ارسال، کد مرسوله در جزئیات سفارش قابل مشاهده است.'],
  ['تغییر یا پیگیری سفارش', 'سفارش پرداخت‌نشده را از جزئیات سفارش لغو کنید. برای پیگیری، تغییر سفارش پرداخت‌شده یا گزارش مغایرت با پشتیبانی تماس بگیرید.'],
];

export default function Page() {
  return <main className="container page-content info-page gold-info-page">
    <Breadcrumb current="شرایط خرید" />
    <header className="gold-page-heading"><h1>شرایط خرید</h1></header>
    <div className="gold-info-list">{sections.map(([title, text]) => <section key={title}><h2>{title}</h2><p>{text}</p></section>)}</div>
    <Link href="/support" className="gold-text-link">ارتباط با پشتیبانی</Link>
  </main>;
}
