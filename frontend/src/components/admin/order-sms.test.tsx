import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { Providers } from '@/components/providers';
import { AdminShell } from './shell';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/admin/order-sms',
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function warnsBeforeLeaving() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

it('keeps OTP shared and saves customer and admin SMS settings independently', async () => {
  const initial = {
    admin_phones: [],
    provider: 'farazsms',
    otp_variable: 'verification_code',
    events: {
      paid: { customer: true, admin: true },
      processing: { customer: true, admin: true },
      shipped: { customer: true, admin: true },
      delivered: { customer: true, admin: true },
    },
    patterns: {
      otp: { code: null },
      paid: { code: 'approved-paid-pattern', include_recipient_name: true, admin_code: null },
      processing: { code: null, include_recipient_name: true, admin_code: null },
      shipped: { code: 'approved-shipping-pattern', include_recipient_name: true, admin_code: 'manager-shipping-pattern' },
      delivered: { code: null, include_recipient_name: true, admin_code: null },
    },
  };
  let stored = initial;
  const fetcher = vi.fn((url: string, options?: RequestInit) => {
    if (url === '/api/me') {
      return Promise.resolve(new Response(JSON.stringify({ id: 'manager', name: 'مدیر', phone: '09120000000', role: 'admin' })));
    }
    if (url === '/api/me/wishlist') return Promise.resolve(new Response('[]'));
    if (options?.method === 'PUT') stored = { ...stored, ...JSON.parse(options.body as string) };
    return Promise.resolve(new Response(JSON.stringify(stored)));
  });
  vi.stubGlobal('fetch', fetcher);
  const user = userEvent.setup();
  const writeText = vi.spyOn(navigator.clipboard, 'writeText');
  const page = render(<Providers><AdminShell section={['order-sms']} /></Providers>);
  const nav = await screen.findByRole('link', { name: 'تنظیمات پیامک' });
  expect(nav.getAttribute('href')).toBe('/admin/order-sms');
  expect(nav.getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('heading', { level: 1, name: 'تنظیمات پیامک' })).toBeTruthy();
  const sectionNames = {
    shared: 'تنظیمات مشترک',
    customer: 'پیامک‌های مشتری',
    admin: 'پیامک‌های مدیر',
  };
  const section = (name: keyof typeof sectionNames) => within(screen.getByRole('region', { name: sectionNames[name] }));
  await screen.findByRole('region', { name: sectionNames.admin });
  const shippedAdmin = section('admin').getByRole<HTMLInputElement>('checkbox', { name: 'ارسال مرسوله برای مدیر' });
  expect(shippedAdmin.checked).toBe(true);
  expect(section('customer').queryByRole('checkbox', { name: 'ارسال مرسوله برای مدیر' })).toBeNull();
  expect(section('customer').queryByRole('checkbox', { name: /ارسال نام گیرنده/ })).toBeNull();
  expect(section('customer').getByText('نام گیرنده همیشه از آدرس ارسال سفارش به پترن مشتری فرستاده می‌شود.')).toBeTruthy();
  expect(section('admin').queryByRole('checkbox', { name: 'ارسال مرسوله برای مشتری' })).toBeNull();
  expect(section('shared').getByRole('group', { name: 'ورود پیامکی' })).toBe(screen.getByRole('group', { name: 'ورود پیامکی' }));
  expect(section('admin').getByText('اگر کد پترن مدیر خالی باشد، پترن مشتری برای همان مرحله استفاده می‌شود.')).toBeTruthy();
  const patternTexts = {
    'ورود پیامکی': 'زرین | کد ورود شما %verification_code% است.',
    'پرداخت موفق': 'زرین | %recipient_name% عزیز،\nپرداخت %amount% تومان برای سفارش %order_number% تأیید شد.\nممنون که از ما خرید کردی!',
    'آماده‌سازی': 'زرین | %recipient_name% عزیز،\nداریم سفارش %order_number% رو برات آماده می‌کنیم.',
    'ارسال مرسوله': 'زرین | %recipient_name% عزیز،\nسفارش %order_number% در راهه!\nکد رهگیری %tracking_code%',
    'تحویل': 'زرین | %recipient_name% عزیز،\nسفارش %order_number% تحویل شد.\nامیدواریم از خریدت لذت ببری!',
  };
  for (const [label, text] of Object.entries(patternTexts)) {
    const otp = label === 'ورود پیامکی';
    const group = within(section(otp ? 'shared' : 'customer').getByRole('group', { name: label }));
    expect(group.getByText(otp ? 'متن پیشنهادی پترن' : 'متن پیشنهادی مشتری')).toBeTruthy();
    expect(group.getByText(text, { collapseWhitespace: false })).toBeTruthy();
    await user.click(group.getByRole('button', { name: `کپی متن پترن ${label}${otp ? '' : ' مشتری'}` }));
    expect(writeText).toHaveBeenLastCalledWith(text);
    const variableNames = [...text.matchAll(/%(\w+)%/g)].map(([, variable]) => variable);
    const displayedNames = group.getAllByRole('term').slice(2).map((term) => term.textContent);
    expect(displayedNames.sort()).toEqual(variableNames.sort());
    if (otp) {
      expect(group.getByText('verification_code').closest('dt')?.nextElementSibling?.textContent).toBe('رشته، ۶ کاراکتر (کد ۶ رقمی)');
    }
  }
  const shippingGroup = within(section('admin').getByRole('group', { name: 'ارسال مرسوله' }));
  expect(shippingGroup.getByText('متن پیشنهادی مدیر')).toBeTruthy();
  for (const [variable, length] of Object.entries({
    recipient_name: 'حداکثر ۱۰۰ کاراکتر',
    order_number: '۱۴ کاراکتر در سفارش‌های جدید',
    amount: 'حداکثر ۱۶ رقم',
    customer_phone: 'حداکثر ۱۱ کاراکتر',
    item_count: 'حداکثر ۱۲ رقم',
    tracking_code: 'حداکثر ۱۰۰ کاراکتر',
  })) {
    expect(shippingGroup.getByText(variable).closest('dt')?.nextElementSibling?.textContent).toBe(`رشته، ${length}`);
  }
  await user.click(shippingGroup.getByRole('button', { name: 'کپی متن پترن ارسال مرسوله مدیر' }));
  expect(writeText).toHaveBeenLastCalledWith(
    'زرین | سفارش %order_number% ارسال شد. گیرنده %recipient_name%، موبایل مشتری %customer_phone%، تعداد کالا %item_count%، مبلغ %amount% تومان. کد رهگیری %tracking_code%.',
  );
  expect(fetcher.mock.calls.some(([, options]) => options?.method === 'PUT')).toBe(false);
  expect(section('customer').getAllByRole('textbox')).toHaveLength(4);
  expect(section('admin').getAllByRole('textbox', { name: 'کد پترن مدیر' })).toHaveLength(4);
  expect(section('admin').queryByRole('textbox', { name: 'کد پترن مشتری' })).toBeNull();
  expect(section('customer').queryByLabelText('شماره موبایل اعلان‌های مدیر')).toBeNull();
  const patternCodeLabels = { shared: 'کد پترن فراز', customer: 'کد پترن مشتری', admin: 'کد پترن مدیر' };
  const patternCodeInput = (group: string, audience: keyof typeof sectionNames = 'customer') =>
    within(section(audience).getByRole('group', { name: group })).getByRole<HTMLInputElement>('textbox', { name: patternCodeLabels[audience] });
  const shipping = patternCodeInput('ارسال مرسوله');
  expect(shipping.value).toBe('approved-shipping-pattern');
  expect(patternCodeInput('ارسال مرسوله', 'admin').value).toBe('manager-shipping-pattern');
  expect(patternCodeInput('تحویل').value).toBe('');
  await user.clear(shipping);
  await user.type(patternCodeInput('ورود پیامکی', 'shared'), 'approved-otp-pattern');
  await user.type(patternCodeInput('تحویل'), 'approved-delivery-pattern');
  await user.type(patternCodeInput('تحویل', 'admin'), 'manager-delivery-pattern');
  const phoneInput = section('admin').getByLabelText('شماره موبایل اعلان‌های مدیر');
  const addPhone = section('admin').getByRole('button', { name: 'افزودن شماره' });
  await user.type(phoneInput, '123');
  await user.click(addPhone);
  expect(section('admin').getByRole('alert').textContent).toBe('شماره موبایل معتبر نیست.');
  await user.clear(phoneInput);
  await user.type(phoneInput, '۰۹۱۲۱۲۳۴۵۶۷');
  await user.click(addPhone);
  await user.type(phoneInput, '+989121234567{Enter}');
  expect(section('admin').getAllByRole('listitem')).toHaveLength(1);
  await user.type(phoneInput, '09351112223');
  await user.click(shippedAdmin);
  expect(warnsBeforeLeaving()).toBe(true);
  await user.click(screen.getByRole('button', { name: 'ذخیره تنظیمات پیامک' }));
  expect(await screen.findByText('تنظیمات پیامک ذخیره شد.')).toBeTruthy();
  expect(warnsBeforeLeaving()).toBe(false);
  const update = fetcher.mock.calls.find(([url, options]) => url === '/api/admin/order-sms' && options?.method === 'PUT');
  expect(JSON.parse(update?.[1]?.body as string)).toEqual({
    admin_phones: ['09121234567', '09351112223'],
    events: { ...initial.events, shipped: { customer: true, admin: false } },
    patterns: {
      ...initial.patterns,
      otp: { code: 'approved-otp-pattern' },
      shipped: { code: '', include_recipient_name: true, admin_code: 'manager-shipping-pattern' },
      delivered: { code: 'approved-delivery-pattern', include_recipient_name: true, admin_code: 'manager-delivery-pattern' },
    },
  });
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'ارسال مرسوله برای مشتری' }).checked).toBe(true);
  page.unmount();
  render(<Providers><AdminShell section={['order-sms']} /></Providers>);
  await screen.findByRole('group', { name: 'ورود پیامکی' });
  expect(patternCodeInput('ورود پیامکی', 'shared').value).toBe('approved-otp-pattern');
  expect(patternCodeInput('ارسال مرسوله').value).toBe('');
  expect(patternCodeInput('تحویل').value).toBe('approved-delivery-pattern');
  expect(patternCodeInput('تحویل', 'admin').value).toBe('manager-delivery-pattern');
  const phoneList = within(section('admin').getByRole('list', { name: 'شماره‌های دریافت‌کننده اعلان مدیر' }));
  expect(phoneList.getAllByRole('listitem')).toHaveLength(2);
  await user.click(phoneList.getByRole('button', { name: 'حذف شماره 09121234567' }));
  expect(warnsBeforeLeaving()).toBe(true);
  await user.click(screen.getByRole('button', { name: 'ذخیره تنظیمات پیامک' }));
  expect(await screen.findByText('تنظیمات پیامک ذخیره شد.')).toBeTruthy();
  expect(warnsBeforeLeaving()).toBe(false);
  expect(stored.admin_phones).toEqual(['09351112223']);
}, 15_000);
