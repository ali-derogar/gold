'use client';

import { useEffect, type ComponentType } from 'react';
import { useAdminQuery } from '@/components/admin-tools';
import { OrdersTable, Title } from '@/components/admin-widgets';
import { JalaliDate } from '@/components/jalali-date';
import { SystemDashboard } from '@/components/admin/system-dashboard';
import {
  AdminOrderStatus, AdminStatusBadge, contactStatusLabels, contactStatusTones, orderStatusTones,
  reviewStatusTones, ticketStatusTones, type AdminStatusTone,
} from '@/components/admin/status-badge';
import { ErrorState, Loading, useLoad } from '@/components/ui';
import { addDays, iranToday } from '@/lib/jalali';
import { fallbackToPlaceholder } from '@/lib/image-fallback';
import { date, money, type Order, type Product } from '@/lib/types';
import {
  ArrowDownLeft, ArrowLeft, ArrowUpRight, BadgePercent, Box, Headset,
  Package, Plus, ShoppingBag, Star, TrendingUp, Users,
} from 'lucide-react';
import Link from 'next/link';

type Tab = 'overview' | 'sales' | 'orders' | 'catalog' | 'customers' | 'support' | 'promotions' | 'system';
type CountRow = { _id: string; count: number };
type TopProduct = { _id: string; name: string; image?: string; units: number; revenue: number };
type DailyPoint = { _id: string; revenue?: number; orders?: number; count?: number };
type Campaign = { code: string; percent: number; used: number; usage_limit: number; active: boolean; expires_at?: string | null };
type CustomerSpend = { _id: string; spend: number; orders: number; name?: string };
interface DashboardData {
  revenue?: number; orders?: number; average_order_value?: number; units?: number;
  daily?: DailyPoint[]; top_products?: TopProduct[]; date_from?: string; date_to?: string;
  total?: number; by_status?: CountRow[]; cancellation_rate?: number;
  awaiting_payment?: number; awaiting_fulfillment?: number; recent?: Order[];
  active_products?: number; stock_units?: number; options?: number; low_stock_count?: number;
  low_stock?: Product[]; new_customers?: number; repeat_customers?: number;
  paid_customers?: number; top_customers?: CustomerSpend[]; daily_signups?: DailyPoint[];
  tickets_by_status?: CountRow[]; tickets_by_kind?: CountRow[]; unread_contacts?: number;
  contacts_by_status?: CountRow[]; reviews_by_status?: CountRow[]; pending_reviews?: number;
  coupon_count?: number; active_count?: number; total_redemptions?: number;
  campaigns?: Campaign[]; date_filter_applies?: boolean;
}

const tabs: { id: Tab; label: string; icon: ComponentType<{ size?: number }> }[] = [
  { id: 'overview', label: 'نمای کلی', icon: TrendingUp },
  { id: 'sales', label: 'فروش', icon: ArrowUpRight },
  { id: 'orders', label: 'سفارش و ارسال', icon: Package },
  { id: 'catalog', label: 'محصول و موجودی', icon: ShoppingBag },
  { id: 'customers', label: 'مشتریان', icon: Users },
  { id: 'support', label: 'پشتیبانی', icon: Headset },
  { id: 'promotions', label: 'دیدگاه و تخفیف', icon: BadgePercent },
  { id: 'system', label: 'سلامت سیستم', icon: Box },
];

