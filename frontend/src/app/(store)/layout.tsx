import { serverApi } from '@/lib/server';
import type { AboutSection, Category, Store } from '@/lib/types';
import { Footer } from '@/components/footer';
import { Header } from '@/components/storefront/header';
import { StoreMusic } from '@/components/storefront/music';
import type { Metadata, Viewport } from 'next';
import './storefront.css';
export const metadata: Metadata = { icons: { icon: '/icon.svg', apple: '/icons/zarrin-180.png' } };
export const viewport: Viewport = { themeColor: '#f7f1e8' };
export const dynamic = 'force-dynamic';
export default async function StoreLayout({ children }: { children: React.ReactNode }) {
  const [store, categories, footerAbout] = await Promise.all([
    serverApi<Store>('/store'),
    serverApi<Category[]>('/categories/tree').catch(() => []),
    serverApi<{ sections: AboutSection[] }>('/about?footer=true').catch(() => ({ sections: [] })),
  ]);

  return (
    <div className="storefront-shell storefront-shell--ambient">
      <div className="storefront-ambient" aria-hidden="true" />
      <a className="skip-link" href="#content">رفتن به محتوای اصلی</a>
      <Header store={store} categories={categories} />
      <StoreMusic />
      <div id="content" className="storefront-content" tabIndex={-1}>{children}</div>
      <Footer store={store} aboutSections={footerAbout.sections} />
    </div>
  );
}
