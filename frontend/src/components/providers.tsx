'use client';
import { Fragment, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, X } from 'lucide-react';
import { api, post, ApiError, AUTH_CHANGE_KEY, captureSession, invalidateSessionRequests } from '@/lib/api';
import type { CartLine, Product, User, Variant } from '@/lib/types';
import { cartLineKey, MAX_CART_LINES, MAX_UNIT_QUANTITY, readCart } from '@/lib/cart';
import { mapSettledConcurrent } from '@/lib/concurrency';

interface State {
  user: User | null; authReady: boolean; refreshUser: () => Promise<void>; logout: () => Promise<void>;
  cart: CartLine[]; cartReady: boolean; add: (p: Product, variant: Variant, quantity: number) => void;
  setQuantity: (key: string, qty: number) => void; remove: (key: string) => void;
  removePurchased: (items: CartLine[]) => void;
  wishlist: string[]; wishlistLoading: boolean; wishlistError: string; refreshWishlist: () => void;
  toggleWish: (p: Product) => Promise<void>; toast: (message: string, error?: boolean) => void;
}
const Context = createContext<State | null>(null);
const MAX_GUEST_WISHES = 200;
const EMPTY_WISHLIST: string[] = [];
const CART_KEY = 'zarrin-cart';
const GUEST_WISH_KEY = 'zarrin-wishes:guest';
const LEGACY_WISH_KEY = 'zarrin-wishes';
const read = (key: string): unknown => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
const write = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Keep the tab usable when storage is blocked. */ } };
const guestWishes = () => { const saved = read(GUEST_WISH_KEY) ?? read(LEGACY_WISH_KEY); return Array.isArray(saved) ? [...new Set(saved.filter((id): id is string => typeof id === 'string'))].slice(0, MAX_GUEST_WISHES) : []; };

function saveGuestWishes(items: string[]) {
  write(GUEST_WISH_KEY, items);
  write(LEGACY_WISH_KEY, items);
}

