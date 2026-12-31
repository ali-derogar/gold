'use client';
import { CredentialsSettings } from '@/components/credentials';
import { useStore } from '@/components/providers';
import { Breadcrumb, Empty, ErrorState, Loading, Pagination, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import type { Address, OrderPage } from '@/lib/types';
import { money } from '@/lib/types';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  CreditCard,
  Heart,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  MapPin,
  Package,
  Pencil,
  Plus,
  Trash2,
  Truck,
  UserRound,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';

import { AddressFields, emptyAddress } from './address-fields';
import { OrderCard } from './order-card';
import { Login } from './login';

export function Account() {
  const { user, authReady, logout, refreshUser, toast } = useStore();
  const [tab, setTab] = useState('overview'),
    [filter, setFilter] = useState('all'),
    [name, setName] = useState('');
  const [busy, setBusy] = useState(false),
    [editing, setEditing] = useState<Address | null>(null);
  const [page, setPage] = useState(1),
    [search, setSearch] = useState(''),
    [term, setTerm] = useState('');
  const orders = useLoad<OrderPage>(
    user
      ? `/orders?page=${tab === 'orders' ? page : 1}&limit=10&status=${tab === 'orders' ? filter : 'all'}&q=${encodeURIComponent(tab === 'orders' ? term : '')}`
      : null,
  );
  useEffect(() => {
    setName(user?.name || '');
  }, [user?.name]);
  if (!authReady) return <Loading />;
  if (!user)
    return (
      <main className="container page-content">
        <Login allowRegistration />
      </main>
    );
  const changeTab = (value: string) => {
    setTab(value);
    setEditing(null);
    setPage(1);
    setSearch('');
    setTerm('');
  };
  const changeFilter = (value: string) => {
    setFilter(value);
    setPage(1);
  };
  const saveAddress = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setBusy(true);
    try {
      await api('/me/addresses' + (editing.id ? '/' + editing.id : ''), {
        method: editing.id ? 'PUT' : 'POST',
        body: JSON.stringify(editing),
      });
      await refreshUser();
      setEditing(null);
      toast('آدرس ذخیره شد');
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const count = (...states: string[]) =>
    states.reduce((total, state) => total + (orders.data?.counts[state] || 0), 0);
  return (
    <main className="container page-content account-page">
      <Breadcrumb current="حساب کاربری" />
      <header className="page-heading store-page-heading account-masthead">
        <div>
          <span className="eyebrow">YOUR ZARRIN / ACCOUNT</span>
          <h1>{user.name ? `${user.name}، خوش اومدی` : 'حساب کاربری من'}</h1>
          <p>سفارش‌ها، آدرس‌ها و انتخاب‌هایت، همه یک‌جا.</p>
        </div>
        <span className="page-heading-stamp" dir="ltr">
          ZARRIN
          <br />
          MEMBER
        </span>
      </header>
      <div className="account-layout">
        <aside className="account-menu">
          <div className="account-identity">
            <strong>{user.name || 'همراه zarrin'}</strong>
            <small dir="ltr">{user.phone}</small>
          </div>
          <button
            type="button"
            className={tab === 'overview' ? 'active' : ''}
            aria-pressed={tab === 'overview'}
            onClick={() => changeTab('overview')}
          >
            <LayoutDashboard size={17} />
            پیشخوان
          </button>
          <button
            type="button"
            className={tab === 'orders' ? 'active' : ''}
            aria-pressed={tab === 'orders'}
            onClick={() => changeTab('orders')}
          >
            <Package size={17} />
            سفارش‌ها
          </button>
          <button
            type="button"
            className={tab === 'addresses' ? 'active' : ''}
            aria-pressed={tab === 'addresses'}
            onClick={() => changeTab('addresses')}
          >
            <MapPin size={17} />
            آدرس‌ها
          </button>
          <button
            type="button"
            className={tab === 'profile' ? 'active' : ''}
            aria-pressed={tab === 'profile'}
            onClick={() => changeTab('profile')}
          >
            <UserRound size={17} />
            اطلاعات حساب
          </button>
          <Link href="/wishlist">
            <Heart size={17} />
            علاقه‌مندی‌ها
          </Link>
          <Link href="/support">
            <LifeBuoy size={17} />
            پشتیبانی
          </Link>
          <button onClick={() => logout().catch((e) => toast(e.message, true))}>
            <LogOut size={17} />
            خروج
          </button>
        </aside>
        <div
          className="account-content"
          role="region"
          aria-live="polite"
          aria-label="محتوای حساب کاربری"
        >
          {user.role === 'admin' && (
            <Link href="/admin" className="btn" style={{ marginBottom: 20 }}>
              رفتن به پنل مدیریت
            </Link>
          )}
          {tab === 'overview' && (
            <>
              <div className="account-stats">
                <button
                  onClick={() => {
                    changeFilter('pending');
                    changeTab('orders');
                  }}
                >
                  <span>
                    <CreditCard size={20} />
                    در انتظار پرداخت
                  </span>
                  <strong>
                    {orders.data ? money(count('pending', 'starting', 'verifying')) : '—'}
                  </strong>
                </button>
                <button
                  onClick={() => {
                    changeFilter('active');
                    changeTab('orders');
                  }}
                >
                  <span>
                    <Truck size={20} />
                    در حال آماده‌سازی و ارسال
                  </span>
                  <strong>
                    {orders.data ? money(count('paid', 'processing', 'shipped')) : '—'}
                  </strong>
                </button>
                <button
                  onClick={() => {
                    changeFilter('delivered');
                    changeTab('orders');
                  }}
                >
                  <span>
                    <CheckCircle2 size={20} />
                    تحویل‌شده
                  </span>
                  <strong>{orders.data ? money(count('delivered')) : '—'}</strong>
                </button>
              </div>
              {!user.name && (
                <div className="account-welcome">
                  <div>
                    <h2>حسابت را کامل کن</h2>
                    <p>نام و آدرس را ذخیره کن تا خرید بعدی سریع‌تر باشد.</p>
                  </div>
                  <button className="btn outline small" onClick={() => changeTab('profile')}>
                    تکمیل اطلاعات <ArrowLeft size={15} />
                  </button>
                </div>
              )}
              <div className="section-head">
                <h2>آخرین سفارش‌ها</h2>
                <button
                  className="text-link"
                  onClick={() => {
                    setFilter('all');
                    changeTab('orders');
                  }}
                >
                  همه سفارش‌ها <ArrowLeft size={16} />
                </button>
              </div>
              {orders.loading ? (
                <Loading />
              ) : orders.error ? (
                <ErrorState message={orders.error} retry={orders.refresh} />
              ) : orders.data?.items.length ? (
                orders.data.items.slice(0, 3).map((o) => <OrderCard order={o} key={o.id} />)
              ) : (
                <Empty
                  title="اولین انتخابت منتظرته"
                  text="بعد از ثبت خرید، وضعیت سفارش را همین‌جا می‌بینی."
                />
              )}
            </>
          )}
          {tab === 'orders' && (
            <>
              <div className="account-order-filters" role="group" aria-label="فیلتر سفارش‌ها">
                {[
                  { value: 'all', label: 'همه' },
                  { value: 'pending', label: 'در انتظار پرداخت' },
                  { value: 'active', label: 'در حال ارسال' },
                  { value: 'delivered', label: 'تحویل‌شده' },
                  { value: 'cancelled', label: 'لغوشده' },
                  { value: 'expired', label: 'منقضی‌شده' },
                ].map((f) => (
                  <button
                    type="button"
                    key={f.value}
                    className={filter === f.value ? 'active' : ''}
                    aria-pressed={filter === f.value}
                    onClick={() => changeFilter(f.value)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <form
                className="order-search"
                onSubmit={(e) => {
                  e.preventDefault();
                  setTerm(search.trim());
                  setPage(1);
                }}
              >
                <input
                  aria-label="جستجوی سفارش‌های من"
                  placeholder="شماره سفارش یا کد مرسوله"
                  maxLength={100}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <button className="btn small" type="submit">
                  جستجو
                </button>
                {term && (
                  <button
                    className="btn outline small"
                    type="button"
                    onClick={() => {
                      setTerm('');
                      setSearch('');
                      setPage(1);
                    }}
                  >
                    پاک کردن
                  </button>
                )}
              </form>
              {orders.loading ? (
                <Loading />
              ) : orders.error ? (
                <ErrorState message={orders.error} retry={orders.refresh} />
              ) : orders.data?.items.length ? (
                <>
                  {orders.data.items.map((o) => (
                    <OrderCard order={o} key={o.id} />
                  ))}
                  <Pagination {...orders.data} onChange={setPage} />
                </>
              ) : (
                <Empty title="سفارشی در این بخش نیست" text="فیلترها و شماره سفارش را بررسی کن." />
              )}
            </>
          )}
          {tab === 'profile' && (
            <>
              <form
                className="panel form-stack"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (busy) return;
                  setBusy(true);
                  try {
                    await api('/me', { method: 'PATCH', body: JSON.stringify({ name }) });
                    await refreshUser();
                    toast('اطلاعات ذخیره شد');
                  } catch (e) {
                    toast((e as Error).message, true);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <h2>اطلاعات حساب</h2>
                <label>
                  نام و نام خانوادگی
                  <input
                    disabled={busy}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    minLength={2}
                    maxLength={100}
                    required
                    autoComplete="name"
                  />
                </label>
                <label>
                  {user.phone_verified ? 'شماره موبایل تأییدشده' : 'شماره موبایل'}
                  <input disabled value={user.phone} dir="ltr" />
                </label>
                <button className="btn" disabled={busy}>
                  {busy ? 'در حال ذخیره…' : 'ذخیره تغییرات'}
                </button>
              </form>
              <CredentialsSettings />
            </>
          )}
          {tab === 'addresses' && (
            <>
              <div className="section-head">
                <h2>آدرس‌های من</h2>
                <button
                  type="button"
                  className="btn small"
                  disabled={busy || (user.addresses?.length || 0) >= 10}
                  onClick={() =>
                    setEditing({ ...emptyAddress, name: user.name, phone: user.phone })
                  }
                >
                  <Plus size={15} />
                  افزودن آدرس
                </button>
              </div>
              {user.addresses?.map((a) => (
                <div className="address-card" key={a.id}>
                  <div className="address-title">
                    <strong>
                      {a.name} — {a.city}
                    </strong>
                    {user.default_address_id === a.id && (
                      <span className="address-default">
                        <Check size={12} />
                        پیش‌فرض
                      </span>
                    )}
                  </div>
                  <p>
                    {a.province}، {a.address}
                  </p>
                  <span>
                    کد پستی: {a.postal_code} / {a.phone}
                  </span>
                  <div className="address-actions">
                    <button
                      type="button"
                      className="text-link"
                      disabled={busy}
                      onClick={() => setEditing(a)}
                    >
                      <Pencil size={14} />
                      ویرایش
                    </button>
                    {user.default_address_id !== a.id && (
                      <button
                        type="button"
                        className="text-link"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await api(`/me/addresses/${a.id}/default`, { method: 'PUT' });
                            await refreshUser();
                            toast('آدرس پیش‌فرض انتخاب شد');
                          } catch (e) {
                            toast((e as Error).message, true);
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        انتخاب پیش‌فرض
                      </button>
                    )}
                    <button
                      type="button"
                      className="remove-link"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await api('/me/addresses/' + a.id, { method: 'DELETE' });
                          await refreshUser();
                          toast('آدرس حذف شد');
                        } catch (e) {
                          toast((e as Error).message, true);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      <Trash2 size={13} />
                      حذف
                    </button>
                  </div>
                </div>
              ))}
              {!user.addresses?.length && !editing && (
                <div className="panel">
                  <MapPin size={28} />
                  <h3>آدرس بعدی خریدت را ذخیره کن</h3>
                  <p>تا ۱۰ آدرس می‌توانی در حسابت نگه داری.</p>
                </div>
              )}
              {editing && (
                <form className="panel" onSubmit={saveAddress}>
                  <h2>{editing.id ? 'ویرایش آدرس' : 'آدرس جدید'}</h2>
                  <AddressFields value={editing} disabled={busy} onChange={setEditing} />
                  <div className="form-actions">
                    <button className="btn" disabled={busy}>
                      {busy ? 'در حال ذخیره…' : 'ذخیره آدرس'}
                    </button>
                    <button
                      className="btn outline"
                      type="button"
                      disabled={busy}
                      onClick={() => setEditing(null)}
                    >
                      انصراف
                    </button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
}
