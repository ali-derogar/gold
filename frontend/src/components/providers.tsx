'use client';
import { Fragment, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, X } from 'lucide-react';
import { api, post, ApiError, invalidateSessionRequests } from '@/lib/api';
import type { CartLine, Product, User } from '@/lib/types';
import { cartLineKey, MAX_CART_LINES, MAX_UNIT_QUANTITY, readCart } from '@/lib/cart';
import { mapSettledConcurrent } from '@/lib/concurrency';

interface State {
  user: User | null; authReady: boolean; refreshUser: () => Promise<void>; logout: () => Promise<void>;
  cart: CartLine[]; cartReady: boolean; add: (p: Product, quantity: number) => void;
  setQuantity: (key: string, qty: number) => void; remove: (key: string) => void;
  removePurchased: (items: CartLine[]) => void;
  wishlist: string[]; toggleWish: (p: Product) => Promise<void>; toast: (message: string, error?: boolean) => void;
}
const Context = createContext<State | null>(null);
const MAX_GUEST_WISHES = 200;
const EMPTY_WISHLIST: string[] = [];
const CART_KEY = 'zarrin-cart';
const GUEST_WISHES_KEY = 'zarrin-wishes:guest';
const read = (key: string): unknown => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
const write = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Keep the tab usable when storage is blocked. */ } };
const guestWishes = () => { const saved = read(GUEST_WISHES_KEY); return Array.isArray(saved) ? [...new Set(saved.filter((id): id is string => typeof id === 'string'))].slice(0, MAX_GUEST_WISHES) : []; };