export function Providers({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null), [authReady, setAuthReady] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]), [cartReady, setCartReady] = useState(false), [wishlist, setWishlist] = useState<string[]>([]);
  const [wishlistLoad, setWishlistLoad] = useState<{ owner: string; error: string } | null>(null);
  const [wishlistRevision, setWishlistRevision] = useState(0);
  const cartRef = useRef<CartLine[]>([]), wishesRef = useRef<string[]>([]), actor = useRef<string | null>(null), pending = useRef(new Set<string>()), authRequest = useRef(0);
  const wishOwner = useRef({ id: '', mergeGuest: false });
  const cartStorageFailed = useRef(false);
  const [notice, setNotice] = useState<{ message: string; error: boolean } | null>(null);
  const userId = user?.id ?? null;
  const wishlistOwner = userId ?? 'guest';
  actor.current = userId;
  const toast = useCallback((message: string, error = false) => setNotice({ message, error }), []);
  const changeCart = useCallback((value: CartLine[], persist = true) => {
    cartRef.current = value;
    setCart(value);
    if (!persist) return;
    try {
      localStorage.setItem(CART_KEY, JSON.stringify(value));
      cartStorageFailed.current = false;
    } catch {
      cartStorageFailed.current = true;
    }
  }, []);
  const currentCart = useCallback(() => {
    if (cartStorageFailed.current) return cartRef.current;
    try {
      return readCart(JSON.parse(localStorage.getItem(CART_KEY) ?? 'null'));
    } catch {
      return cartRef.current;
    }
  }, []);
  const changeWishes = useCallback((value: string[]) => { wishesRef.current = value; setWishlist(value); }, []);
  const refreshUser = useCallback(async () => {
    const request = ++authRequest.current;
    const sameSession = captureSession();
    let value: User | null | undefined;
    try {
      value = await api<User>('/me');
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) value = null;
    }
    if (request !== authRequest.current || !sameSession()) return;
    if (value !== undefined) {
      if (!value || actor.current !== value.id) invalidateSessionRequests();
      setUser(value);
    }
    setAuthReady(true);
  }, []);
  useEffect(() => {
    refreshUser(); changeCart(currentCart(), false); setCartReady(true);
    const expired = () => { ++authRequest.current; invalidateSessionRequests(); setUser(null); setAuthReady(true); };
    const focus = () => { if (document.visibilityState === 'visible') refreshUser(); };
    const sync = (event: StorageEvent) => {
      if (event.key === CART_KEY || event.key === null) changeCart(currentCart(), false);
      if (actor.current === null && wishOwner.current.id === 'guest'
        && (event.key === GUEST_WISH_KEY || event.key === LEGACY_WISH_KEY || event.key === null)) {
        changeWishes(guestWishes());
      }
      if (event.key === AUTH_CHANGE_KEY) {
        invalidateSessionRequests();
        setUser(null);
        setAuthReady(false);
        void refreshUser();
      }
    };
    window.addEventListener('zarrin:unauthorized', expired); window.addEventListener('focus', focus); window.addEventListener('storage', sync);
    return () => { window.removeEventListener('zarrin:unauthorized', expired); window.removeEventListener('focus', focus); window.removeEventListener('storage', sync); };
  }, [refreshUser, changeCart, changeWishes, currentCart]);
  useEffect(() => { if (notice) { const id = setTimeout(() => setNotice(null), 4000); return () => clearTimeout(id); } }, [notice]);
  const refreshWishlist = useCallback(() => {
    setWishlistLoad(null);
    setWishlistRevision(value => value + 1);
  }, []);
  useEffect(() => {
    if (!authReady) return;
    if (wishOwner.current.id !== wishlistOwner) {
      wishOwner.current = { id: wishlistOwner, mergeGuest: wishOwner.current.id === 'guest' && userId !== null };
      changeWishes([]);
      setWishlistLoad(null);
    }
    const owner = wishOwner.current;
    if (!userId) {
      changeWishes(guestWishes());
      setWishlistLoad({ owner: wishlistOwner, error: '' });
      return;
    }
    const controller = new AbortController();
    const active = () => !controller.signal.aborted && actor.current === userId;
    (async () => {
      let items = await api<Product[]>('/me/wishlist', { signal: controller.signal });
      let transferError = '';
      if (!active()) return;
      if (owner.mergeGuest) {
        const guest = guestWishes();
        if (guest.length) {
          const results = await mapSettledConcurrent(guest, 8, id => api(`/me/wishlist/${id}`, { method: 'PUT', signal: controller.signal }));
          if (!active()) return;
          const processed = new Set<string>();
          results.forEach((result, index) => {
            if (result.status === 'fulfilled' || (result.reason instanceof ApiError && result.reason.status === 404)) {
              processed.add(guest[index]);
            } else if (!transferError) {
              transferError = (result.reason instanceof Error && result.reason.message) || 'انتقال بخشی از علاقه‌مندی‌ها به حساب انجام نشد.';
            }
          });
          saveGuestWishes(guestWishes().filter(id => !processed.has(id)));
          items = await api<Product[]>('/me/wishlist', { signal: controller.signal });
          if (!active()) return;
        }
        owner.mergeGuest = Boolean(transferError);
      }
      changeWishes(items.map(p => p.id));
      setWishlistLoad({ owner: wishlistOwner, error: transferError });
    })().catch(error => {
      if (active()) setWishlistLoad({ owner: wishlistOwner, error: error.message || 'دریافت علاقه‌مندی‌ها انجام نشد.' });
    });
    return () => controller.abort();
  }, [authReady, userId, wishlistOwner, wishlistRevision, changeWishes]);
  const wishlistLoading = !authReady || wishlistLoad?.owner !== wishlistOwner;
  const wishlistError = wishlistLoading ? '' : wishlistLoad.error;
  const add = useCallback((product: Product, variant: Variant, quantity: number) => {
    const lines = currentCart();
    const existing = lines.find(line => line.product_id === product.id && line.variant_id === variant.id);
    const total = (existing?.quantity ?? 0) + quantity;
    if (!Number.isInteger(quantity) || quantity < 1 || total > Math.min(variant.stock, MAX_UNIT_QUANTITY)) {
      toast('تعداد انتخابی بیشتر از موجودی این گزینه است', true);
      return;
    }
    if (!existing && lines.length >= MAX_CART_LINES) {
      toast('سبد حداکثر ۳۰ ردیف می‌پذیرد؛ ابتدا خرید فعلی را تکمیل کنید', true);
      return;
    }
    const line = {
      product_id: product.id, variant_id: variant.id, size: variant.size,
      weight_mg: variant.weight_mg, karat: variant.karat, quantity: total, name: product.name,
      image: product.images[0] || '/placeholder.svg', slug: product.slug,
      price: variant.price, compare_price: variant.compare_price, sku: product.sku,
    };
    changeCart(existing ? lines.map(item => item === existing ? line : item) : [...lines, line]);
    toast('قطعه به سبد خرید اضافه شد');
  }, [changeCart, currentCart, toast]);
  const toggleWish = useCallback(async (p: Product) => {
    if (wishlistLoading || wishOwner.current.id !== (actor.current ?? 'guest')) { toast('در حال دریافت علاقه‌مندی‌ها…'); return; }
    if (wishlistError) { toast(wishlistError, true); return; }
    if (pending.current.has(p.id)) return;
    const owner = actor.current, exists = wishesRef.current.includes(p.id);
    if (!owner && !exists && wishesRef.current.length >= MAX_GUEST_WISHES) { toast('فهرست علاقه‌مندی مهمان به ۲۰۰ محصول رسیده است؛ برای افزودن بیشتر وارد حساب شو.', true); return; }
    pending.current.add(p.id);
    try {
      if (owner) await api(`/me/wishlist/${p.id}`, { method: exists ? 'DELETE' : 'PUT' });
      if (actor.current !== owner) return;
      const value = exists ? wishesRef.current.filter(id => id !== p.id) : [...new Set([...wishesRef.current, p.id])];
      changeWishes(value);
      if (!owner) saveGuestWishes(value);
      toast(exists ? 'از علاقه‌مندی‌ها حذف شد' : 'به علاقه‌مندی‌ها اضافه شد');
    } catch (e) { toast((e as Error).message, true); } finally { pending.current.delete(p.id); }
  }, [wishlistLoading, wishlistError, changeWishes, toast]);
  const logout = useCallback(async () => { ++authRequest.current; await post('/auth/logout'); ++authRequest.current; setUser(null); }, []);
  const setQuantity = useCallback((key: string, quantity: number) => {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_UNIT_QUANTITY) return;
    changeCart(currentCart().map(line => cartLineKey(line) === key ? { ...line, quantity } : line));
  }, [changeCart, currentCart]);
  const remove = useCallback((key: string) => changeCart(currentCart().filter(line => cartLineKey(line) !== key)), [changeCart, currentCart]);
  const removePurchased = useCallback((items: CartLine[]) => {
    const purchased = new Map(items.map(line => [cartLineKey(line), line.quantity]));
    changeCart(currentCart().flatMap(line => {
      const quantity = line.quantity - (purchased.get(cartLineKey(line)) ?? 0);
      return quantity > 0 ? [{ ...line, quantity }] : [];
    }));
  }, [changeCart, currentCart]);
  const visibleWishlist = wishlistLoading ? EMPTY_WISHLIST : wishlist;
  const value = useMemo<State>(() => ({ user, authReady, refreshUser, logout, cart, cartReady, add, setQuantity, remove, removePurchased,
    wishlist: visibleWishlist, wishlistLoading, wishlistError, refreshWishlist, toggleWish, toast }),
  [user, authReady, refreshUser, logout, cart, cartReady, add, setQuantity, remove, removePurchased, visibleWishlist, wishlistLoading, wishlistError, refreshWishlist, toggleWish, toast]);
  return <Context.Provider value={value}>
    <Fragment key={user ? `${user.id}:${user.role}` : 'guest'}>{children}</Fragment>
    {notice && <div className={`toast ${notice.error ? 'toast-error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.error ? <X size={19} /> : <Check size={19} />}<span>{notice.message}</span><button type="button" onClick={() => setNotice(null)} aria-label="بستن اعلان"><X size={16} /></button></div>}
  </Context.Provider>;
}
export function useStore() { const state = useContext(Context); if (!state) throw new Error('Missing store provider'); return state; }
