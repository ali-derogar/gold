import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AdminShell } from './admin';
import { AdminProducts, AdminCoupons, AdminCustomers } from './admin-lists';
import { AdminCategories } from './admin/lists/categories';
import { Dashboard } from './admin/lists/dashboard';
import { AdminOrders } from './admin/lists/orders';
import { AdminPaymentQueue } from './admin/lists/payment-queue';
import { RecheckOrderPayment } from './admin/payment-review';
import { ProductEditor } from './admin/product-editor';
import { PrivateMediaLink } from './admin/private-media-link';
import { AdminSettings } from './admin/settings';
import { SystemDashboard } from './admin/system-dashboard';
import { AdminInteraction, AdminFilters, useAdminQuery } from './admin-tools';
import { JalaliDate, JalaliDateTime } from './jalali-date';
import { ImageField, MediaPicker } from './admin-widgets';
import { Providers } from './providers';
import { AdminAbout, AdminContactMessages } from './website-admin';
import { addDays, fromJalali, iranLocal, iranToday, iranToISO, jalaliParts, jalaliText } from '@/lib/jalali';
import type { Product } from '@/lib/types';

const navigation=vi.hoisted(()=>({params:'',push:vi.fn(),replace:vi.fn(),refresh:vi.fn()}));
vi.mock('next/navigation',()=>({usePathname:()=>'/admin/products',useSearchParams:()=>new URLSearchParams(navigation.params),useRouter:()=>navigation}));
vi.mock('next/link',()=>({default:({children,href,...props}:React.PropsWithChildren<{href:string}>)=><a href={href} {...props}>{children}</a>}));
const product:Product={id:'p1',name:'محصول قدیمی',sku:'ARCHIVE604',slug:'old',category_id:'c1',price:50000,compare_price:100000,images:[],description:'',active:false,featured:false,variants:[{id:'v1',color:'مشکی',hex:'#000000',size:'M',stock:0}]};
const response=(body:unknown,status=200)=>Promise.resolve(new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}}));
const wrap=(content:React.ReactNode)=>render(<Providers>{content}</Providers>);
beforeEach(()=>{
  navigation.params='';navigation.push.mockReset();navigation.replace.mockReset();
  navigation.push.mockImplementation((url:string)=>{navigation.params=url.split('?')[1]||'';});
  navigation.replace.mockImplementation((url:string)=>{navigation.params=url.split('?')[1]||'';});
  localStorage.clear();sessionStorage.clear();
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks();});

describe('admin order exports and bulk operations', () => {
  it('exports the active order filters without pagination', async () => {
    navigation.params = 'page=4&limit=50&status=paid&q=ZARRIN&min_total=200000&date_to=2026-03-21';
    vi.stubGlobal('fetch', vi.fn(() => response({ items: [], total: 0, page: 4, pages: 4 })));
    wrap(<AdminOrders />);

    const exportLink = await screen.findByRole<HTMLAnchorElement>('link', { name: 'خروجی اکسل' });
    const url = new URL(exportLink.href);
    expect(url.pathname).toBe('/api/admin/orders/export');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      sort: 'newest', status: 'paid', q: 'ZARRIN', min_total: '200000', date_to: '2026-03-21',
    });
  });

  it('shows a product bulk preview before applying the reviewed revisions', async () => {
    const row = { ...product, revision: 3 };
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url === '/api/admin/products/bulk/preview') return response([{
        id: row.id, name: row.name, sku: row.sku, revision: 3,
        before: { price: null, compare_price: 0, category_id: 'c1', active: false },
        after: { price: null, compare_price: 0, category_id: 'c1', active: true },
      }]);
      if (url === '/api/admin/products/bulk') return response({ updated: 1 });
      if (url.startsWith('/api/admin/products?')) return response({ items: [row], total: 1, page: 1, pages: 1 });
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher);
    wrap(<AdminProducts />);

    await userEvent.click(await screen.findByRole('checkbox', { name: 'انتخاب محصول قدیمی' }));
    await userEvent.click(screen.getByRole('button', { name: /ویرایش گروهی/ }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.selectOptions(dialog.getByLabelText('وضعیت نمایش'), 'true');
    await userEvent.click(dialog.getByRole('button', { name: 'پیش‌نمایش تغییرات' }));
    expect(await dialog.findByText('جدید فعال')).toBeTruthy();
    expect(fetcher).not.toHaveBeenCalledWith('/api/admin/products/bulk', expect.anything());

    await userEvent.click(dialog.getByRole('button', { name: /ثبت تغییرات/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetcher).toHaveBeenCalledWith('/api/admin/products/bulk', expect.objectContaining({
      method: 'PUT', body: JSON.stringify({ products: [{ id: row.id, revision: 3 }], changes: { active: true } }),
    }));
  });

  it('confirms permanent deletion of the selected products across pages', async () => {
    const first = { ...product, revision: 3 };
    const second = { ...product, id: 'p2', name: 'محصول دیگر', active: true, revision: 5 };
    let deleted = false;
    const fetcher = vi.fn((url: string) => {
      if (url === '/api/admin/products/bulk/delete') {
        deleted = true;
        return response({ deleted: 2 });
      }
      if (url.startsWith('/api/admin/products?')) {
        if (deleted) return response({ items: [], total: 0, page: 1, pages: 1 });
        const page = Number(new URL(url, 'http://localhost').searchParams.get('page'));
        return response({ items: [page === 2 ? second : first], total: 2, page, pages: 2 });
      }
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    wrap(<AdminProducts />);

    await user.click(await screen.findByRole('checkbox', { name: 'انتخاب محصولات این صفحه' }));
    await user.click(screen.getByRole('button', { name: 'بعدی' }));
    await user.click(await screen.findByRole('checkbox', { name: 'انتخاب محصول دیگر' }));
    await user.click(screen.getByRole('button', { name: 'حذف دائمی' }));
    const dialog = within(screen.getByRole('dialog', { name: 'حذف دائمی ۲ محصول' }));
    await user.click(dialog.getByRole('button', { name: 'انصراف' }));
    expect(fetcher).not.toHaveBeenCalledWith('/api/admin/products/bulk/delete', expect.anything());

    await user.click(screen.getByRole('button', { name: 'حذف دائمی' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'تأیید' }));
    expect(await screen.findByText('۲ محصول برای همیشه حذف شد')).toBeTruthy();
    expect(await screen.findByText('هنوز محصولی ثبت نشده است.')).toBeTruthy();
    expect(fetcher).toHaveBeenCalledWith('/api/admin/products/bulk/delete', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ products: [{ id: 'p1', revision: 3 }, { id: 'p2', revision: 5 }] }),
    }));
  });

  it('refreshes the payment queue after a server-confirmed recheck', async () => {
    const review = {
      state: 'waiting', last_checked_at: null, gateway_code: null, gateway_status: null,
      ref_id: null, sandbox: false, can_recheck: true,
    };
    let rows = [{ id: 'o1', number: 'ZARRIN-1', total: 200000, created_at: '2026-03-21T07:30:00Z', payment_review: review }];
    const fetcher = vi.fn((url: string) => {
      if (url === '/api/admin/orders/o1/verify-payment') {
        rows = [];
        return response({ ...review, state: 'confirmed', can_recheck: false });
      }
      if (url.startsWith('/api/admin/orders/payment-queue?')) return response({ items: rows, total: rows.length, page: 1, pages: 1 });
      return response({});
    });
    vi.stubGlobal('fetch', fetcher);
    wrap(<AdminPaymentQueue />);

    expect(await screen.findByRole('link', { name: 'ZARRIN-1' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'بررسی مجدد پرداخت' }));
    expect(await screen.findByText('پرداخت نامشخصی در این فهرست نیست.')).toBeTruthy();
    expect(fetcher).toHaveBeenCalledWith('/api/admin/orders/o1/verify-payment', expect.objectContaining({ method: 'POST' }));
  });

  it('allows another payment recheck when the reported lease expires', async () => {
    vi.useFakeTimers();
    try {
      const retryAt = new Date(Date.now() + 60_000).toISOString();
      vi.stubGlobal('fetch', vi.fn(() => response({})));
      wrap(<RecheckOrderPayment orderId="o1" retryAt={retryAt} onChecked={vi.fn()} />);

      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'در انتظار بررسی مجدد' }).disabled).toBe(true);
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'بررسی مجدد پرداخت' }).disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