export function Providers({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null), [authReady, setAuthReady] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]), [cartReady, setCartReady] = useState(false), [wishlist, setWishlist] = useState<string[]>([]);
  const cartRef = useRef<CartLine[]>([]), wishesRef = useRef<string[]>([]), wishOwner = useRef<string | null>(null), wishReady = useRef(false), actor = useRef<string | null>(null), pending = useRef(new Set<string>()), authRequest = useRef(0);
  const cartStorageFailed = useRef(false);
  const [notice, setNotice] = useState<{ message: string; error: boolean } | null>(null);
  actor.current = user?.id || null;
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
    try { const value = await api<User>('/me'); if (request === authRequest.current) { if (actor.current !== value.id) invalidateSessionRequests(); setUser(value); } } catch (e) { if (request === authRequest.current && e instanceof ApiError && e.status === 401) { invalidateSessionRequests(); setUser(null); } }
    finally { if (request === authRequest.current) setAuthReady(true); }
  }, []);
  useEffect(() => {
    refreshUser(); changeCart(currentCart(), false); setCartReady(true);
    const expired = () => { ++authRequest.current; invalidateSessionRequests(); setUser(null); setAuthReady(true); };
    const focus = () => { if (document.visibilityState === 'visible') refreshUser(); };
    const sync = (event: StorageEvent) => {
      if (event.key === CART_KEY || event.key === null) changeCart(currentCart(), false);
    };
    window.addEventListener('zarrin:unauthorized', expired); window.addEventListener('focus', focus); window.addEventListener('storage', sync);
    return () => { window.removeEventListener('zarrin:unauthorized', expired); window.removeEventListener('focus', focus); window.removeEventListener('storage', sync); };
  }, [refreshUser, changeCart, currentCart]);
  useEffect(() => { if (notice) { const id = setTimeout(() => setNotice(null), 4000); return () => clearTimeout(id); } }, [notice]);
  useEffect(() => {
    if (!authReady) return;
    let active = true;
    const controller = new AbortController();
    const previous = wishOwner.current;
    wishOwner.current = user?.id || 'guest'; wishReady.current = false; changeWishes([]);
    if (!user) { changeWishes(guestWishes()); wishReady.current = true; return () => { active = false; }; }
    (async () => {
      let items = await api<Product[]>('/me/wishlist', { signal: controller.signal });
      if (!active || actor.current !== user.id) return;
      // Merge an explicit guest-to-account transition, never a page reload of
      // another account. Authenticated lists are always loaded from the server.
      if (previous === 'guest') {
        const guest = guestWishes();
        if (guest.length) {
          const results = await mapSettledConcurrent(guest, 8, id => api(`/me/wishlist/${id}`, { method: 'PUT', signal: controller.signal }));
          if (!active || actor.current !== user.id) return;
          items = await api<Product[]>('/me/wishlist', { signal: controller.signal });
          if (active) {
            const remaining = guest.filter((_, i) => { const result = results[i]; return result.status === 'rejected' && !(result.reason instanceof ApiError && result.reason.status === 404); });
            write(GUEST_WISHES_KEY, remaining);
          }
        }
      }
      if (active) { changeWishes(items.map(p => p.id)); wishReady.current = true; }
    })().catch(() => { if (active) { wishReady.current = true; toast('دریافت علاقه‌مندی‌ها انجام نشد؛ دوباره صفحه را باز کن', true); } });
    return () => { active = false; controller.abort(); };
  }, [authReady, user?.id, toast]);
  const add = useCallback((product: Product, quantity: number) => {
    if (!product.active || !product.weight_mg || !product.karat || !product.price) return;
    const lines = currentCart();
    const existing = lines.find(line => line.product_id === product.id);
    const total = (existing?.quantity ?? 0) + quantity;
    if (!Number.isInteger(quantity) || quantity < 1 || total > Math.min(product.stock ?? 0, MAX_UNIT_QUANTITY)) {
      toast('تعداد انتخابی بیشتر از موجودی محصول است', true);
      return;
    }
    if (!existing && lines.length >= MAX_CART_LINES) {
      toast('سبد حداکثر ۳۰ ردیف می‌پذیرد. ابتدا خرید فعلی را تکمیل کنید.', true);
      return;
    }
    const line = {
      product_id: product.id, quantity: total, name: product.name,
      image: product.images[0] || '/placeholder.svg', slug: product.slug, sku: product.sku,
      price: product.price, weight_mg: product.weight_mg, karat: product.karat, size: product.size ?? '',
    };
    changeCart(existing ? lines.map(item => item === existing ? line : item) : [...lines, line]);
    toast('محصول به سبد خرید اضافه شد');
  }, [changeCart, currentCart, toast]);
  const toggleWish = useCallback(async (p: Product) => {
    if (!authReady || !wishReady.current || wishOwner.current !== (actor.current || 'guest')) { toast('در حال دریافت علاقه‌مندی‌ها…'); return; }
    if (pending.current.has(p.id)) return;
    const owner = actor.current, exists = wishesRef.current.includes(p.id);
    if (!owner && !exists && wishesRef.current.length >= MAX_GUEST_WISHES) { toast('فهرست علاقه‌مندی مهمان به ۲۰۰ محصول رسیده است؛ برای افزودن بیشتر وارد حساب شو.', true); return; }
    pending.current.add(p.id);
    try {
      if (owner) await api(`/me/wishlist/${p.id}`, { method: exists ? 'DELETE' : 'PUT' });
      if (actor.current !== owner) return;
      const value = exists ? wishesRef.current.filter(id => id !== p.id) : [...new Set([...wishesRef.current, p.id])];
      changeWishes(value);
      if (!owner) write(GUEST_WISHES_KEY, value);
      toast(exists ? 'از علاقه‌مندی‌ها حذف شد' : 'به علاقه‌مندی‌ها اضافه شد');
    } catch (e) { toast((e as Error).message, true); } finally { pending.current.delete(p.id); }
  }, [authReady, changeWishes, toast]);
  const logout = useCallback(async () => { ++authRequest.current; await post('/auth/logout'); ++authRequest.current; changeWishes([]); wishReady.current = false; setUser(null); }, [changeWishes]);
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
  const visibleWishlist = authReady && wishOwner.current === (user?.id || 'guest') ? wishlist : EMPTY_WISHLIST;
  const value = useMemo<State>(() => ({ user, authReady, refreshUser, logout, cart, cartReady, add, setQuantity, remove, removePurchased,
    wishlist: visibleWishlist, toggleWish, toast }),
  [user, authReady, refreshUser, logout, cart, cartReady, add, setQuantity, remove, removePurchased, visibleWishlist, toggleWish, toast]);
  return <Context.Provider value={value}>
    <Fragment key={user ? `${user.id}:${user.role}` : 'guest'}>{children}</Fragment>
    {notice && <div className={`toast ${notice.error ? 'toast-error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.error ? <X size={19} /> : <Check size={19} />}<span>{notice.message}</span><button type="button" onClick={() => setNotice(null)} aria-label="بستن اعلان"><X size={16} /></button></div>}
  </Context.Provider>;
}
export function useStore() { const state = useContext(Context); if (!state) throw new Error('Missing store provider'); return state; }
