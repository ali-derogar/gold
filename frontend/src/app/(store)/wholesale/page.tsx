import Link from 'next/link';
import { ArrowLeft, Scale, Sparkles } from 'lucide-react';
import { Breadcrumb } from '@/components/ui';

export const metadata = { title: 'خرید تکی طلا' };

export default function Page() {
  return <main className="container page-content info-page wholesale-page jewelry-info-page">
    <Breadcrumb current="خرید تکی" />
    <header className="page-heading store-page-heading info-masthead"><div><span className="eyebrow">گالری زرین · خرید اینترنتی</span><h1>هر قطعه، انتخاب شما</h1><p>زیورآلات را تکی بخرید و پیش از سفارش مشخصات دقیق هر گزینه را ببینید.</p></div><span className="page-heading-stamp"><Sparkles size={30} /><br />زرین</span></header>
    <article className="content-copy info-page-copy jewelry-buying-guide"><h2>چطور خرید کنم؟</h2><ol><li>محصول دلخواه را از فروشگاه باز کنید.</li><li>ترکیب دقیق سایز، وزن و عیار را انتخاب کنید.</li><li>قیمت نهایی و موجودی همان ترکیب را بررسی کنید.</li><li>تعداد قطعه را مشخص کنید و سفارش را ثبت کنید.</li></ol><p className="jewelry-buying-note"><Scale size={20} />قیمت و موجودی هر ترکیب به‌صورت مستقل در صفحهٔ همان محصول نمایش داده می‌شود.</p><Link className="btn" href="/shop">مشاهدهٔ زیورآلات <ArrowLeft size={16} /></Link></article>
  </main>;
}
