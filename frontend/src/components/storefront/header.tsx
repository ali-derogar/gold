'use client';

import { ArrowDownLeft, Heart, House, LayoutGrid, Menu, Search, ShoppingBag, UserRound, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useStore } from '@/components/providers';
import { StoreLogo } from '@/components/store-logo';
import { money, type Category, type Store } from '@/lib/types';

const mobileLinks = [
  { href: '/', label: 'خانه', Icon: House },
  { href: '/shop', label: 'زیورآلات', Icon: LayoutGrid },
  { href: '/wishlist', label: 'علاقه‌مندی‌ها', Icon: Heart },
  { href: '/cart', label: 'سبد خرید', Icon: ShoppingBag },
  { href: '/account', label: 'حساب', Icon: UserRound },
];

export function Header({ store, categories }: { store: Store; categories: Category[] }) {
  const { cart } = useStore();
  const router = useRouter();
  const pathname = usePathname();
  const [panel, setPanel] = useState<'menu' | 'search' | null>(null);
  const [query, setQuery] = useState('');
  const menuButton = useRef<HTMLButtonElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const count = cart.reduce((total, line) => total + line.quantity, 0);

  const checkoutRoute = pathname.startsWith('/product/') || pathname === '/checkout' || pathname.startsWith('/payment/');
  const current = (href: string) => (href === '/' ? pathname === href : pathname.startsWith(href));

  useEffect(() => { setPanel(null); }, [pathname]);
  useEffect(() => {
    if (!panel) return;
    if (panel === 'search') searchInput.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setPanel(null);
      (panel === 'search' ? searchButton : menuButton).current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel]);

  function search(event: FormEvent) {
    event.preventDefault();
    setPanel(null);
    router.push(query.trim() ? '/shop?q=' + encodeURIComponent(query.trim()) : '/shop');
  }

  return <>
    <header className="gold-header">
      {store.announcement && <p className="gold-announcement">{store.announcement}</p>}
      <div className="container gold-header-row">
        <div className="gold-header-brand">
          <button ref={menuButton} type="button" className="gold-icon gold-menu-button" aria-label={panel === 'menu' ? 'بستن منو' : 'باز کردن منو'} aria-expanded={panel === 'menu'} aria-controls={panel === 'menu' ? 'gallery-menu' : undefined} onClick={() => setPanel(panel === 'menu' ? null : 'menu')}>
            {panel === 'menu' ? <X size={21} /> : <Menu size={21} />}
          </button>
          <nav className="gold-desktop-nav" aria-label="منوی اصلی">
            <Link href="/shop" aria-current={current('/shop') ? 'page' : undefined}>زیورآلات</Link>
            <Link href="/guide" aria-current={current('/guide') ? 'page' : undefined}>راهنمای خرید</Link>
            <Link href="/about" aria-current={current('/about') ? 'page' : undefined}>دربارهٔ گالری</Link>
          </nav>
        </div>
        <Link href="/" className="gold-wordmark" onClick={() => setPanel(null)}>
          <StoreLogo src={store.logo} alt="" placement="header" />
          <span>{store.name}</span>
        </Link>
        <div className="gold-header-tools">
          <button ref={searchButton} type="button" className="gold-icon" aria-label={panel === 'search' ? 'بستن جستجو' : 'جستجو'} aria-expanded={panel === 'search'} aria-controls={panel === 'search' ? 'gallery-search' : undefined} onClick={() => setPanel(panel === 'search' ? null : 'search')}>
            {panel === 'search' ? <X size={20} /> : <Search size={20} />}
          </button>
          <Link href="/wishlist" className="gold-icon gold-wide-icon" aria-label="علاقه‌مندی‌ها"><Heart size={20} /></Link>
          <Link href="/account" className="gold-icon gold-wide-icon" aria-label="حساب کاربری"><UserRound size={20} /></Link>
          <Link href="/cart" className="gold-icon gold-bag" aria-label={count ? `سبد خرید، ${money(count)} قطعه` : 'سبد خرید'}>
            <ShoppingBag size={20} />{count > 0 && <span aria-hidden="true">{money(count)}</span>}
          </Link>
        </div>
      </div>
      {panel === 'search' && <form id="gallery-search" className="container gold-header-search" onSubmit={search}>
        <input ref={searchInput} aria-label="نام یا کد کالا" value={query} onChange={event => setQuery(event.target.value)} placeholder="نام یا کد کالا را جست‌وجو کنید" maxLength={100} />
        <button className="btn" type="submit"><Search size={18} /> جست‌وجو</button>
      </form>}
      {panel === 'menu' && <nav id="gallery-menu" className="container gold-mobile-nav" aria-label="منوی موبایل">
        <Link href="/shop" onClick={() => setPanel(null)}>همهٔ زیورآلات <ArrowDownLeft size={16} /></Link>
        {categories.map(category => <Link key={category.id} href={`/shop?category=${encodeURIComponent(category.id)}`} onClick={() => setPanel(null)}>{category.name}</Link>)}
        <Link href="/guide" onClick={() => setPanel(null)}>راهنمای خرید</Link>
        <Link href="/track" onClick={() => setPanel(null)}>پیگیری سفارش</Link>
        <Link href="/about" onClick={() => setPanel(null)}>دربارهٔ گالری</Link>
        <Link href="/contact" onClick={() => setPanel(null)}>تماس با گالری</Link>
      </nav>}
    </header>
    {!checkoutRoute && <nav className="gold-mobile-tabs" aria-label="دسترسی سریع">
      {mobileLinks.map(({ href, label, Icon }) => <Link key={href} href={href} aria-current={current(href) ? 'page' : undefined} onClick={() => setPanel(null)}>
        <span className="gold-mobile-tab-icon"><Icon size={19} />{href === '/cart' && count > 0 && <small>{money(count)}</small>}</span>
        {label}
      </Link>)}
    </nav>}
  </>;
}