it('saves footer visibility directly next to an about section', async () => {
  const section = {
    id: 'intro', type: 'text', label: 'معرفی فروشگاه', is_active: true,
    config: { title: '', body: 'درباره زرین', image_url: '', caption: '', members: [] },
  };
  const fetcher = vi.fn((path: string, options?: RequestInit) => {
    if (path === '/api/admin/about/sections') return response([section]);
    if (path === '/api/admin/about/sections/intro/footer') {
      return response({ ...section, ...JSON.parse(String(options?.body)) });
    }
    return response({});
  });
  vi.stubGlobal('fetch', fetcher);
  wrap(<AdminAbout />);

  const checkbox = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'نمایش در فوتر برای معرفی فروشگاه' });
  expect(checkbox.checked).toBe(false);
  await userEvent.click(checkbox);
  await waitFor(() => expect(checkbox.checked && !checkbox.disabled).toBe(true));
  expect(fetcher).toHaveBeenCalledWith('/api/admin/about/sections/intro/footer', expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ show_in_footer: true }),
  }));
});

it('recommends different ratios for about sections and team photos', async () => {
  vi.stubGlobal('fetch', vi.fn((url: string) => response([], url.endsWith('/me') ? 401 : 200)));
  const user = userEvent.setup();
  wrap(<AdminAbout />);

  await user.click(await screen.findByRole('button', { name: 'ساخت اولین بخش' }));
  const type = screen.getByRole('combobox', { name: 'نوع بخش' });
  await user.selectOptions(type, 'image');
  expect(screen.getByRole('button', { name: 'انتخاب تصویر', description: /۱۶:۹/ })).toBeTruthy();

  await user.selectOptions(type, 'team_members');
  await user.click(screen.getByRole('button', { name: 'افزودن عضو' }));
  expect(screen.getByRole('button', { name: 'انتخاب تصویر', description: /۱:۱/ })).toBeTruthy();
});

describe('Iranian calendar',()=>{
  it('keeps a partially typed day editable when the parent receives a valid date', async () => {
    function DateField() {
      const [value, setValue] = React.useState('');
      return <><JalaliDate label="انقضا" value={value} onChange={setValue} /><output>{value}</output></>;
    }
    const user = userEvent.setup();
    render(<DateField />);
    const input = screen.getByLabelText<HTMLInputElement>('انقضا');

    await user.type(input, '۱۴۰۵/۰۱/۱۲');
    expect(input.checkValidity()).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('2026-04-01');
  });

  it('replaces an invalid draft when the committed date is selected again', async () => {
    const user = userEvent.setup();
    render(<JalaliDate label="انقضا" value="2026-03-21" onChange={() => {}} />);
    const input = screen.getByLabelText<HTMLInputElement>('انقضا');
    fireEvent.change(input, { target: { value: '۱۴۰۵/۱۳/۰۱' } });
    expect(input.checkValidity()).toBe(false);

    await user.click(screen.getByRole('button', { name: 'تقویم انقضا' }));
    await user.click(screen.getByRole('button', { name: '1405/01/01' }));
    expect(input.value).toBe('1405/01/01');
    expect(input.checkValidity()).toBe(true);
  });

  it('opens an expiry editor with a malformed saved date and accepts a replacement', async () => {
    const changed = vi.fn();
    const user = userEvent.setup();
    render(<JalaliDateTime label="انقضا" value="unknown" onChange={changed} />);
    const input = screen.getByLabelText<HTMLInputElement>('انقضا');
    expect(input.value).toBe('');

    await user.type(input, '۱۴۰۵/۰۱/۱۲');
    expect(changed).toHaveBeenLastCalledWith('2026-04-01T20:29:00.000Z');
  });

  it('displays the last supported month without navigating beyond the date range', async () => {
    const user = userEvent.setup();
    const change = vi.fn();
    render(<JalaliDate label="انقضا" value={fromJalali('2000/12/01')!} onChange={change} />);
    await user.click(screen.getByRole('button', { name: 'تقویم انقضا' }));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'ماه بعد' }).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: '2000/12/29' }));
    expect(change).toHaveBeenCalledWith(fromJalali('2000/12/29'));
  });

  it('keeps the expiry date when a historical Tehran clock time did not exist', () => {
    const initial = '2022-03-22T01:00:00.000Z';
    function Expiry() {
      const [value, setValue] = React.useState<string | null>(initial);
      return <form><JalaliDateTime label="انقضا" value={value} onChange={setValue} /><output>{value || 'بدون انقضا'}</output></form>;
    }
    render(<Expiry />);
    const clock = screen.getByLabelText<HTMLInputElement>('ساعت ایران');
    fireEvent.change(clock, { target: { value: '00:30' } });
    expect(clock.checkValidity()).toBe(false);
    expect(screen.getByRole('status').textContent).toBe(initial);
    expect(screen.getByLabelText<HTMLInputElement>('انقضا').value).toBe('1401/01/02');

    fireEvent.change(clock, { target: { value: '01:30' } });
    expect(clock.checkValidity()).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('2022-03-21T21:00:00.000Z');
  });

  it('converts Nowruz and leap Esfand and rejects invalid Persian dates',()=>{
    expect(fromJalali('۱۴۰۵/۰۱/۰۱')).toBe('2026-03-21');
    expect(fromJalali('١٤٠٣/١٢/٣٠')).toBe('2025-03-20');
    expect(fromJalali('1404/12/30')).toBeNull();
    expect(fromJalali('1405/7/31')).toBeNull();
    expect(fromJalali('1405/13/1')).toBeNull();
    expect(jalaliText('2026-03-21')).toBe('1405/01/01');
    expect(jalaliParts(addDays('2026-03-21',-1))).toEqual([1404,12,29]);
  });
  it('uses Iran midnight independently of the browser timezone',()=>{
    expect(iranLocal(new Date('2026-11-16T20:30:00Z'))).toBe('2026-11-17T00:00');
    expect(iranToISO('2026-11-17','00:00')).toBe('2026-11-16T20:30:00.000Z');
  });
  it('supports manual input, leap-month selection and Escape',async()=>{
    const changed=vi.fn(),user=userEvent.setup();render(<JalaliDate label="تاریخ ارسال" value="2025-03-19" onChange={changed}/>);
    await user.click(screen.getByRole('button',{name:'تقویم تاریخ ارسال'}));
    await user.click(screen.getByRole('button',{name:'1403/12/30'}));
    expect(changed).toHaveBeenCalledWith('2025-03-20');
    const input=screen.getByLabelText('تاریخ ارسال') as HTMLInputElement;
    fireEvent.change(input,{target:{value:'۱۴۰۴/۱۲/۳۰'}});expect(input.checkValidity()).toBe(false);
    fireEvent.change(input,{target:{value:'۱۴۰۵/۰۱/۰۱'}});expect(input.checkValidity()).toBe(true);expect(changed).toHaveBeenCalledWith('2026-03-21');
    await user.click(screen.getByRole('button',{name:'تقویم تاریخ ارسال'}));await user.keyboard('{Escape}');expect(screen.queryByRole('dialog')).toBeNull();expect(document.activeElement).toBe(input);
  });
});

