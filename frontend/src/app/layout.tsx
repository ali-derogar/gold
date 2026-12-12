import type { Metadata, Viewport } from 'next';
import { Providers } from '@/components/providers';
import { InstallProvider } from '@/components/install';
import './globals.css';
import './components.css';
import './gold.css';
import 'leaflet/dist/leaflet.css';
const siteOrigin = process.env.APP_ORIGIN?.split(',')[0]?.trim() || 'http://localhost:3100';
export const metadata: Metadata = { metadataBase: new URL(siteOrigin), title: { default: 'گالری زرین | زیورآلات طلا', template: '%s | گالری زرین' }, description: 'خرید آنلاین زیورآلات طلا از گالری زرین با وزن، عیار و قیمت مشخص هر قطعه.', appleWebApp: { capable: true, title: 'گالری زرین', statusBarStyle: 'default' }, openGraph: { locale: 'fa_IR', type: 'website', siteName: 'گالری زرین' }, robots: { index: true, follow: true } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#fbf8f3' };
export default function RootLayout({ children }: { children: React.ReactNode }) { return <html lang="fa" dir="rtl"><body><InstallProvider><Providers>{children}</Providers></InstallProvider></body></html>; }
