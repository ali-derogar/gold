'use client';
import { CheckCircle2, CircleDashed, CreditCard, MessageSquare, ShieldCheck, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { ErrorState, Loading, useLoad } from './ui';

interface Integrations {
  environment: string;
  payment: { provider: string; configured: boolean; sandbox: boolean; live: boolean; callback_url: string };
  sms: { provider: string; configured: boolean; live: boolean; template: string };
  checks: { name: string; ready: boolean; detail: string }[];
  ready_for_live: boolean;
}
export function IntegrationsPanel() {
  const { data, error, loading, refresh } = useLoad<Integrations>('/admin/integrations');
  if (loading) return <Loading />;
  if (error || !data) return <ErrorState message={error} retry={refresh} />;
  const smsStatus = data.sms.provider === 'development'
    ? 'کد آزمایشی محلی'
    : data.sms.live ? 'فراز اس‌ام‌اس پیکربندی شده' : 'نیاز به تکمیل تنظیمات پیامک';
  return <>
    <div className="admin-title"><div><h1>درگاه و پیامک</h1><p>وضعیت اتصال‌ها و اطلاعات لازم برای فعال‌سازی نهایی.</p></div><button className="btn outline small" onClick={refresh}><RefreshCw size={15} />به‌روزرسانی</button></div>
    <div className="integration-grid"><section className="admin-card"><CreditCard size={27} /><h2>درگاه پرداخت</h2><span className={`status ${data.payment.live ? 'paid' : 'pending'}`}>{data.payment.live ? 'اتصال واقعی پیکربندی شده' : data.payment.provider === 'zarinpal' ? 'زرین‌پال آزمایشی' : 'شبیه‌ساز محلی'}</span><p>مرچنت پذیرنده: {data.payment.configured ? 'ثبت شده' : 'در انتظار جایگذاری'}</p><p>درخواست پرداخت، تبدیل تومان به ریال، بازگشت، تأیید و بازیابی پرداخت در سرور اجرا می‌شوند.</p><label>آدرس بازگشت درگاه<code className="integration-code" dir="ltr">{data.payment.callback_url}</code></label></section>
      <section className="admin-card">
        <MessageSquare size={27} />
        <h2>ورود پیامکی</h2>
        <span className={`status ${data.sms.live ? 'paid' : 'pending'}`}>{smsStatus}</span>
        <p>کد پترن: <bdi>{data.sms.template || 'ثبت نشده'}</bdi></p>
        <Link className="text-link" href="/admin/order-sms">تنظیم پترن‌های پیامک</Link>
      </section>
    </div>
    <section className="admin-card"><h2><ShieldCheck size={20} />آمادگی انتشار</h2><div className="integration-checks">{data.checks.map(check => <div key={check.name}>{check.ready ? <CheckCircle2 size={21} /> : <CircleDashed size={21} />}<div><strong>{check.name}</strong><p>{check.detail}</p></div><span className={`status ${check.ready ? 'paid' : 'pending'}`}>{check.ready ? 'پیکربندی شده' : 'نیاز به تنظیم'}</span></div>)}</div><div className="notice">کلید API و مرچنت در فایل محیطی سرور جایگذاری می‌شوند و در مرورگر نمایش داده نمی‌شوند. بعد از تغییر متغیرهای محیطی سرور، سرویس API را راه‌اندازی مجدد کنید. پیکربندی به معنی تأیید عملی سرویس نیست؛ پس از دریافت حساب پذیرنده و پنل پیامک، یک آزمون واقعی لازم است.</div></section>
    <section className="admin-card"><h2>پرداخت اقساطی و سرویس‌های دیگر</h2><p>دیجی‌پی به پذیرندگی مستقل و اطلاعات فنی همان سرویس نیاز دارد. اتصال فعلی زرین‌پال است؛ پس از دریافت قرارداد و مستندات پذیرنده، می‌توان ارائه‌دهنده دیگر را اضافه کرد.</p></section>
  </>;
}