describe('Admin list discovery',()=>{
  it('shows only the selected customer’s details and restores focus to their row', async () => {
    const first = {
      id: 'first', name: 'مشتری اول', phone: '09120000001', email: 'first@example.test',
      username: 'first-customer', created_at: '2026-12-15T12:00:00Z', default_address_id: 'home',
      addresses: [{ id: 'home', name: 'گیرنده اول', phone: '09120000003', province: 'تهران',
        city: 'تهران', address: 'خیابان نمونه، پلاک یک', postal_code: '1234567890' }],
    };
    const second = { id: 'second', name: 'مشتری دوم', phone: '09120000002' };
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/admin/customers?')
      ? response({ items: [first, second], total: 2, page: 1, pages: 1 })
      : response({ id: 'admin', role: 'admin' })));
    const user = userEvent.setup();
    wrap(<div className="admin-shell"><AdminInteraction /><AdminCustomers /></div>);

    const showFirst = await screen.findByRole('button', { name: 'مشاهده اطلاعات مشتری اول' });
    await user.click(showFirst);
    const details = within(screen.getByRole('dialog', { name: 'اطلاعات مشتری' }));
    expect(details.getByText(first.email)).toBeTruthy();
    expect(details.getByText(first.username)).toBeTruthy();
    expect(details.getByText(first.addresses[0].postal_code)).toBeTruthy();
    expect(details.getByText('پیش‌فرض')).toBeTruthy();
    expect(document.activeElement).toBe(details.getByRole('button', { name: 'بستن' }));

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(showFirst);
    await user.click(screen.getByRole('button', { name: 'مشاهده اطلاعات مشتری دوم' }));
    const secondDetails = within(screen.getByRole('dialog', { name: 'اطلاعات مشتری' }));
    expect(secondDetails.getByText(second.phone)).toBeTruthy();
    expect(secondDetails.getByText('آدرسی برای این مشتری ثبت نشده است.')).toBeTruthy();
    expect(secondDetails.queryByText(first.email)).toBeNull();
  });

  it('edits a customer and saved address while keeping an unsuccessful edit open', async () => {
    const savedAddress = { id: 'home', name: 'گیرنده اول', phone: '09120000003', province: 'تهران',
      city: 'تهران', address: 'خیابان نمونه، پلاک یک', postal_code: '1234567890' };
    let customer = { id: 'customer', name: 'مشتری نمونه', phone: '09120000001', email: 'old@example.test',
      default_address_id: savedAddress.id, addresses: [savedAddress] };
    const writes: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/admin/customers/customer') && options?.method === 'PATCH') {
        const changes = JSON.parse(String(options.body));
        writes.push(changes);
        if (changes.email === 'taken@example.test') return response({ detail: 'ایمیل قبلاً ثبت شده است' }, 409);
        customer = { ...customer, ...changes };
        return response(customer);
      }
      if (url.endsWith('/admin/customers/customer/addresses/home') && options?.method === 'PUT') {
        const address = JSON.parse(String(options.body));
        customer = { ...customer, addresses: [address] };
        return response(address);
      }
      if (url.includes('/admin/customers?')) return response({ items: [customer], total: 1, page: 1, pages: 1 });
      return response({ id: 'admin', role: 'admin' });
    }));
    const user = userEvent.setup();
    wrap(<div className="admin-shell"><AdminInteraction /><AdminCustomers /></div>);

    await user.click(await screen.findByRole('button', { name: 'مشاهده اطلاعات مشتری نمونه' }));
    const details = within(screen.getByRole('dialog', { name: 'اطلاعات مشتری' }));
    await user.click(details.getByRole('button', { name: 'ویرایش اطلاعات' }));
    const editor = within(screen.getByRole('dialog', { name: 'ویرایش اطلاعات مشتری' }));
    const email = editor.getByLabelText<HTMLInputElement>('ایمیل');
    fireEvent.change(email, { target: { value: 'taken@example.test' } });
    await user.click(editor.getByRole('button', { name: 'ذخیره تغییرات' }));
    expect(await editor.findByRole('alert')).toBeTruthy();
    expect(email.value).toBe('taken@example.test');
    fireEvent.change(email, { target: { value: 'new@example.test' } });
    await user.click(editor.getByRole('button', { name: 'ذخیره تغییرات' }));
    expect(await details.findByText('new@example.test')).toBeTruthy();
    expect(writes).toEqual([{ email: 'taken@example.test' }, { email: 'new@example.test' }]);

    await user.click(details.getByRole('button', { name: 'ویرایش آدرس گیرنده اول' }));
    const addressEditor = within(screen.getByRole('dialog', { name: 'ویرایش آدرس مشتری' }));
    fireEvent.change(addressEditor.getByLabelText('کد پستی ۱۰ رقمی'), { target: { value: '9876543210' } });
    await user.click(addressEditor.getByRole('button', { name: 'ذخیره تغییرات' }));
    expect(await details.findByText('9876543210')).toBeTruthy();
    expect(details.getByText('پیش‌فرض')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'مشاهده سفارش‌ها' }).getAttribute('href')).toBe('/admin/orders?customer_id=customer');
  });

  it('reveals matching categories inside a closed branch and restores the original view on clearing', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/admin/categories/tree')) return response([{
        id: 'clothing', name: 'پوشاک', image: '', children: [
          { id: 'coat', name: 'کاپشن زمستانی', image: '' },
          { id: 'hoodie', name: 'هودی روزمره', image: '' },
        ],
      }]);
      if (url.endsWith('/me')) return response({ id: 'admin', role: 'admin' });
      return response([]);
    }));
    const user = userEvent.setup();
    wrap(<AdminCategories />);

    await user.click(await screen.findByRole('button', { name: 'بستن زیرشاخه‌های پوشاک' }));
    expect(screen.queryByText('کاپشن زمستانی')).toBeNull();
    const search = screen.getByRole('textbox', { name: 'جستجوی دسته‌بندی' });
    await user.type(search, 'کاپشن');
    expect(screen.getByText('کاپشن زمستانی')).toBeTruthy();
    expect(screen.queryByText('هودی روزمره')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'بستن همه' }));
    expect(screen.queryByText('کاپشن زمستانی')).toBeNull();
    fireEvent.change(search, { target: { value: 'هودی' } });
    expect(screen.getByText('هودی روزمره')).toBeTruthy();
    await user.clear(search);
    expect(screen.getByRole('button', { name: 'بازکردن زیرشاخه‌های پوشاک' })).toBeTruthy();
    expect(screen.queryByText('هودی روزمره')).toBeNull();
  });

  it('combines server filters, normalizes Persian amounts, and preserves a return link',async()=>{
    const fetcher=vi.fn((url:string)=>{
      if(url.includes('/admin/products?'))return response({items:[product],total:1,page:1,pages:1});
      if(url.endsWith('/categories'))return response([{id:'c1',name:'هودی',image:''}]);
      if(url.endsWith('/me'))return response({id:'admin',role:'admin',name:'مدیر',phone:'09120000000'});
      return response([]);
    });vi.stubGlobal('fetch',fetcher);const user=userEvent.setup();wrap(<AdminProducts/>);
    await screen.findByText('محصول قدیمی');
    await user.selectOptions(screen.getByLabelText('دسته‌بندی'),'c1');
    await user.selectOptions(screen.getByLabelText('وضعیت محصول'),'false');
    const minimum = screen.getByLabelText<HTMLInputElement>('حداقل قیمت (تومان)');
    await user.type(minimum, '۴۰۰۰۰');
    expect(minimum.value).toBe('40.000');
    await user.type(screen.getByRole('textbox',{name:'جستجوی نام یا کد محصول…'}),'ARCHIVE604');
    await waitFor(()=>expect(fetcher.mock.calls.some(([url])=>{const p=new URL(url,'http://localhost').searchParams;return p.get('q')==='ARCHIVE604'&&p.get('category')==='c1'&&p.get('active')==='false'&&p.get('min_price')==='40000';})).toBe(true));
    const link=screen.getByRole('link',{name:'ویرایش محصول'}).getAttribute('href')!;
    expect(new URL(link,'http://localhost').searchParams.get('returnTo')).toContain('q=ARCHIVE604');
    await user.click(screen.getByRole('button',{name:'حذف فیلتر وضعیت محصول'}));
    expect(new URLSearchParams(navigation.params).get('active')).toBeNull();
  });
  it('restores URL state and distinguishes an empty filtered result',async()=>{
    navigation.params='q=old&active=false&page=2&limit=50';
    vi.stubGlobal('fetch',vi.fn((url:string)=>url.includes('/admin/products?')?response({items:[],total:0,page:1,pages:1}):response([])));
    const user=userEvent.setup();const view=wrap(<AdminProducts/>);
    expect(await screen.findByText('نتیجه‌ای مطابق فیلترها پیدا نشد')).toBeTruthy();
    expect((screen.getByLabelText('وضعیت محصول') as HTMLSelectElement).value).toBe('false');
    expect((screen.getByRole('textbox',{name:'جستجوی نام یا کد محصول…'}) as HTMLInputElement).value).toBe('old');
    navigation.params='q=back&active=true';view.rerender(<Providers><AdminProducts/></Providers>);
    await waitFor(()=>expect((screen.getByRole('textbox',{name:'جستجوی نام یا کد محصول…'}) as HTMLInputElement).value).toBe('back'));
    await user.click(screen.getAllByRole('button',{name:'پاک‌کردن فیلترها'})[0]);
    expect(await screen.findByText('هنوز محصولی ثبت نشده است.')).toBeTruthy();
  });
  it('keeps the explicit all-status selection when a filter has a non-empty default',async()=>{
    function ReviewsHarness(){const state=useAdminQuery('/admin/reviews',{status:'pending'});return <><AdminFilters state={state} fields={[{key:'status',label:'وضعیت',options:{pending:'در انتظار بررسی',approved:'منتشرشده'}}]}/><output>{state.query}</output></>;}
    const user=userEvent.setup();const view=render(<ReviewsHarness/>);
    await user.selectOptions(screen.getByLabelText('وضعیت'),'');
    expect(new URLSearchParams(navigation.params).has('status')).toBe(true);expect(new URLSearchParams(navigation.params).get('status')).toBe('');
    view.rerender(<ReviewsHarness/>);expect((screen.getByLabelText('وضعیت') as HTMLSelectElement).value).toBe('');
  });
  it('shows effective coupon expiry and exhausted capacity',async()=>{
    vi.stubGlobal('fetch',vi.fn((url:string)=>url.includes('/admin/coupons?')?response({items:[{id:'c',code:'EXPIRED',percent:10,min_total:0,max_discount:1000,usage_limit:10,used:10,active:true,effective_status:'expired',expires_at:'2026-01-01T00:00:00Z'}],total:1,page:1,pages:1}):response([])));
    wrap(<AdminCoupons/>);expect(await screen.findByText('EXPIRED')).toBeTruthy();expect(screen.getAllByText('منقضی').length).toBeGreaterThan(0);expect(screen.getByText('۰ باقی‌مانده')).toBeTruthy();
  });
  it('keeps legacy coupons visible and requires an explicit correction for a malformed expiry', async () => {
    const coupon = { id: 'c', code: 'OLD-SALE', percent: 10, min_total: 0, max_discount: 1000,
      usage_limit: 10, used: 0, active: true, effective_status: 'expired', expires_at: 'unknown' };
    let saved: unknown;
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (options?.method === 'PUT') {
        saved = JSON.parse(options.body as string);
        return response(saved);
      }
      if (url.includes('/admin/coupons?')) return response({ items: [coupon], total: 1, page: 1, pages: 1 });
      return response([]);
    }));
    const user = userEvent.setup();
    wrap(<AdminCoupons />);
    expect(await screen.findByText(coupon.code)).toBeTruthy();
    expect(screen.getByText('تاریخ انقضا نامعتبر است')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'ویرایش کد تخفیف' }));
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'ذخیره کد' });
    expect(save.disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'حذف تاریخ انقضا' }));
    expect(save.disabled).toBe(false);
    await user.click(save);
    expect(saved).toMatchObject({ code: coupon.code, expires_at: null });
  });
  it('reports a reversed price filter without sending it and loads products once corrected', async () => {
    navigation.params = 'min_price=2000&max_price=1000';
    const fetcher = vi.fn((url: string) => url.includes('/admin/products?')
      ? response({ items: [product], total: 1, page: 1, pages: 1 }) : response([]));
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    wrap(<AdminProducts />);
    expect(await screen.findByText('حداقل مبلغ نباید بیشتر از حداکثر باشد.')).toBeTruthy();
    expect(fetcher.mock.calls.some(([url]) => url.includes('/admin/products?'))).toBe(false);
    await user.click(screen.getByRole('button', { name: 'حذف فیلتر حداکثر قیمت (تومان)' }));
    expect(await screen.findByText(product.name)).toBeTruthy();
    expect(fetcher.mock.calls.some(([url]) => url.includes('/admin/products?') && url.includes('min_price=2000') && !url.includes('max_price=1000'))).toBe(true);
  });
  it('pages a PDF picker on the server and limits it to PDFs',async()=>{
    const fetcher=vi.fn((url:string)=>{
      if(url.includes('/admin/media?')){const p=new URL(url,'http://localhost').searchParams;expect(p.get('kind')).toBe('pdf');return response({items:[{id:'pdf'+p.get('page'),name:p.get('page')==='2'?'گزارش قدیمی':'گزارش جدید',type:'application/pdf',public:false,url:'/api/media/pdf/content',size:200}],total:30,page:Number(p.get('page')),pages:2});}return response([]);
    });vi.stubGlobal('fetch',fetcher);const user=userEvent.setup(),pick=vi.fn();wrap(<MediaPicker kind="pdf" onPick={pick} onClose={()=>{}}/>);
    expect(screen.getByLabelText(/بارگذاری رسانه جدید/).hasAttribute('aria-describedby')).toBe(false);
    await user.click(await screen.findByRole('button',{name:'بعدی'}));await user.click(await screen.findByRole('button',{name:/گزارش قدیمی/}));
    expect(pick).toHaveBeenCalledWith('/api/media/pdf/content',expect.objectContaining({id:'pdf2'}));expect(navigation.push).not.toHaveBeenCalled();
  });
});