export function Dashboard() {
  const today = iranToday();
  const firstDay = addDays(today, -13);
  const state = useAdminQuery('/admin', {
    date_from: firstDay,
    date_to: today,
  });
  const { rangeError } = state;
  const tab = tabs.find(({ id }) => id === state.values.view)?.id ?? 'overview';
  const period = new URLSearchParams({
    date_from: state.values.date_from || firstDay,
    date_to: state.values.date_to || today,
  }).toString();
  const overview = useLoad<OverviewStats>(tab === 'overview' && !rangeError ? '/admin/stats?' + period : null);
  const analyticsPath = tab !== 'overview' && tab !== 'system' && !rangeError
    ? `/admin/dashboard/${tab}?${period}`
    : null;
  const analytics = useLoad<DashboardData>(analyticsPath);
  const { loading, error, refresh } = tab === 'overview' ? overview : analytics;
  useEffect(() => {
    if (tab === 'system' || loading || rangeError) return;
    const timer = window.setTimeout(refresh, 60_000);
    return () => window.clearTimeout(timer);
  }, [tab, loading, rangeError, refresh]);

  return (
    <>
      <Title title="مرکز مدیریت گالری" subtitle="نمای یکپارچهٔ فروش، سفارش‌ها، مشتریان و موجودی زیورآلات.">
        <Link className="btn" href="/admin/products/new"><Plus size={16} />محصول جدید</Link>
      </Title>

      <nav className="dashboard-tabs" aria-label="بخش‌های داشبورد">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" className={tab === id ? 'active' : ''} onClick={() => { if (id !== tab) state.update({ view: id === 'overview' ? '' : id }); }} aria-current={tab === id ? 'page' : undefined} data-discard-draft={tab === 'system' && id !== tab ? true : undefined}>
            <Icon size={16} />{label}
          </button>
        ))}
      </nav>

      {tab !== 'system' && <div className="admin-card dashboard-period">
        <JalaliDate label="از تاریخ" value={state.values.date_from} onChange={(date_from) => state.update({ date_from })} />
        <JalaliDate label="تا تاریخ" value={state.values.date_to} onChange={(date_to) => state.update({ date_to })} />
        <div className="admin-date-presets">
          {[7, 14, 30].map((days) => (
            <button type="button" className="btn outline small" key={days} onClick={() => state.update({ date_from: addDays(iranToday(), 1 - days), date_to: iranToday() })}>
              {money(days)} روز اخیر
            </button>
          ))}
        </div>
      </div>}

      {tab === 'system' ? <SystemDashboard /> : rangeError ? <p className="error-inline" role="alert">{rangeError}</p>
        : (tab === 'overview' ? overview.data : analytics.data) ? <>
        {error && <div className="system-stale-banner" role="status">دریافت اطلاعات تازه انجام نشد. آخرین اطلاعات دریافتی نمایش داده می‌شود.<button type="button" className="btn outline small" onClick={refresh} disabled={loading}>تلاش دوباره</button></div>}
        {tab === 'overview' && overview.data && <Overview data={overview.data} period={period} />}
        {tab !== 'overview' && analytics.data && <AnalyticsPanel section={tab} data={analytics.data} period={period} />}
      </> : loading ? <Loading /> : <ErrorState message={error} retry={refresh} />}
    </>
  );
}

interface OverviewStats {
  revenue: number; orders: number; products: number; customers: number; pending: number;
  low_stock_threshold: number;
  low_stock: Product[]; daily: { _id: string; revenue: number; orders: number }[]; recent_orders: Order[];
}

