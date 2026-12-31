import type { Metadata, Viewport } from 'next';
import { Providers } from '@/components/providers';
import { InstallProvider } from '@/components/install';
import { siteOrigin } from '@/lib/site-origin';
import './globals.css';
import './zarrin.css';
import './street.css';
import './atelier.css';
import './gallery.css';
import 'leaflet/dist/leaflet.css';
export const metadata: Metadata = { metadataBase: new URL(siteOrigin()), title: { default: 'گالری زرین | طلا و زیورآلات', template: '%s | گالری زرین' }, description: 'خرید تکی طلا و زیورآلات از گالری زرین؛ انتخاب سایز، وزن، قیمت نهایی و موجودی هر گزینه.', appleWebApp: { capable: true, title: 'گالری زرین', statusBarStyle: 'default' }, openGraph: { locale: 'fa_IR', type: 'website', siteName: 'گالری زرین' }, robots: { index: true, follow: true } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#f7f4ed' };
export default function RootLayout({ children }: { children: React.ReactNode }) { return <html lang="fa" dir="rtl" data-scroll-behavior="smooth"><body><InstallProvider><Providers>{children}</Providers></InstallProvider></body></html>; }
