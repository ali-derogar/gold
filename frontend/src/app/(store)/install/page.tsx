import { Breadcrumb } from '@/components/ui';
import { InstallPageContent } from '@/components/install';

export const metadata = { title: 'نصب برنامه زرین' };

export default function InstallPage() {
  return (
    <main className="container page-content info-page install-page">
      <Breadcrumb current="نصب برنامه" />
      <header className="page-heading store-page-heading info-masthead">
        <div>
          
          <h1>نصب برنامهٔ گالری زرین</h1>
          <p>فروشگاه را روی صفحهٔ اصلی گوشی یا رایانه‌ات اضافه کن.</p>
        </div>
        
      </header>
      <InstallPageContent />
    </main>
  );
}