function Overview({ data, period }: { data: OverviewStats; period: string }) {
  return <>
    <div className="gallery-admin-overview">
      <section className="gallery-revenue-panel" aria-labelledby="overview-revenue">
        <header>
          <div><h2 id="overview-revenue">فروش بازه</h2><strong>{money(data.revenue)} <small>تومان</small></strong></div>
          <Link className="icon-button" aria-label="جزئیات فروش" href={'/admin?view=sales&' + period}><ArrowUpRight size={20} /></Link>
        </header>
        <div className="gallery-revenue-chart">
          <h3>روند فروش روزانه</h3>
          <DailyBars rows={data.daily} valueKey="revenue" />
        </div>
      </section>
      <div className="gallery-admin-stats">
        {[
          { name: 'سفارش‌های بازه', value: data.orders, unit: `${money(data.pending)} سفارش در انتظار پردازش`, icon: Package, href: '/admin/orders?' + period },
          { name: 'محصول فعال', value: data.products, unit: 'فهرست محصولات', icon: Box, href: '/admin/products?active=true' },
          { name: 'مشتری ثبت‌شده', value: data.customers, unit: 'فهرست مشتریان', icon: Users, href: '/admin/customers' },
        ].map(({ name, value, unit, icon: Icon, href }) => (
          <Link className="gallery-admin-stat" href={href} key={name}>
            <Icon size={20} /><span><strong>{name}</strong><small>{unit}</small></span><b>{money(value)}</b><ArrowLeft size={16} />
          </Link>
        ))}
        <section className="gallery-stock-panel">
          <div className="section-head"><h2>موجودی پایین</h2>
            <Link className="text-link" href="/admin/products?active=true&stock=low">همه موارد <ArrowLeft size={14} /></Link>
          </div>
          {data.low_stock.length ? data.low_stock.slice(0, 4).map(product => (
            <Link key={product.id} className="table-product" href={'/admin/products/' + product.id}>
              <img src={product.images[0] || '/placeholder.svg'} alt="" onError={fallbackToPlaceholder} />
              <span>{product.name}<small className="muted">موجودی {money(product.variants.reduce((sum, variant) => sum + variant.stock, 0))} قطعه</small></span>
            </Link>
          )) : <p className="admin-note">موجودی پایین گزارش نشده است.</p>}
        </section>
      </div>
    </div>
    <section className="admin-card"><div className="section-head"><h2>آخرین سفارش‌های بازه</h2><Link className="text-link" href={'/admin/orders?' + period}>همه سفارش‌ها <ArrowLeft size={14} /></Link></div>
      <OrdersTable orders={data.recent_orders} href={(path) => path + '?returnTo=' + encodeURIComponent('/admin?' + period)} />
    </section>
  </>;
}

function Metric({ label, value, note, icon: Icon }: { label: string; value: string; note?: string; icon?: ComponentType<{ size?: number }> }) {
  return <article className="dashboard-metric"><div><span>{label}</span>{Icon && <Icon size={18} />}</div><strong>{value}</strong>{note && <small>{note}</small>}</article>;
}

function DailyBars({ rows, valueKey }: { rows: DailyPoint[]; valueKey: 'revenue' | 'count' }) {
  const max = Math.max(0, ...rows.map((row) => row[valueKey] ?? 0));
  if (max === 0) return <div className="chart-empty">{valueKey === 'revenue' ? 'در این بازه پرداختی ثبت نشده است.' : 'در این بازه ثبت‌نامی انجام نشده است.'}</div>;
  return <div className="chart dashboard-bars" role="region" aria-label={valueKey === 'revenue' ? 'نمودار فروش روزانه' : 'نمودار ثبت‌نام روزانه'} tabIndex={0}>{rows.map((row) => <div key={row._id} title={`${date(row._id + 'T12:00:00Z')} · ${money(row[valueKey] ?? 0)}`}>
    <i style={{ height: `${((row[valueKey] ?? 0) / max) * 142}px`, minHeight: 0 }} /><small>{new Date(row._id + 'T12:00:00Z').toLocaleDateString('fa-IR', { day: 'numeric', month: 'numeric', timeZone: 'Asia/Tehran' })}</small>
  </div>)}</div>;
}

const labels: Record<string, string> = {
  pending: 'در انتظار پرداخت', starting: 'آغاز پرداخت', verifying: 'در حال بررسی', paid: 'پرداخت‌شده',
  processing: 'در حال آماده‌سازی', shipped: 'ارسال‌شده', delivered: 'تحویل‌شده', cancelled: 'لغوشده', expired: 'منقضی',
  open: 'باز', answered: 'پاسخ‌داده‌شده', closed: 'بسته', question: 'پرسش خرید', order: 'پیگیری سفارش',
  ...contactStatusLabels, approved: 'منتشرشده', rejected: 'ردشده',
};

