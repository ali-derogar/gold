import { Breadcrumb } from '@/components/ui';
import { InstallPageContent } from '@/components/install';

export const metadata = { title: 'نصب برنامه ZARRIN' };

export default function InstallPage() {
  return (
    <main className="container page-content info-page install-page">
      <Breadcrumb current="نصب برنامه" />
      <header className="page-heading store-page-heading info-masthead">
        <div>
          <span className="eyebrow">ZARRIN / INSTALL</span>
          <h1>ZARRIN همیشه دم دستت</h1>
          <p>فروشگاه را روی صفحهٔ اصلی گوشی یا رایانه‌ات اضافه کن.</p>
        </div>
        <span className="page-heading-stamp" dir="ltr">ZARRIN<br />APP</span>
      </header>
      <InstallPageContent />
    </main>
  );
}
