import { serverApi } from '@/lib/server';
import type { Category, Store } from '@/lib/types';
import { Footer } from '@/components/footer';
import { Header } from '@/components/storefront/header';
import { StoreMusic } from '@/components/storefront/music';
import type { Metadata, Viewport } from 'next';

export const metadata: Metadata = { icons: { icon: '/icon.svg', apple: '/icons/zarrin-180.png' } };
export const viewport: Viewport = { themeColor: '#fbf8f3' };
export const dynamic = 'force-dynamic';

export default async function StoreLayout({ children }: { children: React.ReactNode }) {
  const [store, categories] = await Promise.all([
    serverApi<Store>('/store'),
    serverApi<Category[]>('/categories/tree').catch(() => []),
  ]);
  return <div className="gold-shell">
    <a className="skip-link gold-skip-link" href="#content">رفتن به محتوای اصلی</a>
    <Header store={store} categories={categories} />
    <div id="content" className="gold-content" tabIndex={-1}>{children}</div>
    <Footer store={store} />
    <StoreMusic />
  </div>;
}