describe('Admin draft and dialog behavior',()=>{
  it('protects a coupon draft changed only through the calendar', async () => {
    const coupon = { id: 'c', code: 'CALENDAR', percent: 10, min_total: 0, max_discount: 1000,
      usage_limit: 10, used: 0, active: true, expires_at: null };
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/admin/coupons?')
      ? response({ items: [coupon], total: 1, page: 1, pages: 1 }) : response([])));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    wrap(<div className="admin-shell"><AdminInteraction /><AdminCoupons /></div>);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'ویرایش کد تخفیف' }));
    await user.click(screen.getByRole('button', { name: 'تقویم انقضا (اختیاری)' }));
    await user.click(screen.getByRole('button', { name: 'امروز' }));
    await user.click(screen.getByRole('button', { name: /^بستن$/ }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(screen.getByRole('heading', { name: /^کد تخفیف$/ })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('انقضا (اختیاری)').value).toBe(jalaliText(iranToday()));
  });

  it('keeps media search separate from form submission and marks only the form that selects an image', async () => {
    const media = { id: 'image', name: 'تصویر محصول', url: '/placeholder.svg', type: 'image/svg+xml', public: true, size: 42 };
    const ratioHint = 'تصویر عمودی با نسبت پیشنهادی ۴:۵.';
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/admin/media?')
      ? response({ items: [media], total: 1, page: 1, pages: 1 }) : response({}, 401)));
    const save = vi.fn((event: React.FormEvent) => event.preventDefault());
    wrap(<div className="admin-shell"><AdminInteraction />
      <form aria-label="فرم تصویر" onSubmit={save}><ImageField ratioHint={ratioHint} value="" change={() => {}} /><button>ذخیره تصویر</button></form>
      <form aria-label="فرم دیگر"><input aria-label="نام دیگر" /></form>
    </div>);
    const user = userEvent.setup();
    const open = screen.getByRole('button', { name: 'انتخاب تصویر', description: ratioHint });
    await user.click(open);
    const dialog = within(screen.getByRole('dialog', { name: 'انتخاب تصویر' }));
    expect(dialog.getByLabelText(/بارگذاری رسانه جدید/).getAttribute('aria-describedby')).toBe(dialog.getByText(ratioHint).id);
    const search = screen.getByRole('textbox', { name: 'جستجوی نام فایل…' });
    await user.type(search, 'نمونه');
    expect(fireEvent.keyDown(search, { key: 'Enter' })).toBe(false);
    await user.keyboard('{Enter}');
    expect(save).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /^بستن$/ }));
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);

    await user.click(open);
    await user.click(await screen.findByRole('button', { name: /تصویر محصول/ }));
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
    fireEvent(screen.getByRole('form', { name: 'فرم تصویر' }), new Event('admin:saved', { bubbles: true }));
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  });

  it('keeps a conflicting contact note until the administrator chooses to load the latest version', async () => {
    navigation.params = 'message=contact';
    let current = { id: 'contact', name: 'فرستنده', subject: 'پیام تماس', message: 'متن پیام',
      created_at: '2026-12-15T12:00:00Z', status: 'new', admin_note: '', revision: 0 };
    const writes: number[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.includes('/admin/contact-messages?')) return response({ items: [current], total: 1, page: 1, pages: 1 });
      if (url.endsWith('/admin/contact-messages/contact') && options?.method === 'PATCH') {
        const request = JSON.parse(options.body as string);
        writes.push(request.revision);
        if (request.revision !== current.revision) return response({ detail: 'یادداشت پیام تغییر کرده است.' }, 409);
        current = { ...current, admin_note: request.admin_note, revision: current.revision + 1 };
        return response(current);
      }
      if (url.endsWith('/admin/contact-messages/contact')) return response(current);
      return response({}, 401);
    }));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    wrap(<div className="admin-shell"><AdminInteraction /><AdminContactMessages /></div>);
    const user = userEvent.setup();
    const note = await screen.findByLabelText<HTMLTextAreaElement>('یادداشت داخلی');
    await user.type(note, 'پیش‌نویس من');
    current = { ...current, revision: 1, admin_note: 'یادداشت مدیر دیگر' };
    await user.click(screen.getByRole('button', { name: 'ذخیره وضعیت' }));
    expect(await screen.findByText('یادداشت پیام تغییر کرده است.')).toBeTruthy();
    expect(note.value).toBe('پیش‌نویس من');
    expect(writes).toEqual([0]);

    const reload = screen.getByRole('button', { name: 'دریافت آخرین نسخه' });
    await user.click(reload);
    expect(note.value).toBe('پیش‌نویس من');
    confirm.mockReturnValue(true);
    await user.click(reload);
    const latest = await screen.findByLabelText<HTMLTextAreaElement>('یادداشت داخلی');
    expect(latest.value).toBe('یادداشت مدیر دیگر');
    await user.type(latest, ' و پیگیری دوم');
    await user.click(screen.getByRole('button', { name: 'ذخیره وضعیت' }));
    expect(writes).toEqual([0, 1]);
    expect(current.admin_note).toBe('یادداشت مدیر دیگر و پیگیری دوم');
  });

  it('protects contact notes when changing messages, closing the editor, or saving', async () => {
    navigation.params = 'message=first&q=تماس';
    const message = { id: 'first', name: 'فرستنده', subject: 'تماس اول', message: 'متن پیام',
      created_at: '2026-12-15T12:00:00Z', status: 'new', admin_note: '' };
    const second = { ...message, id: 'second', subject: 'تماس دوم' };
    let completeSave!: (value: Response) => void;
    let failNextList = false;
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url.includes('/admin/contact-messages?')) {
        if (failNextList) {
          failNextList = false;
          return response({}, 503);
        }
        return response({ items: [message, second], total: 2, page: 1, pages: 1 });
      }
      if (url.endsWith('/admin/contact-messages/first') && options?.method === 'PATCH') {
        return new Promise<Response>(resolve => { completeSave = resolve; });
      }
      if (url.endsWith('/admin/contact-messages/first')) return response(message);
      if (url.endsWith('/admin/contact-messages/second')) return response(second);
      return response({}, 401);
    });
    vi.stubGlobal('fetch', fetcher);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    wrap(<div className="admin-shell"><AdminInteraction /><AdminContactMessages /></div>);
    const user = userEvent.setup();
    const note = await screen.findByLabelText<HTMLTextAreaElement>('یادداشت داخلی');
    await user.type(note, 'پیش‌نویس تماس اول');
    const close = screen.getByRole<HTMLButtonElement>('button', { name: 'بستن پیام' });
    const other = within(screen.getByText(second.subject).closest('tr')!).getByRole<HTMLButtonElement>('button', { name: 'مشاهده' });
    await user.click(close);
    await user.click(other);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(note.value).toBe('پیش‌نویس تماس اول');

    await user.click(screen.getByRole('button', { name: 'پاک‌کردن فیلترها' }));
    expect(new URLSearchParams(navigation.params).get('message')).toBe('first');
    expect(note.value).toBe('پیش‌نویس تماس اول');
    const refreshedOther = within((await screen.findByText(second.subject)).closest('tr')!).getByRole('button', { name: 'مشاهده' });

    await user.click(screen.getByRole('button', { name: 'ذخیره وضعیت' }));
    expect(note.matches(':disabled')).toBe(true);
    expect(close.disabled).toBe(true);
    expect(screen.getAllByRole<HTMLButtonElement>('button', { name: 'مشاهده' }).every(button => button.disabled)).toBe(true);
    failNextList = true;
    await act(async () => completeSave(await response({ ...message, admin_note: note.value })));
    expect(note.matches(':disabled')).toBe(false);
    expect(await screen.findByText('به‌روزرسانی فهرست انجام نشد. آخرین نتایج نمایش داده می‌شوند.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'مشاهده' })[1]).toBe(refreshedOther);
    await user.click(screen.getByRole('button', { name: 'تلاش دوباره' }));
    await waitFor(() => expect(screen.queryByText('به‌روزرسانی فهرست انجام نشد. آخرین نتایج نمایش داده می‌شوند.')).toBeNull());

    await user.click(screen.getAllByRole('button', { name: 'مشاهده' })[1]);
    expect(await screen.findByRole('heading', { name: second.subject })).toBeTruthy();
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('lets the administrator close a missing contact message from a saved link', async () => {
    navigation.params = 'message=missing';
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/admin/contact-messages?')
      ? response({ items: [], total: 0, page: 1, pages: 1 })
      : response({ detail: 'پیام پیدا نشد' }, 404)));
    wrap(<AdminContactMessages />);
    const user = userEvent.setup();
    await screen.findByText('پیام پیدا نشد');
    await user.click(screen.getByRole('button', { name: 'بستن پیام' }));
    expect(screen.queryByText('پیام پیدا نشد')).toBeNull();
    expect(new URLSearchParams(navigation.params).has('message')).toBe(false);
  });

  it('keeps an editor draft protected after downloading its PDF', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = vi.fn(() => 'blob:report');
      static revokeObjectURL = vi.fn();
    });
    const navigationApi = new EventTarget();
    vi.stubGlobal('navigation', navigationApi);
    const downloadEvent = Object.assign(new Event('navigate', { cancelable: true }), {
      destination: { url: 'blob:http://localhost/report' },
      downloadRequest: 'گزارش.pdf',
    });
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
      navigationApi.dispatchEvent(downloadEvent);
    });
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/media/')
      ? Promise.resolve(new Response('document', { headers: { 'Content-Type': 'application/pdf' } }))
      : response({}, 401)));
    wrap(<div className="admin-shell"><AdminInteraction /><form>
      <label>عنوان گزارش<input /></label>
      <PrivateMediaLink href="/api/media/pdf/content" filename="گزارش.pdf">دریافت PDF</PrivateMediaLink>
      <a href="/admin/orders">سفارش‌ها</a>
    </form></div>);
    const navigate = screen.getByRole('link', { name: 'سفارش‌ها' });
    navigate.addEventListener('click', event => event.preventDefault());
    await user.type(screen.getByLabelText('عنوان گزارش'), 'پیش‌نویس');
    await user.click(screen.getByRole('link', { name: 'دریافت PDF' }));
    await waitFor(() => expect(download).toHaveBeenCalledOnce());
    expect(downloadEvent.defaultPrevented).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
    await user.click(navigate);
    expect(confirm).toHaveBeenCalledOnce();
  });

  it('displays and saves coupon and shipping amounts with their numeric values', async () => {
    const store = { name: 'zarrin', support_phone: '09120000000', shipping_fee: 85000, free_shipping_threshold: 0 };
    const fetcher = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/me')) return response({}, 401);
      if (url.endsWith('/store')) return response(store);
      if (url.includes('/admin/coupons?')) return response({ items: [], total: 0, page: 1, pages: 1 });
      if (init?.body) return response(JSON.parse(String(init.body)));
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    const view = wrap(<AdminCoupons />);
    await user.click(await screen.findByRole('button', { name: 'کد جدید' }));
    await user.type(screen.getByLabelText('کد', { exact: true }), 'TEST10');
    const minimum = screen.getByLabelText<HTMLInputElement>('حداقل سبد (تومان)');
    const cap = screen.getByLabelText<HTMLInputElement>('سقف تخفیف (تومان)');
    expect(cap.value).toBe('1.000.000');
    await user.clear(minimum);
    await user.click(minimum);
    await user.paste('۱۹٬۰۰۰٬۰۰۰');
    expect(minimum.value).toBe('19.000.000');
    await user.click(screen.getByRole('button', { name: 'ذخیره کد' }));
    const couponRequest = fetcher.mock.calls.find(([url, init]) => url.endsWith('/admin/coupons') && init?.method === 'POST');
    expect(JSON.parse(String(couponRequest?.[1]?.body))).toMatchObject({ min_total: 19000000, max_discount: 1000000 });

    view.rerender(<Providers><AdminSettings /></Providers>);
    const fee = await screen.findByLabelText<HTMLInputElement>('هزینه ارسال (تومان)');
    const threshold = screen.getByLabelText<HTMLInputElement>(/حداقل خرید برای ارسال رایگان/);
    expect(fee.value).toBe('85.000');
    await user.clear(threshold);
    expect(threshold.value).toBe('');
    expect(threshold.checkValidity()).toBe(false);
    await user.type(threshold, '19000000');
    expect(threshold.value).toBe('19.000.000');
    await user.click(screen.getByRole('button', { name: 'ذخیره تنظیمات' }));
    const settingsRequest = fetcher.mock.calls.find(([url, init]) => url.endsWith('/admin/settings') && init?.method === 'PUT');
    expect(JSON.parse(String(settingsRequest?.[1]?.body))).toMatchObject({ shipping_fee: 85000, free_shipping_threshold: 19000000 });
  });

  it('saves ordered homepage cards and restores automatic selection', async () => {
    const categories = [
      { id: 'clothing', name: 'پوشاک', children: [{ id: 'hoodie', name: 'هودی', parent_id: 'clothing' }] },
      { id: 'shoes', name: 'کفش' },
      { id: 'accessories', name: 'اکسسوری' },
    ];
    let savedIds: string[] | null = null;
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/me')) return response({}, 401);
      if (url.endsWith('/categories/tree')) return response(categories);
      if (url.endsWith('/store')) return response({
        name: 'zarrin', support_phone: '09120000000', shipping_fee: 85000,
        free_shipping_threshold: 0, home_category_ids: savedIds,
      });
      if (url.endsWith('/admin/settings') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        savedIds = body.home_category_ids;
        return response(body);
      }
      return response([]);
    }));

    const user = userEvent.setup();
    wrap(<AdminSettings />);
    const first = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'دسته‌بندی کارت ۱' });
    expect(screen.getByRole('button', { name: 'انتخاب تصویر', description: /۱۶:۹/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'انتخاب تصویر', description: /۲:۱/ })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'انتخاب تصویر', description: /۳:۴/ })).toHaveLength(2);
    expect(first.value).toBe('clothing');
    await user.selectOptions(first, within(first).getByRole('option', { name: 'پوشاک / هودی' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'دسته‌بندی کارت ۲' }), '');
    const save = () => user.click(screen.getByRole('button', { name: 'ذخیره تنظیمات' }));
    await save();
    expect(savedIds).toEqual(['hoodie', 'accessories']);

    await user.click(await screen.findByRole('button', { name: 'بازگشت به انتخاب خودکار' }));
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'دسته‌بندی کارت ۱' }).value).toBe('clothing');
    await save();
    expect(savedIds).toBeNull();
  });

  it('accepts the full eNamad embed in the footer settings', async () => {
    const store = { name: 'zarrin', support_phone: '09120000000', shipping_fee: 85000, free_shipping_threshold: 0 };
    const fetcher = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/me')) return response({}, 401);
      if (url.endsWith('/store')) return response(store);
      if (init?.body) return response(JSON.parse(String(init.body)));
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    wrap(<AdminSettings />);

    const embed = `<a referrerpolicy='origin' target='_blank' href='https://trustseal.enamad.ir/?id=123&Code=test-code'>
  <img referrerpolicy='origin' src='https://trustseal.enamad.ir/logo.aspx?id=123&Code=test-code' code='test-code'>
</a>`;
    const field = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'کد یا لینک اینماد' });
    expect(field.closest('section')?.id).toBe('settings-3');
    expect(field.value).toBe('');
    await user.click(field);
    await user.paste(embed);
    await user.click(screen.getByRole('button', { name: 'ذخیره تنظیمات' }));

    const request = fetcher.mock.calls.find(([url, init]) => url.endsWith('/admin/settings') && init?.method === 'PUT');
    expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({ enamad_url: embed });
  });

  it('opens the pack editor without randomUUID and requires an explicit zero for stock', async () => {
    const uuid = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => { throw new Error('randomUUID is unavailable'); });
    const editorProduct = { ...product, revision: 1, pack: {
      id: 'pack1', price: 250000, compare_price: 0, stock: 5, piece_count: 2,
      parts: [{ color: 'مشکی', size: 'M', quantity: 2 }],
    } };
    const fetcher = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/admin/products/p1')) return response(init?.body ? JSON.parse(String(init.body)) : editorProduct);
      if (url.endsWith('/categories')) return response([{ id: 'c1', name: 'هودی', image: '' }]);
      return response({}, 401);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    wrap(<ProductEditor id="p1" />);
    const stock = await screen.findByRole<HTMLInputElement>('spinbutton', { name: 'تعداد پک قابل فروش' });
    const price = screen.getByLabelText<HTMLInputElement>('قیمت یک پک (تومان)');
    expect(price.value).toBe('250.000');
    await user.clear(price);
    await user.type(price, '19000000');
    expect(price.value).toBe('19.000.000');
    expect(stock.value).toBe('5');
    expect(uuid).not.toHaveBeenCalled();
    await user.clear(stock);
    const submit = screen.getByRole('button', { name: 'ذخیره محصول' });
    await user.click(submit);
    expect(stock.value).toBe('');
    expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
    await user.type(stock, '0');
    await user.click(submit);
    const put = fetcher.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(put?.[1]?.body)).pack).toMatchObject({
      stock: 0, price: 19000000, parts: editorProduct.pack.parts,
    });
  });

  it.each([false, true])('saves a pack with optional color and size (fill rows: %s)', async (fillRows) => {
    const fetcher = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/admin/products/p1')) return response(init?.body ? JSON.parse(String(init.body)) : { ...product, revision: 1 });
      if (url.endsWith('/categories')) return response([{ id: 'c1', name: 'هودی', image: '' }]);
      return response({}, 401);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    wrap(<ProductEditor id="p1" />);
    await user.click(await screen.findByRole('button', { name: 'تعریف پک' }));
    await user.type(screen.getByLabelText('قیمت یک پک (تومان)'), '250000');
    expect(screen.queryByLabelText('تعداد قطعه در هر پک')).toBeNull();

    if (fillRows) {
      await user.type(screen.getByLabelText('رنگ (اختیاری)'), 'مشکی');
      await user.click(screen.getByRole('button', { name: 'افزودن ردیف ترکیب' }));
      await user.type(screen.getAllByLabelText('سایز (اختیاری)')[1], 'M');
    }
    await user.click(screen.getByRole('button', { name: 'ذخیره محصول' }));
    const put = fetcher.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(put?.[1]?.body)).pack.parts).toEqual(fillRows ? [{ color: 'مشکی' }, { size: 'M' }] : []);
  });

  it('copies distinct rack prompts and saves the new product rack selection', async () => {
    const fetcher = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/admin/products') && init?.method === 'POST') return response(JSON.parse(String(init.body)), 201);
      if (url.endsWith('/categories')) return response([{ id: 'c1', name: 'هودی', image: '' }]);
      return response({}, 401);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    wrap(<ProductEditor id="new" />);
    const rack = within(await screen.findByRole('region', { name: 'تصویر مخصوص رگال' }));
    const toggle = rack.getByRole<HTMLInputElement>('checkbox', { name: 'نمایش در رگال' });
    expect(toggle.checked).toBe(false);

    for (const [view, angle] of [['نمای روبه‌رو', 'front view'], ['نمای پهلو', '90-degree left side profile']]) {
      const prompt = rack.getByRole<HTMLTextAreaElement>('textbox', { name: `پرامپت ${view}` });
      expect(prompt.value).toContain(angle);
      expect(prompt.value).toContain('transparent background (alpha channel)');
      await user.click(rack.getByRole('button', { name: `کپی پرامپت ${view}` }));
      expect(copy).toHaveBeenLastCalledWith(prompt.value);
    }
    expect(copy).toHaveBeenCalledTimes(2);
    await user.type(screen.getByLabelText('نام محصول'), 'هودی تازه');
    await user.selectOptions(screen.getByLabelText('دسته‌بندی'), 'c1');
    await user.click(toggle);
    await user.click(screen.getByRole('button', { name: 'ذخیره محصول' }));
    const request = fetcher.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({ show_on_rack: true });
  });

  it('picks both rack angles and clears one independently of the other and the gallery',async()=>{
    const image='/api/media/a1b2/content', side='/api/media/c3d4/content', gallery=['/media/product.webp'];
    const editorProduct={...product,images:gallery,revision:1,show_on_rack:true};
    const fetcher=vi.fn((url:string, init?:RequestInit)=>{
      if(url.endsWith('/admin/products/p1'))return response(init?.body?JSON.parse(String(init.body)):editorProduct);
      if(url.endsWith('/categories'))return response([{id:'c1',name:'هودی',image:''}]);
      if(url.includes('/admin/media?'))return response({items:[
        {id:'a1b2',name:'عکس اول',type:'image/webp',public:true,url:image,size:800},
        {id:'c3d4',name:'عکس دوم',type:'image/webp',public:true,url:side,size:800},
      ],total:2,page:1,pages:1});
      return response({detail:'Unauthorized'},401);
    });
    vi.stubGlobal('fetch',fetcher);
    const user=userEvent.setup();wrap(<ProductEditor id="p1"/>);
    const rack=within(await screen.findByRole('region',{name:'تصویر مخصوص رگال'}));
    expect(screen.getByRole('button', { name: 'افزودن تصویر', description: /۴:۵/ })).toBeTruthy();
    const toggle=rack.getByRole<HTMLInputElement>('checkbox',{name:'نمایش در رگال'});
    await waitFor(() => expect(toggle.checked).toBe(true));
    const frontField=within(rack.getByRole('group',{name:'نمای روبه‌رو'}));
    const sideField=within(rack.getByRole('group',{name:'نمای پهلو'}));
    await user.click(frontField.getByRole('button',{name:'انتخاب تصویر', description: /۸:۹/}));
    await user.click(await screen.findByRole('button',{name:/عکس اول/}));
    await user.click(sideField.getByRole('button',{name:'انتخاب تصویر', description: /۸:۹/}));
    await user.click(await screen.findByRole('button',{name:/عکس دوم/}));
    expect(frontField.getByRole('img',{name:'عکس روبه‌رو'}).getAttribute('src')).toBe(image);
    expect(sideField.getByRole('img',{name:'عکس از پهلو'}).getAttribute('src')).toBe(side);
    await user.click(screen.getByRole('button',{name:'ذخیره محصول'}));
    const updates=()=>fetcher.mock.calls.filter(([,init])=>init?.method==='PUT').map(([,init])=>JSON.parse(String(init?.body)));
    expect(updates()).toEqual([expect.objectContaining({rack_image:image,rack_side_image:side,images:gallery})]);
    await user.click(sideField.getByRole('button',{name:'حذف تصویر'}));
    await user.click(toggle);
    await user.click(screen.getByRole('button',{name:'ذخیره محصول'}));
    expect(updates().at(-1)).toMatchObject({rack_image:image,rack_side_image:null,images:gallery,show_on_rack:false});
  });

  it('blocks leaving a dirty form and clears the warning only after a successful save',async()=>{
    const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
    render(<div className="admin-shell"><AdminInteraction/><form onSubmit={e=>{e.preventDefault();e.currentTarget.dispatchEvent(new Event('admin:saved',{bubbles:true}));}}><label>نام<input/></label><button>ذخیره</button></form><a href="/admin/orders">بازگشت</a></div>);
    fireEvent.input(screen.getByLabelText('نام'),{target:{value:'متن'}});
    const link=screen.getByRole('link',{name:'بازگشت'}),click=new MouseEvent('click',{bubbles:true,cancelable:true});link.dispatchEvent(click);expect(click.defaultPrevented).toBe(true);expect(confirm).toHaveBeenCalledOnce();
    fireEvent.submit(screen.getByRole('button',{name:'ذخیره'}).closest('form')!);
    const unload=new Event('beforeunload',{cancelable:true});window.dispatchEvent(unload);expect(unload.defaultPrevented).toBe(false);
  });
  it('adds accessible inline errors for invalid fields',()=>{
    render(<div className="admin-shell"><AdminInteraction/><form><label>نام<input required/></label></form></div>);
    const input=screen.getByLabelText('نام');fireEvent.invalid(input);expect(screen.getByText('این فیلد الزامی است.')).toBeTruthy();expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('textbox', { name: 'نام', description: 'این فیلد الزامی است.' })).toBe(input);
    fireEvent.input(input,{target:{value:'نام'}});expect(input.getAttribute('aria-invalid')).toBeNull();
  });
});

