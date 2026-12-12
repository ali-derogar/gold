'use client';
import {
  AdminCategories,
  AdminCoupons,
  AdminCustomers,
  AdminMedia,
  AdminOrders,
  AdminProducts,
  Dashboard,
} from '@/components/admin-lists';
import { AdminInteraction } from '@/components/admin-tools';
import { Title } from '@/components/admin-widgets';
import { CredentialsSettings, PasswordLogin } from '@/components/credentials';
import { IntegrationsPanel } from '@/components/integrations';
import { useStore } from '@/components/providers';
import { AdminReviews } from '@/components/reviews';
import { AdminShipmentReports } from '@/components/shipment-reports';
import { AdminSupport } from '@/components/support';
import { StoreLogo } from '@/components/store-logo';
import { Empty, Loading } from '@/components/ui';
import { AdminContactMessages } from '@/components/website-admin';
import {
  BadgePercent,
  CreditCard,
  ExternalLink,
  File,
  ImageIcon,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Mail,
  Menu,
  MessageCircle,
  MessageSquare,
  Music,
  Package,
  Settings,
  ShoppingBag,
  Tag,
  Users,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { AdminOrder } from './order-editor';
import { AdminMusic } from './music';
import { OrderSmsPanel } from './order-sms';
import { ProductEditor } from './product-editor';
import { AdminSettings } from './settings';

const navigationGroups = [
  { label: 'فروش', links: [
    { id: '', name: 'نمای کلی', icon: LayoutDashboard },
    { id: 'orders', name: 'سفارش‌ها', icon: Package },
    { id: 'products', name: 'محصولات', icon: ShoppingBag },
    { id: 'categories', name: 'دسته‌بندی‌ها', icon: Tag },
    { id: 'customers', name: 'مشتریان', icon: Users },
    { id: 'coupons', name: 'کدهای تخفیف', icon: BadgePercent },
    { id: 'shipments', name: 'گزارش‌های ارسال', icon: File },
  ] },
  { label: 'محتوا و ارتباط', links: [
    { id: 'support', name: 'پشتیبانی', icon: LifeBuoy },
    { id: 'reviews', name: 'دیدگاه‌ها', icon: MessageSquare },
    { id: 'contact-messages', name: 'پیام‌های تماس', icon: Mail },
    { id: 'media', name: 'کتابخانه رسانه', icon: ImageIcon },
    { id: 'music', name: 'موزیک فروشگاه', icon: Music },
  ] },
  { label: 'تنظیمات', links: [
    { id: 'settings', name: 'تنظیمات فروشگاه', icon: Settings },
    { id: 'order-sms', name: 'تنظیمات پیامک', icon: MessageCircle },
    { id: 'integrations', name: 'درگاه و پیامک', icon: CreditCard },
    { id: 'account', name: 'اطلاعات ورود', icon: Users },
  ] },
];

export function AdminShell({ section }: { section: string[] }) {
  const { user, authReady, logout, toast } = useStore();
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null),
    sidebar = useRef<HTMLElement>(null);
  const path = usePathname(),
    active = section[0] || '';
  const router = useRouter();
  useEffect(() => {
    setOpen(false);
    if (path === '/admin/about') router.replace('/admin/settings');
  }, [path, router]);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const desktop = window.matchMedia('(min-width: 768px)');
    const closeOnDesktop = (event: MediaQueryListEvent) => {
      if (event.matches) setOpen(false);
    };
    if (desktop.addEventListener) {
      desktop.addEventListener('change', closeOnDesktop);
      return () => desktop.removeEventListener('change', closeOnDesktop);
    }
    desktop.addListener?.(closeOnDesktop);
    return () => desktop.removeListener?.(closeOnDesktop);
  }, []);
  useEffect(() => {
    if (!open) return;
    const panel = sidebar.current;
    if (!panel) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusable = () =>
      [...panel.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)')].filter(
        (element) => {
          const style = window.getComputedStyle(element);
          return (
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            !element.closest('[hidden], [aria-hidden="true"]')
          );
        },
      );
    const initial = panel.querySelector<HTMLElement>('[data-admin-sidebar-initial-focus]');
    (initial || focusable()[0] || panel).focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusable(),
        first = items[0],
        last = items.at(-1),
        outside = !panel.contains(document.activeElement);
      if (!first || !last) {
        event.preventDefault();
        panel.focus();
      } else if (event.shiftKey && (document.activeElement === first || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
      if (menuButton.current?.isConnected) menuButton.current.focus();
    };
  }, [open]);
  if (!authReady) return <Loading />;
  if (user?.role !== 'admin') return <AdminLogin />;
  let content: ReactNode;
  if (active === '') content = <Dashboard />;
  else if (active === 'products' && section[1])
    content = <ProductEditor id={section[1]} key={section[1]} />;
  else if (active === 'products') content = <AdminProducts />;
  else if (active === 'orders')
    content = section[1] ? <AdminOrder key={section[1]} id={section[1]} /> : <AdminOrders />;
  else if (active === 'order-sms') content = <OrderSmsPanel />;
  else if (active === 'categories') content = <AdminCategories />;
  else if (active === 'customers') content = <AdminCustomers />;
  else if (active === 'coupons') content = <AdminCoupons />;
  else if (active === 'media') content = <AdminMedia />;
  else if (active === 'music') content = <AdminMusic />;
  else if (active === 'settings') content = <AdminSettings />;
  else if (active === 'account')
    content = (
      <>
        <Title title="اطلاعات ورود مدیر" />
        <CredentialsSettings />
      </>
    );
  else if (active === 'integrations') content = <IntegrationsPanel />;
  else if (active === 'shipments') content = <AdminShipmentReports />;
  else if (active === 'support') content = <AdminSupport />;
  else if (active === 'reviews') content = <AdminReviews />;
  else if (active === 'contact-messages') content = <AdminContactMessages />;
  else content = <Empty title="صفحه مدیریت پیدا نشد" href="/admin" action="بازگشت به داشبورد" />;
  return (
    <div className="admin-shell">
      <a className="skip-link" href="#admin-main-content">
        رفتن به محتوای اصلی مدیریت
      </a>
      <AdminInteraction />
      {open && <div className="overlay" aria-hidden="true" onClick={() => setOpen(false)} />}
      <aside
        ref={sidebar}
        id="admin-sidebar"
        className={`admin-sidebar ${open ? 'open' : ''}`}
        role={open ? 'dialog' : undefined}
        aria-modal={open || undefined}
        aria-labelledby="admin-sidebar-title"
        tabIndex={open ? -1 : undefined}
      >
        <div className="admin-logo">
          <Link href="/admin" className="wordmark small" onClick={() => setOpen(false)}>
            <StoreLogo alt="" placement="header" /> گالری زرین
          </Link>
          <small id="admin-sidebar-title">مدیریت فروشگاه</small>
          <button
            type="button"
            className="icon-button admin-sidebar-close"
            data-admin-sidebar-initial-focus
            aria-label="بستن منوی مدیریت"
            onClick={() => setOpen(false)}
          >
            <X size={18} />
          </button>
        </div>
        <nav aria-label="بخش‌های مدیریت">
          {navigationGroups.map(group => (
            <div className="gold-admin-nav-group" key={group.label}>
              <div className="gold-admin-nav-heading">{group.label}</div>
              {group.links.map(item => (
                <Link
                  className={active === item.id ? 'active' : ''}
                  aria-current={active === item.id ? 'page' : undefined}
                  key={item.id}
                  href={'/admin' + (item.id ? '/' + item.id : '')}
                  onClick={() => setOpen(false)}
                >
                  <item.icon size={18} strokeWidth={1.5} />
                  {item.name}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <button
          type="button"
          data-discard-draft
          onClick={() => logout().catch((e) => toast(e.message, true))}
        >
          <LogOut size={17} />
          خروج از مدیریت
        </button>
      </aside>
      <div className="admin-main">
        <header className="admin-topbar">
          <div>
            <button
              ref={menuButton}
              type="button"
              className="icon-button admin-mobile-menu"
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-controls="admin-sidebar"
              onClick={() => setOpen((value) => !value)}
              aria-label={open ? 'بستن منوی مدیریت' : 'باز کردن منوی مدیریت'}
            >
              {open ? <X size={20} /> : <Menu size={20} />}
            </button>
            <span>پنل مدیریت گالری زرین</span>
          </div>
          <div>
            <Link className="text-link" href="/" target="_blank" rel="noreferrer">
              مشاهده فروشگاه <ExternalLink size={14} />
            </Link>
            <span className="admin-avatar" aria-hidden="true">{user.name?.trim().slice(0, 1) || 'م'}</span>
          </div>
        </header>
        <main id="admin-main-content" tabIndex={-1} className="admin-content">
          {content}
        </main>
      </div>
    </div>
  );
}

function AdminLogin() {
  return (
    <div className="login-admin">
      <div className="login-card">
        <Link href="/" className="wordmark">
          گالری زرین<span>مدیریت فروشگاه</span>
        </Link>
        <h1>ورود به مدیریت</h1>
        <p>با نام کاربری یا ایمیل و رمز عبور وارد شوید.</p>
        <PasswordLogin admin />
        <p className="admin-login-note">
          ورود با شماره موبایل و رمز برای حساب‌های قبلی هم فعال است.
        </p>
      </div>
    </div>
  );
}
