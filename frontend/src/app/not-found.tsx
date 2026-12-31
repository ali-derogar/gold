import Link from 'next/link';
export default function NotFound() { return <main className="empty-state"><span className="eyebrow">404 / zarrin</span><h1>این صفحه پیدا نشد</h1><p>شاید آدرس تغییر کرده باشد؛ از فروشگاه ادامه بده.</p><Link href="/" className="btn">بازگشت به خانه</Link></main>; }