describe('Admin dashboard', () => {
  it('does not request dashboard analytics with an invalid date range and recovers with a preset', async () => {
    navigation.params = 'view=sales&date_from=2026-12-02&date_to=2026-11-25';
    const fetcher = vi.fn(() => response({ revenue: 110000, daily: [] }));
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    render(<Dashboard />);
    expect(screen.getByText('تاریخ شروع نباید بعد از پایان باشد.')).toBeTruthy();
    expect(fetcher).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '۷ روز اخیر' }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    expect(screen.queryByText('تاریخ شروع نباید بعد از پایان باشد.')).toBeNull();
  });

  it('uses matching, distinct fulfillment statuses in the order table and distribution', async () => {
    navigation.params = 'view=orders';
    const stages = [
      { status: 'processing', tone: 'progress' },
      { status: 'shipped', tone: 'info' },
      { status: 'delivered', tone: 'success' },
    ];
    vi.stubGlobal('fetch', vi.fn(() => response({
      by_status: stages.map(({ status }) => ({ _id: status, count: 1 })),
      recent: stages.map(({ status }) => ({
        id: status, number: status, status, total: 100, address: { name: 'مشتری' },
        created_at: '2026-11-15T12:00:00Z',
      })),
    })));
    const { container } = render(<Dashboard />);
    const table = await screen.findByRole('table');
    for (const { status, tone } of stages) {
      const row = within(table).getByText(status).closest('tr');
      expect(row?.querySelector('.admin-status-badge')?.getAttribute('data-status-tone')).toBe(tone);
      expect(container.querySelector(`.dashboard-distribution-row[data-status-tone="${tone}"] .admin-status-badge`)).toBeTruthy();
    }
  });

  it('carries dashboard tab and dates through order navigation', async () => {
    navigation.params = 'view=orders&date_from=2026-11-15&date_to=2026-11-16';
    const order = { id: 'one', number: 'DASH001', status: 'paid', total: 150000, created_at: '2026-11-15T12:00:00Z', address: { name: 'مشتری داشبورد' } };
    const fetcher = vi.fn((url: string) => response(url.includes('/dashboard/orders') ? {
      recent: [order], total: 1, by_status: [{ _id: 'paid', count: 1 }],
    } : {}));
    vi.stubGlobal('fetch', fetcher);
    render(<Dashboard />);
    await screen.findByText('DASH001');
    expect(screen.getByRole('button', { name: 'سفارش و ارسال' }).getAttribute('aria-current')).toBe('page');
    expect(fetcher.mock.calls[0][0]).toBe('/api/admin/dashboard/orders?date_from=2026-11-15&date_to=2026-11-16');
    const statusLink = screen.getByRole('link', { name: 'مشاهدهٔ پرداخت‌شده' });
    expect(statusLink.getAttribute('href')).toBe('/admin/orders?status=paid&date_from=2026-11-15&date_to=2026-11-16');
    const detailHref = screen.getByRole('link', { name: 'جزئیات سفارش' }).getAttribute('href')!;
    expect(new URL(detailHref, 'http://localhost').searchParams.get('returnTo')).toBe('/admin?view=orders&date_from=2026-11-15&date_to=2026-11-16');
  });

  it('keeps the previous data marked stale until a retry succeeds', async () => {
    vi.useFakeTimers();
    try {
      const stats = { revenue: 0, orders: 0, products: 0, customers: 0, pending: 0, low_stock: [], daily: [], recent_orders: [] };
      let finishRetry!: (value: Response) => void;
      vi.stubGlobal('fetch', vi.fn()
        .mockImplementationOnce(() => response(stats))
        .mockImplementationOnce(() => response({detail: 'خطای موقت'}, 503))
        .mockImplementationOnce(() => new Promise<Response>((resolve) => { finishRetry = resolve; })));
      render(<Dashboard />);
      await act(async () => {});
      expect(screen.getByText('آخرین سفارش‌های بازه')).toBeTruthy();
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      const retry = screen.getByRole('button', {name: 'تلاش دوباره'});
      fireEvent.click(retry);
      expect(screen.getByText(/آخرین اطلاعات دریافتی/)).toBeTruthy();
      expect(screen.getByText('آخرین سفارش‌های بازه')).toBeTruthy();
      await act(async () => { finishRetry(await response(stats)); });
      expect(screen.queryByText(/آخرین اطلاعات دریافتی/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows incomplete monitoring and clears the draft guard after saving thresholds', async () => {
    let thresholds = { cpu_warning: 85, cpu_critical: 95, memory_warning: 80, memory_critical: 90, disk_warning: 80, disk_critical: 90, low_stock: 2 };
    const unloaded = { value: null, status: 'unavailable' };
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (options?.method === 'PATCH') {
        thresholds = JSON.parse(String(options.body));
        return response(thresholds);
      }
      if (url.includes('/history?')) return response({ range: '1h', start: 0, end: 3600, step: 30, series: {} });
      return response({
        sources: { sampler: { status: 'unavailable' } },
        host: { status: 'unavailable', cpu: unloaded, memory: unloaded, disk: unloaded, network_rx: { value: 0.5, status: 'ok' } },
        services: [], alerts: [], containers: [], thresholds,
        database: { status: 'ok', data_size_bytes: 0, storage_size_bytes: 0 },
        storage: { status: 'unavailable', bytes: null, objects: null },
      });
    });
    vi.stubGlobal('fetch', fetcher);
    render(<div className="admin-shell"><AdminInteraction /><SystemDashboard /></div>);
    expect(await screen.findByText('اطلاعات پایش برای بررسی همهٔ هشدارها کامل نیست.')).toBeTruthy();
    expect(screen.queryByText('هیچ هشدار فعالی ثبت نشده است.')).toBeNull();
    expect(screen.getByText('۰٫۵ B/s')).toBeTruthy();
    const field = screen.getByRole('spinbutton', { name: /هشدار کمبود موجودی/ }) as HTMLInputElement;
    fireEvent.input(field, { target: { value: '' } });
    expect(field.checkValidity()).toBe(false);
    fireEvent.input(field, { target: { value: '0' } });
    await userEvent.click(screen.getByRole('button', { name: 'ذخیرهٔ آستانه‌ها' }));
    expect(await screen.findByText('آستانه‌ها ذخیره شد.')).toBeTruthy();
    expect(thresholds.low_stock).toBe(0);
    expect(field.value).toBe('0');
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
  });
});


