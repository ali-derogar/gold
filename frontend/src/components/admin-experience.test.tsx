import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AdminShell } from './admin';
import { AdminProducts, AdminCoupons } from './admin-lists';
import { AdminCategories } from './admin/lists/categories';
import { Dashboard } from './admin/lists/dashboard';
import { ProductEditor } from './admin/product-editor';
import { AdminSettings } from './admin/settings';
import { SystemDashboard } from './admin/system-dashboard';
import { AdminInteraction, AdminFilters, useAdminQuery } from './admin-tools';
import { JalaliDate } from './jalali-date';
import { MediaPicker } from './admin-widgets';
import { Providers } from './providers';
import { addDays, fromJalali, iranLocal, iranToISO, jalaliParts, jalaliText } from '@/lib/jalali';
import type { Product } from '@/lib/types';

const navigation=vi.hoisted(()=>({params:'',push:vi.fn(),replace:vi.fn(),refresh:vi.fn()}));
vi.mock('next/navigation',()=>({usePathname:()=>'/admin/products',useSearchParams:()=>new URLSearchParams(navigation.params),useRouter:()=>navigation}));
vi.mock('next/link',()=>({default:({children,href,...props}:React.PropsWithChildren<{href:string}>)=><a href={href} {...props}>{children}</a>}));
const product:Product={id:'p1',name:'محصول قدیمی',sku:'ARCHIVE604',slug:'old',category_id:'c1',price:50000,compare_price:100000,images:[],description:'',active:false,featured:false};
const response=(body:unknown,status=200)=>Promise.resolve(new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}}));
const wrap=(content:React.ReactNode)=>render(<Providers>{content}</Providers>);
beforeEach(()=>{
  navigation.params='';navigation.push.mockReset();navigation.replace.mockReset();
  navigation.push.mockImplementation((url:string)=>{navigation.params=url.split('?')[1]||'';});
  navigation.replace.mockImplementation((url:string)=>{navigation.params=url.split('?')[1]||'';});
  localStorage.clear();sessionStorage.clear();
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks();});

describe('Iranian calendar',()=>{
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
      if(url.endsWith('/categories/tree'))return response([{id:'c1',name:'هودی',image:''}]);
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
  it('pages a PDF picker on the server and limits it to PDFs',async()=>{
    const fetcher=vi.fn((url:string)=>{
      if(url.includes('/admin/media?')){const p=new URL(url,'http://localhost').searchParams;expect(p.get('kind')).toBe('pdf');return response({items:[{id:'pdf'+p.get('page'),name:p.get('page')==='2'?'گزارش قدیمی':'گزارش جدید',type:'application/pdf',public:false,url:'/api/media/pdf/content',size:200}],total:30,page:Number(p.get('page')),pages:2});}return response([]);
    });vi.stubGlobal('fetch',fetcher);const user=userEvent.setup(),pick=vi.fn();wrap(<MediaPicker kind="pdf" onPick={pick} onClose={()=>{}}/>);
    await user.click(await screen.findByRole('button',{name:'بعدی'}));await user.click(await screen.findByRole('button',{name:/گزارش قدیمی/}));
    expect(pick).toHaveBeenCalledWith('/api/media/pdf/content',expect.objectContaining({id:'pdf2'}));expect(navigation.push).not.toHaveBeenCalled();
  });
});

describe('Admin draft and dialog behavior',()=>{
  it('displays and saves coupon and shipping amounts with their numeric values', async () => {
    const store = { name: 'گالری زرین', support_phone: '09120000000', shipping_fee: 85000, free_shipping_threshold: 0 };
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

  it('saves exact grams as milligrams, the unit price, and a zero stock quantity', async () => {
    const fetcher = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/admin/products/p1')) return response(init?.body ? JSON.parse(String(init.body)) : { ...product, revision: 1, compare_price: 0, weight_mg: 2200, karat: 18, stock: 5 });
      if (url.endsWith('/categories/tree')) return response([{ id: 'c1', name: 'انگشتر', image: '' }]);
      return response({}, 401);
    });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    wrap(<ProductEditor id="p1" />);
    const stock = await screen.findByLabelText<HTMLInputElement>('موجودی (قطعه)');
    const weight = screen.getByLabelText<HTMLInputElement>('وزن هر قطعه (گرم)');
    const price = screen.getByLabelText<HTMLInputElement>('قیمت هر قطعه (تومان)');
    await waitFor(() => expect(weight.value).toBe('2.2'));
    await user.clear(weight);
    await user.type(weight, '۲٫۳۴۵');
    expect(weight.value).toBe('۲٫۳۴۵');
    await user.clear(price);
    await user.type(price, '19000000');
    expect(price.value).toBe('19.000.000');
    await user.clear(stock);
    const submit = screen.getByRole('button', { name: 'ذخیره محصول' });
    await user.click(submit);
    expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
    await user.type(stock, '۰');
    expect(stock.value).toBe('0');
    await user.click(submit);
    await waitFor(() => {
      const put = fetcher.mock.calls.find(([, init]) => init?.method === 'PUT');
      expect(put).toBeDefined();
      expect(JSON.parse(String(put?.[1]?.body))).toMatchObject({ stock: 0, price: 19000000, weight_mg: 2345, karat: 18, revision: 1 });
    });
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
    const input=screen.getByLabelText('نام');fireEvent.invalid(input);expect(screen.getByText('این فیلد الزامی است.')).toBeTruthy();expect(input.getAttribute('aria-invalid')).toBe('true');fireEvent.input(input,{target:{value:'نام'}});expect(input.getAttribute('aria-invalid')).toBeNull();
  });
});

describe('Admin dashboard', () => {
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
      if(url.endsWith('/categories/tree'))return response([{id:'c1',name:'هودی',image:''}]);
      if(url.endsWith('/admin/products/p1')){
        if(options?.method==='PUT'){saved=JSON.parse(options.body as string);return new Promise<Response>(resolve=>{resolveSave=resolve;});}
        return response({...product,weight_mg:2200,karat:18,stock:3,revision:7,images:['/first.webp','/second.webp']});
      }return response([]);
    }));const user=userEvent.setup();wrap(<AdminShell section={['products','p1']}/>);
    await user.click((await screen.findAllByRole('button',{name:'انتقال تصویر به ابتدا'}))[1]);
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