function Distribution({ title, rows, orderPeriod, statusLabels = labels, tones }: {
  title: string;
  rows?: CountRow[];
  orderPeriod?: string;
  statusLabels?: Record<string, string>;
  tones?: Record<string, AdminStatusTone>;
}) {
  if (!rows?.length) return <section className="admin-card"><h2>{title}</h2><p className="admin-note">داده‌ای برای این بازه ثبت نشده است.</p></section>;
  const max = Math.max(1, ...rows.map((row) => row.count));
  return <section className="admin-card"><h2>{title}</h2><div className="dashboard-distribution">{rows.map((row) => {
    const label = statusLabels[row._id] || row._id || 'نامشخص';
    const tone = tones?.[row._id];
    return <div className="dashboard-distribution-row" key={row._id} data-status-tone={tone}>
      <div>
        {orderPeriod ? <AdminOrderStatus status={row._id} label={label} />
          : tones ? <AdminStatusBadge label={label} tone={tone} /> : <span>{label}</span>}
        <strong>{money(row.count)}</strong>
      </div>
      <i><b style={{ width: `${Math.max(2, 100 * row.count / max)}%` }} /></i>
      {orderPeriod && tone && <Link href={`/admin/orders?status=${encodeURIComponent(row._id)}&${orderPeriod}`} aria-label={`مشاهدهٔ ${label}`} />}
    </div>;
  })}</div></section>;
}