describe('Admin recovery and editing',()=>{
  it.each([
    ['media', 'کتابخانه رسانه'],
    ['integrations', 'درگاه و پیامک'],
  ])('uses the admin fallback for the retired %s page', async (section, label) => {
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/me')
      ? response({ id: 'admin', name: 'مدیر', role: 'admin' }) : response([])));
    wrap(<AdminShell section={[section]} />);
    expect(await screen.findByRole('heading', { name: 'صفحه مدیریت پیدا نشد' })).toBeTruthy();
    const sidebar = within(screen.getByRole('navigation', { name: 'بخش‌های مدیریت' }));
    expect(sidebar.queryByRole('link', { name: label })).toBeNull();
    expect(sidebar.getByRole('link', { name: 'تنظیمات پیامک' })).toBeTruthy();
  });

  it('keeps a pending search when another filter changes immediately',async()=>{
    vi.stubGlobal('fetch',vi.fn((url:string)=>url.includes('/admin/products?')?response({items:[product],total:1,page:1,pages:1}):response([])));
    const user=userEvent.setup();wrap(<AdminProducts/>);await screen.findByText('محصول قدیمی');
    await user.type(screen.getByRole('textbox',{name:'جستجوی نام یا کد محصول…'}),'ARCHIVE');
    await user.selectOptions(screen.getByLabelText('وضعیت محصول'),'false');
    expect(new URLSearchParams(navigation.params).get('q')).toBe('ARCHIVE');
    expect((screen.getByRole('textbox',{name:'جستجوی نام یا کد محصول…'}) as HTMLInputElement).value).toBe('ARCHIVE');
  });
  it('handles invalid date URLs without crashing the calendar',async()=>{
    const user=userEvent.setup();render(<JalaliDate label="تاریخ" value="not-a-date" onChange={()=>{}}/>);
    expect((screen.getByLabelText('تاریخ') as HTMLInputElement).value).toBe('not-a-date');
    await user.click(screen.getByRole('button',{name:'تقویم تاریخ'}));expect(screen.getByRole('dialog')).toBeTruthy();
  });
  it('preserves product revision, reorders the cover image and returns to the filtered list',async()=>{
    navigation.params='returnTo='+encodeURIComponent('/admin/products?stock=out&q=ARCHIVE604');
    let resolveSave!:(value:Response)=>void,saved:Product|undefined;
    vi.stubGlobal('fetch',vi.fn((url:string,options?:RequestInit)=>{
      if(url.endsWith('/me'))return response({id:'admin',role:'admin',name:'مدیر',phone:'09120000000'});
      if(url.endsWith('/categories'))return response([{id:'c1',name:'هودی',image:''}]);
      if(url.endsWith('/admin/products/p1')){
        if(options?.method==='PUT'){saved=JSON.parse(options.body as string);return new Promise<Response>(resolve=>{resolveSave=resolve;});}
        return response({...product,revision:7,images:['/first.webp','/second.webp']});
      }return response([]);
    }));const user=userEvent.setup();wrap(<AdminShell section={['products','p1']}/>);
    await user.click(await screen.findByRole('button',{name:'تصویر اصلی'}));
    await user.click(screen.getByRole('button',{name:'ذخیره محصول'}));
    expect(saved?.images).toEqual(['/second.webp','/first.webp']);expect(saved?.revision).toBe(7);
    expect((screen.getByLabelText('نام محصول') as HTMLInputElement).disabled||screen.getByLabelText('نام محصول').closest('fieldset')?.disabled).toBe(true);
    await act(async()=>resolveSave(new Response(JSON.stringify(saved),{status:200,headers:{'Content-Type':'application/json'}})));
    await waitFor(()=>expect(navigation.push).toHaveBeenCalledWith('/admin/products?stock=out&q=ARCHIVE604'));
    expect(await screen.findByText('محصول ذخیره شد')).toBeTruthy();
  });
  it('returns focus through nested dialogs and traps Tab in the active dialog',async()=>{
    vi.spyOn(HTMLElement.prototype,'getClientRects').mockReturnValue({length:1} as DOMRectList);
    function Harness(){const [outer,setOuter]=React.useState(false),[inner,setInner]=React.useState(false);return <div className="admin-shell"><AdminInteraction/><button onClick={()=>setOuter(true)}>باز کردن فرم</button>{outer&&<div className="overlay"><div className="modal"><h3>فرم</h3><button aria-label="بستن" onClick={()=>setOuter(false)}>بستن فرم</button><button onClick={()=>setInner(true)}>انتخاب فایل</button>{inner&&<div className="overlay"><div className="modal"><h3>رسانه</h3><button aria-label="بستن" onClick={()=>setInner(false)}>بستن رسانه</button><button>انتخاب</button></div></div>}</div></div>}</div>;}
    const user=userEvent.setup();render(<Harness/>);await user.click(screen.getByRole('button',{name:'باز کردن فرم'}));await user.click(screen.getByRole('button',{name:'انتخاب فایل'}));
    expect(screen.getAllByRole('dialog').length).toBe(2);await user.keyboard('{Shift>}{Tab}{/Shift}');expect(document.activeElement).toBe(screen.getByRole('button',{name:'انتخاب'}));
    await user.keyboard('{Escape}');expect(screen.getAllByRole('dialog').length).toBe(1);expect(document.activeElement).toBe(screen.getByRole('button',{name:'انتخاب فایل'}));
    await user.keyboard('{Escape}');expect(screen.queryByRole('dialog')).toBeNull();expect(document.activeElement).toBe(screen.getByRole('button',{name:'باز کردن فرم'}));
  });
  it('blocks duplicate synchronous form submissions',()=>{
    const submit=vi.fn((event:React.FormEvent)=>event.preventDefault());render(<div className="admin-shell"><AdminInteraction/><form onSubmit={submit}><button>ذخیره</button></form></div>);
    const form=screen.getByRole('button',{name:'ذخیره'}).closest('form')!;fireEvent.submit(form);fireEvent.submit(form);expect(submit).toHaveBeenCalledOnce();
  });
  it('explains invalid fields over HTTP without crypto.randomUUID', () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
    render(<div className="admin-shell"><AdminInteraction /><form><label>نام محصول<input required /></label></form></div>);
    const field = screen.getByLabelText<HTMLInputElement>('نام محصول');
    expect(field.checkValidity()).toBe(false);
    const error = screen.getByText('این فیلد الزامی است.');
    expect(field.getAttribute('aria-describedby')).toBe(error.id);
    fireEvent.input(field, { target: { value: 'هودی' } });
    expect(screen.queryByText('این فیلد الزامی است.')).toBeNull();
  });
});
