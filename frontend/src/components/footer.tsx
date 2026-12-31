import Link from 'next/link';
import { ArrowUpLeft, Instagram } from 'lucide-react';
import type { AboutSection, Store } from '@/lib/types';
import { AboutContentSection } from './about-content-section';
import { StoreLogo } from './store-logo';

export function Footer({ store, aboutSections = [] }: { store: Store; aboutSections?: AboutSection[] }) {
  const enamadLogoUrl = store.enamad_url?.replace('/?', '/logo.aspx?');
  const enamadCode = new URLSearchParams(enamadLogoUrl?.split('?')[1]).get('Code') ?? undefined;
  const visibleSections = aboutSections.filter(section => section.show_in_footer === true && section.is_active !== false);
  return <footer className="street-footer">
    <div className="street-footer-cta container"><span className="street-kicker">{store.footer_cta_kicker ?? 'گالری زرین · طلا و زیورآلات'}</span><h2>{store.footer_cta_title ?? 'قطعهٔ دلخواهتان را'}<br /><em>{store.footer_cta_emphasis ?? 'پیدا کنید.'}</em></h2><Link href="/shop">{store.footer_cta_button ?? 'دیدن محصولات'} <ArrowUpLeft size={22} /></Link></div>
    <div className="street-footer-line" aria-hidden="true"><span dir="auto">{`${store.footer_marquee ?? 'ZARRIN ✳ ZARRIN'} ✳ `.repeat(3)}</span></div>
    <div className="street-footer-main container">
      <div className="street-footer-about"><StoreLogo src={store.logo} alt={store.name} placement="footer" /><p>{store.about}</p>{store.instagram && <a href={store.instagram} target="_blank" rel="noreferrer"><Instagram size={18} /> اینستاگرام <ArrowUpLeft size={15} /></a>}</div>
      <nav aria-label="راه‌های خرید"><h3>{store.footer_products_heading ?? 'زیورآلات'}</h3><Link href="/shop">همه محصولات</Link><Link href="/shop?sale=true">پیشنهادها</Link><Link href="/wishlist">علاقه‌مندی‌ها</Link><Link href="/guide">راهنمای انتخاب</Link></nav>
      <nav aria-label="راهنمای خرید"><h3>{store.footer_guide_heading ?? 'راهنمای خرید'}</h3><Link href="/guide">راهنمای خرید</Link><Link href="/track">پیگیری سفارش</Link><Link href="/support">پشتیبانی</Link><Link href="/faq">سؤالات پرتکرار</Link><Link href="/policies">قوانین خرید</Link></nav>
      <div className="street-footer-contact"><h3>{store.footer_contact_heading ?? 'ارتباط با ما'}</h3><p>{store.address}</p><a href={'tel:' + store.support_phone} dir="ltr">{store.support_phone}</a><Link href="/contact">راه‌های ارتباطی <ArrowUpLeft size={17} /></Link></div>
    </div>
    {visibleSections.length > 0 && <div className="street-footer-sections container">
      {visibleSections.map(section => <AboutContentSection key={section.id} section={section} inFooter />)}
    </div>}
    <div className="street-footer-trust container" aria-label="نمادهای اعتماد">
      <span>نماد اعتماد الکترونیکی</span>
      {enamadLogoUrl ? (
        <a className="street-footer-enamad" href={store.enamad_url} target="_blank" rel="noopener" referrerPolicy="origin">
          <img src={enamadLogoUrl} alt="استعلام اینماد" width={96} height={96} loading="lazy" referrerPolicy="origin" {...{ code: enamadCode }} />
        </a>
      ) : <div className="street-footer-enamad" aria-label="جایگاه نشان رسمی اینماد" />}
    </div>
    <div className="street-footer-bottom container"><span>© {new Date().getFullYear()} {store.name}</span><span>{store.footer_copyright_label ?? 'فروشگاه طلا و زیورآلات زرین'}</span><Link href="/about">دربارهٔ زرین <ArrowUpLeft size={15} /></Link></div>
  </footer>;
}