function AnalyticsPanel({ section, data, period }: { section: Exclude<Tab, 'overview' | 'system'>; data: DashboardData; period: string }) {
  if (section === 'sales') return <>
    <div className="stat-grid dashboard-stat-grid">
      <Metric label="فروش سفارش‌ها" value={`${money(data.revenue || 0)} تومان`} note="مجموع مبالغ نهایی سفارش‌های پرداخت‌شده" icon={TrendingUp} />
      <Metric label="تعداد سفارش پرداخت‌شده" value={money(data.orders || 0)} note="پرداخت‌شده، آماده‌سازی، ارسال و تحویل" icon={Package} />
      <Metric label="میانگین مبلغ سفارش" value={`${money(data.average_order_value || 0)} تومان`} note="فروش تقسیم بر تعداد سفارش پرداخت‌شده" icon={ArrowUpRight} />
      <Metric label="تعداد کالای فروخته‌شده" value={money(data.units || 0)} note="بر اساس ردیف اقلام سفارش‌ها" icon={ShoppingBag} />
    </div>
    <section className="admin-card"><div className="section-head"><h2>روند فروش روزانه</h2><span className="muted">تومان</span></div><DailyBars rows={data.daily || []} valueKey="revenue" /></section>
    <ProductsTable title="محصولات پرفروش در بازه" rows={data.top_products} />
  </>;

  if (section === 'orders') return <>
    <div className="stat-grid dashboard-stat-grid">
      <Metric label="کل سفارش‌ها" value={money(data.total || 0)} note="در بازهٔ انتخابی" icon={Package} />
      <Metric label="منتظر پرداخت" value={money(data.awaiting_payment || 0)} note="در انتظار تکمیل درگاه" icon={ArrowDownLeft} />
      <Metric label="منتظر آماده‌سازی" value={money(data.awaiting_fulfillment || 0)} note="پرداخت‌شده یا در حال پردازش" icon={ShoppingBag} />
      <Metric label="نرخ لغو یا انقضا" value={`${money(data.cancellation_rate || 0)}٪`} note="از کل سفارش‌های بازه" icon={ArrowLeft} />
    </div>
    <div className="admin-grid"><Distribution title="تفکیک وضعیت سفارش‌ها" rows={data.by_status} orderPeriod={period} tones={orderStatusTones} />
      <section className="admin-card"><h2>آخرین سفارش‌ها</h2><OrdersTable orders={data.recent || []} href={(path) => path + '?returnTo=' + encodeURIComponent('/admin?view=orders&' + period)} /></section>
    </div>
  </>;

  if (section === 'catalog') return <>
    <div className="stat-grid dashboard-stat-grid">
      <Metric label="محصول فعال" value={money(data.active_products || 0)} note="قابل نمایش در فروشگاه" icon={ShoppingBag} />
      <Metric label="ترکیب سایز و وزن" value={money(data.options || 0)} note="در کاتالوگ فعال" icon={Box} />
      <Metric label="قطعهٔ موجود" value={money(data.stock_units || 0)} note="موجودی تجمیعی گزینه‌ها" icon={Package} />
      <Metric label="محصول کم‌موجود" value={money(data.low_stock_count || 0)} note="در آستانهٔ تنظیم‌شدهٔ موجودی" icon={ArrowDownLeft} />
    </div>
    <div className="admin-grid"><section className="admin-card"><div className="section-head"><h2>هشدار موجودی</h2><Link className="text-link" href="/admin/products?active=true&stock=low">مدیریت محصولات <ArrowLeft size={14} /></Link></div>
      {data.low_stock?.length ? data.low_stock.slice(0, 10).map((product) => <Link key={product.id} className="table-product" href={`/admin/products/${product.id}`}><img src={product.images[0] || '/placeholder.svg'} alt="" onError={fallbackToPlaceholder} /><span>{product.name}<small>موجودی {money(product.variants.reduce((sum, variant) => sum + variant.stock, 0))} قطعه</small></span></Link>) : <p className="admin-note">هشدار کمبود موجودی ندارید.</p>}
    </section><ProductsTable title="محصولات پرفروش بازه" rows={data.top_products} /></div>
  </>;

  if (section === 'customers') return <>
    <div className="stat-grid dashboard-stat-grid">
      <Metric label="مشتریان تازه" value={money(data.new_customers || 0)} note="حساب‌های ساخته‌شده در بازه" icon={Users} />
      <Metric label="خریداران یکتا" value={money(data.paid_customers || 0)} note="حداقل یک سفارش پرداخت‌شده در بازه" icon={ShoppingBag} />
      <Metric label="خریداران تکراری" value={money(data.repeat_customers || 0)} note="بیش از یک خرید در همین بازه" icon={ArrowUpRight} />
      <Metric label="نرخ بازگشت" value={`${money(data.paid_customers ? (100 * (data.repeat_customers || 0) / data.paid_customers) : 0)}٪`} note="از خریداران این بازه" icon={TrendingUp} />
    </div>
    <div className="admin-grid"><section className="admin-card"><div className="section-head"><h2>ثبت‌نام روزانه</h2><span className="muted">حساب جدید</span></div><DailyBars rows={data.daily_signups || []} valueKey="count" /></section>
      <section className="admin-card"><div className="section-head"><h2>مشتریان با بیشترین خرید</h2><Link className="text-link" href="/admin/customers">فهرست مشتریان <ArrowLeft size={14} /></Link></div>
        {data.top_customers?.length ? data.top_customers.map((customer) => <div className="dashboard-list-row" key={customer._id}><span>{customer.name || `شناسه ${customer._id.slice(0, 8)}`}<small>{money(customer.orders)} سفارش</small></span><strong>{money(customer.spend)} تومان</strong></div>) : <p className="admin-note">خرید پرداخت‌شده‌ای در این بازه ثبت نشده است.</p>}
      </section></div>
  </>;

  if (section === 'support') return <>
    <div className="stat-grid dashboard-stat-grid">
      <Metric label="درخواست باز و پاسخ‌داده‌نشده" value={money((data.tickets_by_status || []).filter((row) => row._id === 'open').reduce((sum, row) => sum + row.count, 0))} note="درخواست‌های پشتیبانی" icon={Headset} />
      <Metric label="پیام تماس در انتظار پیگیری" value={money(data.unread_contacts || 0)} note="درخواست‌های فرم تماس" icon={ArrowDownLeft} />
      <Metric label="دیدگاه منتظر بررسی" value={money(data.pending_reviews || 0)} note="نیازمند تأیید مدیر" icon={Star} />
      <Metric label="کل درخواست‌های بازه" value={money((data.tickets_by_status || []).reduce((sum, row) => sum + row.count, 0))} note="راهنمایی خرید و پیگیری سفارش" icon={Package} />
    </div>
    <div className="admin-grid"><Distribution title="وضعیت درخواست‌ها" rows={data.tickets_by_status} tones={ticketStatusTones} /><Distribution title="نوع درخواست‌ها" rows={data.tickets_by_kind} /></div>
    <div className="admin-grid"><Distribution title="وضعیت پیام‌های تماس" rows={data.contacts_by_status} tones={contactStatusTones} /><Distribution title="وضعیت دیدگاه‌ها" rows={data.reviews_by_status} tones={reviewStatusTones} statusLabels={{ ...labels, pending: 'در انتظار بررسی' }} /></div>
    <section className="admin-card dashboard-shortcuts"><Link className="btn outline" href="/admin/support">مدیریت پشتیبانی</Link><Link className="btn outline" href="/admin/contact-messages">پیام‌های تماس</Link><Link className="btn outline" href="/admin/reviews">مدیریت دیدگاه‌ها</Link></section>
  </>;

  return <>
    <div className="stat-grid dashboard-stat-grid">
      <Metric label="کد تخفیف ثبت‌شده" value={money(data.coupon_count || 0)} note="در کل فروشگاه" icon={BadgePercent} />
      <Metric label="کد فعال و قابل استفاده" value={money(data.active_count || 0)} note="در وضعیت فعلی" icon={ArrowUpRight} />
      <Metric label="استفاده از کدها" value={money(data.total_redemptions || 0)} note="تجمعی از زمان ثبت کدها" icon={TrendingUp} />
      <Metric label="دیدگاه منتظر بررسی" value={money(data.pending_reviews || 0)} note="مدیریت در بخش دیدگاه‌ها" icon={Star} />
    </div>
    <section className="admin-card"><div className="section-head"><h2>عملکرد کدهای تخفیف</h2><Link className="text-link" href="/admin/coupons">مدیریت کدها <ArrowLeft size={14} /></Link></div>
      {data.date_filter_applies === false && <p className="dashboard-caption">مصرف کدها به‌صورت تجمعی ثبت می‌شود و به بازهٔ انتخابی محدود نیست.</p>}
      <div className="dashboard-campaign-grid">{(data.campaigns || []).map((campaign) => <article key={campaign.code}><strong>{campaign.code}</strong><span>{money(campaign.percent)}٪ تخفیف</span><small>{money(campaign.used)} از {money(campaign.usage_limit)} استفاده</small><i><b style={{ width: `${Math.min(100, 100 * campaign.used / Math.max(1, campaign.usage_limit))}%` }} /></i></article>)}</div>
      {!data.campaigns?.length && <p className="admin-note">کدی ثبت نشده است.</p>}
    </section>
    <section className="admin-card dashboard-shortcuts"><Link className="btn outline" href="/admin/coupons">کدهای تخفیف</Link><Link className="btn outline" href="/admin/reviews">دیدگاه‌های مشتریان</Link></section>
  </>;
}

function ProductsTable({ title, rows }: { title: string; rows?: TopProduct[] }) {
  return <section className="admin-card"><h2>{title}</h2>{rows?.length ? <div className="dashboard-product-list">{rows.map((product) => <div className="dashboard-product-row" key={product._id}>
    <img src={product.image || '/placeholder.svg'} alt="" onError={fallbackToPlaceholder} /><span>{product.name}<small>{money(product.units)} عدد فروخته‌شده</small></span><strong>{money(product.revenue)} تومان</strong>
  </div>)}</div> : <p className="admin-note">فروش محصولی در این بازه ثبت نشده است.</p>}</section>;
}
