import Link from 'next/link';
import { ArrowLeft, ArrowUpLeft } from 'lucide-react';
import { AboutContentSection } from '@/components/about-content-section';
import { Breadcrumb } from '@/components/ui';
import { serverApi } from '@/lib/server';
import type { AboutSection, Store } from '@/lib/types';

export const metadata = { title: 'دربارهٔ گالری زرین' };
export default async function Page() {
  const [content, store] = await Promise.all([serverApi<{ sections: AboutSection[] }>('/about'), serverApi<Store>('/store')]);
  return <main className="container page-content about-page jewelry-about-page"><Breadcrumb current="دربارهٔ گالری زرین" />
    <header className="about-hero"><div className="about-hero-copy"><span className="eyebrow">گالری زرین</span><h1>طلا با جزئیاتی که می‌دانید</h1><p>در فروشگاه گالری زرین، سایز، وزن، عیار، قیمت نهایی و موجودی هر گزینه پیش از خرید در دسترس است. هر قطعه را جداگانه انتخاب و سفارش دهید.</p><Link className="btn" href="/shop">مشاهدهٔ زیورآلات <ArrowLeft size={16} /></Link></div><div className="about-wordmark" aria-label="گالری زرین">زرین<span>GOLD · JEWELRY · DETAILS</span><i><ArrowUpLeft size={22} /></i></div></header>
    <div className="about-sections">{content.sections.length ? content.sections.map((section, index) => <AboutContentSection key={section.id} section={section} muted={index % 2 === 1} />) : <><section className="about-copy-section"><div><h2>انتخاب شفاف</h2><p>ترکیب‌های موجود و مشخصات دقیق هر قطعه در صفحهٔ محصول نمایش داده می‌شوند.</p></div></section><section className="about-copy-section muted"><div><h2>پشتیبانی همراه شماست</h2><p>{store.address || 'برای راهنمایی دربارهٔ انتخاب سایز و ثبت سفارش با گالری زرین در ارتباط باشید.'}</p></div></section></>}</div>
    <section className="about-bottom-cta"><div><span className="eyebrow">گالری زرین</span><h2>قطعهٔ دلخواهتان را پیدا کنید</h2></div><Link className="btn outline" href="/shop">دیدن محصولات <ArrowLeft size={16} /></Link></section>
  </main>;
}
