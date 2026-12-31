'use client';
import { useStore } from '@/components/providers';
import { ShipmentReports } from '@/components/shipment-reports';
import { Breadcrumb, Empty, ErrorState, Loading, Pagination, useLoad } from '@/components/ui';
import type { OrderPage } from '@/lib/types';
import { ExternalLink } from 'lucide-react';
import { useState } from 'react';

import { OrderCard } from './order-card';
import { Login } from './login';

export function Track() {
  const { user, authReady } = useStore();
  const [number, setNumber] = useState(''),
    [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const { data, loading, error, refresh } = useLoad<OrderPage>(
    user ? `/orders?page=${page}&limit=10&q=${encodeURIComponent(search)}` : null,
  );
  if (!authReady) return <Loading />;
  return (
    <main className="container page-content tracking-page">
      <Breadcrumb current="پیگیری سفارش" />
      <header className="page-heading store-page-heading tracking-masthead">
        <div>
          <span className="eyebrow">ON ITS WAY / TRACKING</span>
          <h1>سفارشت کجاست؟</h1>
          <p>برای حفظ حریم خصوصی، جزئیات سفارش فقط در حساب خودت نمایش داده می‌شود.</p>
        </div>
        <span className="page-heading-stamp" dir="ltr">
          ZARRIN
          <br />
          POST
        </span>
      </header>
      <section className="tracking-service">
        <div>
          <span className="eyebrow">POST TRACKING</span>
          <h2>رهگیری مرسوله پستی</h2>
          <p>کد مرسوله را از جزئیات سفارش بردار و در سامانه شرکت ملی پست وارد کن.</p>
        </div>
        <a
          className="btn outline"
          href="https://tracking.post.ir/"
          target="_blank"
          rel="noreferrer"
        >
          سامانه رهگیری پست <ExternalLink size={16} />
        </a>
      </section>
      <ShipmentReports />
      <section className="tracking-orders">
        <div className="section-head">
          <div>
            <span className="eyebrow">ORDER HISTORY</span>
            <h2>سفارش‌های تو</h2>
          </div>
        </div>
        {!user ? (
          <Login />
        ) : (
          <>
            <form
              className="order-search"
              onSubmit={(e) => {
                e.preventDefault();
                const query = number.trim();
                if (query === search && page === 1) {
                  refresh();
                  return;
                }
                setSearch(query);
                setPage(1);
              }}
            >
              <input
                dir="ltr"
                placeholder="شماره سفارش یا کد مرسوله"
                aria-label="شماره سفارش"
                maxLength={100}
                value={number}
                onChange={(e) => setNumber(e.target.value)}
              />
              <button className="btn small" type="submit">
                پیگیری سفارش
              </button>
              {search && (
                <button
                  className="btn outline small"
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setNumber('');
                    setPage(1);
                  }}
                >
                  همه سفارش‌ها
                </button>
              )}
            </form>
            {loading ? (
              <Loading />
            ) : error ? (
              <ErrorState message={error} retry={refresh} />
            ) : data?.items.length ? (
              <>
                {data.items.map((o) => (
                  <OrderCard key={o.id} order={o} />
                ))}
                <Pagination {...data} onChange={setPage} />
              </>
            ) : (
              <Empty title="سفارشی پیدا نشد" text="شماره سفارش و حساب کاربری را بررسی کن." />
            )}
          </>
        )}
      </section>
    </main>
  );
}
