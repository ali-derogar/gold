import Link from 'next/link';
import { ArrowUpLeft, Instagram } from 'lucide-react';
import type { Store } from '@/lib/types';
import { StoreLogo } from './store-logo';

export function Footer({ store }: { store: Store }) {
  return <footer className="gold-footer">
    <div className="container gold-footer-main">
      <div className="gold-footer-about">
        <Link href="/" className="gold-wordmark"><StoreLogo src={store.logo} alt="" placement="footer" /><span>{store.name}</span></Link>
        {store.about && <p>{store.about}</p>}
        {store.instagram && <a href={store.instagram} target="_blank" rel="noreferrer"><Instagram size={18} /> اینستاگرام <ArrowUpLeft size={14} /></a>}
      </div>
      <nav aria-label="خرید از گالری">
        <h2>{store.footer_products_heading || 'زیورآلات'}</h2>
        <Link href="/shop">همهٔ زیورآلات</Link>
        <Link href="/shop?sale=true">پیشنهادهای گالری</Link>
        <Link href="/wishlist">علاقه‌مندی‌ها</Link>
        <Link href="/about">دربارهٔ گالری</Link>
      </nav>
      <nav aria-label="راهنمای مشتریان">
        <h2>{store.footer_guide_heading || 'راهنمای خرید'}</h2>
        <Link href="/guide">راهنمای سفارش</Link>
        <Link href="/track">پیگیری سفارش</Link>
        <Link href="/faq">سؤالات پرتکرار</Link>
        <Link href="/policies">شرایط خرید</Link>
      </nav>
      <div>
        <h2>{store.footer_contact_heading || 'ارتباط با گالری'}</h2>
        {store.address && <p>{store.address}</p>}
        {store.support_phone && <a href={'tel:' + store.support_phone}><bdi dir="ltr">{store.support_phone}</bdi></a>}
        <Link href="/contact">راه‌های ارتباطی</Link>
        <Link href="/support">پشتیبانی سفارش</Link>
      </div>
    </div>
    <div className="container gold-footer-bottom"><span>© {store.footer_copyright_label || store.name}</span><Link href="/install">نصب برنامه</Link></div>
  </footer>;
}
