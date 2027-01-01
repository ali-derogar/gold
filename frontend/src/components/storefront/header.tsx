'use client';
import { useStore } from '@/components/providers';
import { StoreLogo } from '@/components/store-logo';
import { DEFAULT_STORE_LOGO, getStoreLogoPath } from '@/lib/store-logo';
import type { Category, Store } from '@/lib/types';
import { money } from '@/lib/types';
import {
  ArrowUpLeft,
  ChevronDown,
  ChevronLeft,
  Headset,
  Heart,
  House,
  LayoutGrid,
  Menu,
  Search,
  ShoppingBag,
  Truck,
  UserRound,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

function CategoryMenuLinks({
  categories,
  close,
  depth = 0,
}: {
  categories: Category[];
  close: () => void;
  depth?: number;
}) {
  return (
    <div className={depth ? 'drawer-category-children' : 'drawer-categories'}>
      {categories.map((category) => (
        <div className="drawer-category-node" key={category.id}>
          <Link
            style={{ paddingInlineStart: `${depth * 14}px` }}
            href={`/shop?category=${encodeURIComponent(category.id)}`}
            onClick={close}
          >
            {category.image && <img src={category.image} alt="" loading="lazy" decoding="async" />}
            <span>{category.name}</span>
            <ChevronLeft size={15} />
          </Link>
          {category.children?.length ? (
            <CategoryMenuLinks categories={category.children} close={close} depth={depth + 1} />
          ) : null}
        </div>
      ))}
    </div>
  );
}

export function Header({ store, categories }: { store: Store; categories: Category[] }) {
  const { cart, user } = useStore();
  const [menu, setMenu] = useState(false),
    [search, setSearch] = useState(false),
    [query, setQuery] = useState(''),
    [headerHidden, setHeaderHidden] = useState(false);
  const hiddenOnScroll = useRef(false);
  const updateHeaderVisibility = useCallback((hidden: boolean) => {
    if (hiddenOnScroll.current === hidden) return;
    hiddenOnScroll.current = hidden;
    setHeaderHidden(hidden);
  }, []);
  const menuTrigger = useRef<HTMLButtonElement>(null),
    menuDialog = useRef<HTMLElement>(null),
    headerRef = useRef<HTMLElement>(null);
  const searchTrigger = useRef<HTMLButtonElement>(null),
    searchDialog = useRef<HTMLDivElement>(null),
    searchOpener = useRef<HTMLElement | null>(null);
  const collections = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const home = pathname === '/';
  const product = pathname.startsWith('/product/');
  const shop = pathname === '/shop';
  const saleActive = pathname.startsWith('/shop') && searchParams.get('sale') === 'true';
  const categoryId = searchParams.get('category') || '';
  const featured = shop && searchParams.get('featured') === 'true';
  const newest = shop && searchParams.get('sort') === 'newest' && !featured && !saleActive && !categoryId;
  const searchTerm = searchParams.get('q') || '';
  const router = useRouter();
  const logo = store.logo;
  const announcement = store.shipping_fee === 0 ? 'ارسال رایگان سفارش‌ها' : store.free_shipping_threshold > 0
    ? `ارسال رایگان برای سفارش‌های ${money(store.free_shipping_threshold)} تومان و بیشتر`
    : store.announcement || 'ارسال به سراسر ایران';
  const shopSearch = (value: string) => {
    const term = value.trim();
    router.push(term ? '/shop?q=' + encodeURIComponent(term) : '/shop');
  };
  const openSearch = (button: HTMLButtonElement) => {
    searchOpener.current = button;
    setQuery(searchParams.get('q') || '');
    setSearch(true);
  };
  useEffect(() => {
    setMenu(false);
    setSearch(false);
  }, [pathname]);
  useEffect(() => {
    const shell = headerRef.current?.closest<HTMLElement>('.storefront-shell');
    if (!shell) return;
    const header = headerRef.current;
    if (!header) return;
    const updatePanelTop = () => shell.style.setProperty('--street-sticky-panel-top', `${headerHidden ? 16 : header.offsetHeight + 16}px`);
    updatePanelTop();
    const resize = new ResizeObserver(updatePanelTop);
    resize.observe(header);
    return () => {
      resize.disconnect();
      shell.style.removeProperty('--street-sticky-panel-top');
    };
  }, [headerHidden]);
  useEffect(() => {
    if (menu || search) {
      updateHeaderVisibility(false);
      return;
    }
    const desktop = window.matchMedia?.('(min-width: 1001px)');
    let previousY = window.scrollY;
    let desktopScrollDirection: 'up' | 'down' | null = null;
    let desktopDirectionDistance = 0;
    let frame: number | undefined;
    const headerHasKeyboardFocus = () => {
      const focused = document.activeElement;
      return focused && headerRef.current?.contains(focused) && focused.matches(':focus-visible');
    };
    const updateHeader = () => {
      frame = undefined;
      const currentY = window.scrollY;
      const delta = currentY - previousY;
      previousY = currentY;

      if (currentY < 70) {
        desktopScrollDirection = null;
        desktopDirectionDistance = 0;
        updateHeaderVisibility(false);
      } else if (desktop?.matches === false) {
        desktopScrollDirection = null;
        desktopDirectionDistance = 0;
        if (delta < -4) updateHeaderVisibility(false);
        else if (delta > 4 && !headerHasKeyboardFocus()) updateHeaderVisibility(true);
      } else if (headerHasKeyboardFocus()) {
        desktopScrollDirection = null;
        desktopDirectionDistance = 0;
        updateHeaderVisibility(false);
      } else if (delta !== 0) {
        const direction = delta > 0 ? 'down' : 'up';
        if (direction === desktopScrollDirection) desktopDirectionDistance += Math.abs(delta);
        else {
          desktopScrollDirection = direction;
          desktopDirectionDistance = Math.abs(delta);
        }

        if (desktopDirectionDistance >= 8) {
          updateHeaderVisibility(direction === 'down');
          desktopScrollDirection = null;
          desktopDirectionDistance = 0;
        }
      }
    };
    const onScroll = () => { frame ??= window.requestAnimationFrame(updateHeader); };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    };
  }, [menu, search, updateHeaderVisibility]);
  useEffect(() => {
    if (!menu && !search) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenu(false);
        setSearch(false);
      }
    };
    document.addEventListener('keydown', close);
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = old;
      document.removeEventListener('keydown', close);
    };
  }, [menu, search]);
  useEffect(() => {
    if (!menu) return;
    const dialog = menuDialog.current;
    const trigger = menuTrigger.current;
    const focusable = () =>
      [...(dialog?.querySelectorAll<HTMLElement>('*') || [])].filter((element) =>
        element.matches(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      );
    dialog?.querySelector<HTMLButtonElement>('.street-menu-head button')?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !dialog) return;
      const elements = focusable();
      const first = elements[0],
        last = elements.at(-1);
      if (
        event.shiftKey &&
        (document.activeElement === first || !dialog.contains(document.activeElement))
      ) {
        event.preventDefault();
        last?.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last || !dialog.contains(document.activeElement))
      ) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', trap);
    return () => {
      document.removeEventListener('keydown', trap);
      if (trigger?.isConnected) trigger.focus();
    };
  }, [menu]);
  useEffect(() => {
    if (!search) return;
    const dialog = searchDialog.current;
    const trigger = searchOpener.current;
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const elements = [...(dialog?.querySelectorAll<HTMLElement>('*') || [])].filter((el) =>
        el.matches('button:not(:disabled), input:not(:disabled), a[href]'),
      );
      const first = elements[0],
        last = elements.at(-1);
      if (
        event.shiftKey &&
        (document.activeElement === first || !dialog?.contains(document.activeElement))
      ) {
        event.preventDefault();
        last?.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last || !dialog?.contains(document.activeElement))
      ) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', trap);
    return () => {
      document.removeEventListener('keydown', trap);
      if (trigger?.isConnected) trigger.focus();
      else if (searchTrigger.current?.isConnected) searchTrigger.current.focus();
    };
  }, [search]);
  const count = cart.reduce((n, line) => n + line.quantity, 0);
  return (
    <>
      <div className="street-announcement">
        <Truck size={24} strokeWidth={1.4} aria-hidden="true" />
        <span>{announcement}</span>
      </div>
      <header
        ref={headerRef}
        className={`street-header${home ? ' is-home' : ''}${headerHidden ? ' is-hidden' : ''}`}
        onFocusCapture={() => updateHeaderVisibility(false)}
      >
        <div className="street-header-main container">
          <Link className="street-brand" href="/" aria-label={'صفحه اصلی ' + store.name}>
            {getStoreLogoPath(logo) === DEFAULT_STORE_LOGO ? (
              <span className="store-wordmark" aria-hidden="true">
                <span className="zarrin-petal" />
                <strong>زرین</strong>
                <span className="wordmark-caption">{store.name}</span>
              </span>
            ) : <StoreLogo src={logo} alt="" placement="header" />}
          </Link>
          <nav className="street-desktop-nav" aria-label="منوی اصلی">
            <Link aria-current={home ? 'page' : undefined} href="/">صفحه اصلی</Link>
            <details className="street-collections" ref={collections}
              onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
              onKeyDown={event => {
                if (event.key !== 'Escape' || !event.currentTarget.open) return;
                event.currentTarget.open = false;
                event.currentTarget.querySelector('summary')?.focus();
              }}>
              <summary data-active={product || (shop && !newest && !featured)}>
                زیورآلات <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <div className="street-collections-list" onClick={event => {
                if (event.target instanceof Element && event.target.closest('a') && collections.current) collections.current.open = false;
              }}>
                <Link href="/shop">همهٔ زیورآلات</Link>
                <CategoryMenuLinks categories={categories} close={() => { if (collections.current) collections.current.open = false; }} />
                <Link href="/shop?sale=true">تخفیف‌ها</Link>
                <Link href="/wishlist">علاقه‌مندی‌ها</Link>
              </div>
            </details>
            <Link aria-current={newest ? 'page' : undefined} href="/shop?sort=newest">جدیدترین‌ها</Link>
            <Link aria-current={featured ? 'page' : undefined} href="/shop?featured=true">منتخب‌ها</Link>
            <Link aria-current={pathname === '/guide' ? 'page' : undefined} href="/guide">راهنمای خرید</Link>
          </nav>
          <form className="street-inline-search" action="/shop" role="search" aria-label="جستجو در گالری" onSubmit={event => {
            event.preventDefault();
            shopSearch(String(new FormData(event.currentTarget).get('q') || ''));
          }}>
            <input key={searchTerm} type="search" name="q" defaultValue={searchTerm} maxLength={100}
              aria-label="جستجو در گالری" placeholder="جستجو در گالری زرین…" />
            <button type="submit" aria-label="اجرای جستجو"><Search size={22} strokeWidth={1.5} /></button>
          </form>
          <div className="street-header-start">
            <button ref={menuTrigger} className="street-round-action"
              aria-haspopup="dialog" aria-expanded={menu} aria-controls="street-menu-dialog"
              onClick={() => setMenu(true)} aria-label="باز کردن فهرست">
              <Menu size={21} />
            </button>
            <button ref={searchTrigger} className="street-search-trigger"
              aria-haspopup="dialog" aria-expanded={search} aria-controls="street-search-dialog"
              onClick={event => openSearch(event.currentTarget)} aria-label="جستجو">
              <Search size={20} />
            </button>
          </div>
          <div className="street-header-actions">
            <Link className="street-account-link" href={user?.role === 'admin' ? '/admin' : '/account'} aria-label="حساب کاربری"><UserRound size={29} strokeWidth={1.55} /></Link>
            <Link className="street-cart-link" href="/cart" aria-label={`سبد خرید، ${money(count)} قطعه`}>
              <ShoppingBag size={31} strokeWidth={1.55} />
              <span aria-hidden="true">{money(count)}</span>
            </Link>
          </div>
        </div>
      </header>
      {!home && !product && <nav className="street-mobile-nav" aria-label="ناوبری موبایل">
        <Link
          className={pathname === '/' ? 'active' : ''}
          aria-current={pathname === '/' ? 'page' : undefined}
          href="/"
        >
          <House size={21} />
          خانه
        </Link>
        <Link
          className={pathname.startsWith('/shop') ? 'active' : ''}
          aria-current={pathname.startsWith('/shop') ? 'page' : undefined}
          href="/shop"
        >
          <LayoutGrid size={21} />
          فروشگاه
        </Link>
        <Link className={`gallery-mobile-cart${pathname === '/cart' ? ' active' : ''}`} href="/cart"
          aria-current={pathname === '/cart' ? 'page' : undefined}
          aria-label={`سبد خرید، ${money(count)} قطعه`}>
          <span><ShoppingBag size={21} />{count > 0 && <b aria-hidden="true">{money(count)}</b>}</span>
          سبد خرید
        </Link>
        <Link
          className={pathname === '/wishlist' ? 'active' : ''}
          aria-current={pathname === '/wishlist' ? 'page' : undefined}
          href="/wishlist"
        >
          <Heart size={21} />
          علاقه‌مندی
        </Link>
        <Link
          className={
            pathname.startsWith('/account') ||
            (user?.role === 'admin' && pathname.startsWith('/admin'))
              ? 'active'
              : ''
          }
          aria-current={
            pathname.startsWith('/account') ||
            (user?.role === 'admin' && pathname.startsWith('/admin'))
              ? 'page'
              : undefined
          }
          href={user?.role === 'admin' ? '/admin' : '/account'}
        >
          <UserRound size={21} />
          {user?.role === 'admin' ? 'مدیریت' : 'حساب'}
        </Link>
      </nav>}
      {!home && !product && pathname !== '/support' && (
        <Link className="street-support-link" href="/support">
          <Headset size={21} aria-hidden="true" />
          پشتیبانی
        </Link>
      )}
      {menu && (
        <div className="overlay street-overlay" onClick={() => setMenu(false)}>
          <aside
            ref={menuDialog}
            id="street-menu-dialog"
            className="street-menu"
            role="dialog"
            aria-modal="true"
            aria-labelledby="street-menu-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="street-menu-head">
              <StoreLogo src={logo} alt={store.name} placement="menu" />
              <button
                className="street-round-action"
                onClick={() => setMenu(false)}
                aria-label="بستن فهرست"
              >
                <X />
              </button>
            </div>
            <span className="street-kicker">راهنمای فروشگاه</span>
            <h2 id="street-menu-title">از کجا شروع کنیم؟</h2>
            <div className="street-menu-links">
              <Link href="/shop" onClick={() => setMenu(false)}>
                همه محصولات <ArrowUpLeft />
              </Link>
              <Link href="/shop?sale=true" onClick={() => setMenu(false)}>
                تخفیف‌ها <ArrowUpLeft />
              </Link>
            </div>
            <div className="street-menu-categories">
              <CategoryMenuLinks categories={categories} close={() => setMenu(false)} />
            </div>
            <div className="street-menu-utility">
              <Link href="/shop?sort=newest" onClick={() => setMenu(false)}>جدیدترین‌ها</Link>
              <Link href="/shop?featured=true" onClick={() => setMenu(false)}>منتخب‌ها</Link>
              <Link href="/wishlist" onClick={() => setMenu(false)}>علاقه‌مندی‌ها</Link>
              <Link href="/install" onClick={() => setMenu(false)}>
                نصب برنامه
              </Link>
              <Link href="/track" onClick={() => setMenu(false)}>
                پیگیری سفارش
              </Link>
              <Link href="/support" onClick={() => setMenu(false)}>
                پشتیبانی
              </Link>
              <Link href="/guide" onClick={() => setMenu(false)}>
                راهنمای خرید تکی
              </Link>
              <Link href="/about" onClick={() => setMenu(false)}>
                درباره ما
              </Link>
              <Link href="/contact" onClick={() => setMenu(false)}>
                تماس با ما
              </Link>
            </div>
          </aside>
        </div>
      )}
      {search && (
        <div
          className="overlay street-overlay street-search-overlay"
          onClick={() => setSearch(false)}
        >
          <div
            ref={searchDialog}
            id="street-search-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="جستجوی محصولات"
            className="street-search-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="street-search-top">
              <span className="street-search-emblem">
                <Search size={24} />
              </span>
              <span className="street-kicker">فروشگاه زرین</span>
              <button
                className="street-round-action"
                onClick={() => setSearch(false)}
                aria-label="بستن جستجو"
              >
                <X size={20} />
              </button>
            </div>
            <h2>
              دنبال چه چیزی
              <br />
              <em>می‌گردید؟</em>
            </h2>
            <p className="street-search-intro">
              نام یا کد محصول را بنویسید، یا از دسته‌بندی‌های زیر انتخاب کنید.
            </p>
            <form
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                setSearch(false);
                shopSearch(query);
              }}
            >
              <Search className="street-search-input-icon" size={22} />
              <input
                autoFocus
                placeholder="مثلاً انگشتر، گردنبند یا دستبند…"
                value={query}
                maxLength={100}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="جستجو"
              />
              <button type="submit" aria-label="اجرای جستجو">
                <ArrowUpLeft size={24} />
              </button>
            </form>
            <div className="street-search-suggestions">
              <span>پیشنهاد جستجو</span>
              {['انگشتر', 'گردنبند', 'دستبند'].map((q) => (
                <Link
                  key={q}
                  onClick={() => setSearch(false)}
                  href={'/shop?q=' + encodeURIComponent(q)}
                >
                  {q}
                  <ArrowUpLeft size={14} />
                </Link>
              ))}
            </div>
            {categories.length > 0 && (
              <div className="street-search-categories">
                {categories.slice(0, 3).map((c) => (
                  <Link
                    key={c.id}
                    href={'/shop?category=' + encodeURIComponent(c.id)}
                    onClick={() => setSearch(false)}
                  >
                    <img src={c.image || '/placeholder.svg'} alt="" width="64" height="64" />
                    <span>{c.name}</span>
                    <ChevronLeft size={16} />
                  </Link>
                ))}
              </div>
            )}
            <div className="street-search-bottom">
              <span dir="ltr">YOUR GOLD, YOUR WAY.</span>
              <Link href="/shop" onClick={() => setSearch(false)}>
                دیدن همهٔ محصولات <ArrowUpLeft size={15} />
              </Link>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
