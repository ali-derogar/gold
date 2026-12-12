import Link from 'next/link';
import { ArrowLeft, Clock3, Instagram, Mail, MapPin, Phone } from 'lucide-react';
import type { ContactPageData } from '@/lib/types';
import { Breadcrumb } from './ui';
import { ContactForm } from './contact-form';
import { ContactMap } from './contact-map';

export function ContactPage({ data }: { data: ContactPageData }) {
  const info = data.contact_info, socials = data.social_links;
  return <main className="container page-content contact-page">
    <Breadcrumb current="تماس با ما" />
    <header className="contact-page-hero"><div><span className="eyebrow">تماس با فروشگاه</span><h1>{info.heading || 'ارتباط با گالری زرین'}</h1><p>{info.intro || 'برای پرسش دربارهٔ سایز، موجودی یا خرید حضوری با ما تماس بگیرید.'}</p></div><div className="contact-page-orbit" aria-hidden="true"><span>v</span><i /></div></header>
    <section className="contact-support-banner"><div><strong>برای راهنمایی خرید و پیگیری سفارش</strong><p>درخواست پشتیبانی را در حساب کاربری ثبت کن تا گفت‌وگو خصوصی بماند.</p></div><Link href="/support" className="btn outline">رفتن به پشتیبانی <ArrowLeft size={16} /></Link></section>
    <div className="contact-page-grid"><div className="contact-info-list">
      {(info.address || info.map_url || (info.map_latitude != null && info.map_longitude != null)) && <article className="contact-info-card contact-info-card-address"><span><MapPin size={20} /></span><div><h2>نشانی فروشگاه</h2>{info.address && <p>{info.address}</p>}{info.map_latitude != null && info.map_longitude != null ? <ContactMap latitude={info.map_latitude} longitude={info.map_longitude} mapUrl={info.map_url} /> : info.map_url && <a href={info.map_url} target="_blank" rel="noreferrer">نمایش روی نقشه <ArrowLeft size={14} /></a>}</div></article>}
      {info.phones.length > 0 && <article className="contact-info-card contact-info-card-phone"><span><Phone size={20} /></span><div><h2>تماس تلفنی</h2>{info.phones.map(phone => <a className="contact-ltr" href={'tel:'+phone.replace(/[^+\d]/g,'')} dir="ltr" key={phone}>{phone}</a>)}</div></article>}
      {info.emails.length > 0 && <article className="contact-info-card contact-info-card-email"><span><Mail size={20} /></span><div><h2>ایمیل</h2>{info.emails.map(email => <a className="contact-ltr" href={'mailto:'+email} dir="ltr" key={email}>{email}</a>)}</div></article>}
      {info.working_hours.length > 0 && <article className="contact-info-card contact-info-card-hours"><span><Clock3 size={20} /></span><div><h2>ساعات پاسخ‌گویی</h2><dl>{info.working_hours.map((slot,index) => <div key={index}><dt>{slot.day}</dt><dd dir="ltr">{slot.hours}</dd></div>)}</dl></div></article>}
      {socials.instagram && <article className="contact-info-card contact-info-card-social"><span><Instagram size={20} /></span><div><h2>ما را دنبال کن</h2><a href={socials.instagram} target="_blank" rel="noreferrer">اینستاگرام گالری زرین</a></div></article>}
      {!info.address && !info.phones.length && !info.emails.length && !info.working_hours.length && !socials.instagram && <article className="contact-info-card contact-info-card-fallback"><span><Phone size={20} /></span><div><h2>پشتیبانی فروشگاه</h2><p>پیامت را بفرست تا اطلاعات تماس و پاسخ‌گویی را برایت ارسال کنیم.</p></div></article>}
    </div><ContactForm /></div>
  </main>;
}
