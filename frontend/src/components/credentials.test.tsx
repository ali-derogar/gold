import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { User } from '@/lib/types';
import { Providers } from './providers';
import { Account, Login } from './customer';
import { AdminShell } from './admin';
import { CredentialsSettings } from './credentials';

vi.mock('next/link', () => ({ default: ({ children, href, ...props }: React.PropsWithChildren<{ href: string }>) => <a href={href} {...props}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/admin/account', useSearchParams: () => new URLSearchParams() }));
const customer: User = { id: 'u1', name: 'مشتری تست', phone: '09121112222', role: 'customer', phone_verified: true, has_password: false };
const response = (data: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }));
const wrap = (ui: React.ReactNode) => render(<Providers>{ui}</Providers>);
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Username and email login', () => {
  it.each(['zarrin.fan', 'fan@example.com'])('logs a customer in with %s and password without requesting an OTP', async identifier => {
    const user = userEvent.setup(), success = vi.fn(); let current: User | null = null;
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/auth/login')) { expect(JSON.parse(options?.body as string)).toEqual({ identifier, password: 'customer-password-123' }); current = { ...customer, username: 'zarrin.fan', email: 'fan@example.com', has_password: true }; return response(current); }
      if (url.endsWith('/me')) return current ? response(current) : response({}, 401);
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher); wrap(<Login onSuccess={success} />);
    await user.click(screen.getByRole('button', { name: 'ورود با رمز' }));
    await user.type(screen.getByLabelText('نام کاربری یا ایمیل'), identifier);
    await user.type(screen.getByLabelText('رمز عبور', { exact: true }), 'customer-password-123');
    expect((screen.getByLabelText('رمز عبور', { exact: true }) as HTMLInputElement).type).toBe('password');
    await user.click(screen.getByRole('button', { name: 'ورود با رمز عبور' }));
    await waitFor(() => expect(success).toHaveBeenCalledOnce());
    expect(fetcher.mock.calls.some(([url]) => url.endsWith('/auth/otp'))).toBe(false);
  });

  it('logs an administrator in through the admin endpoint and opens account credentials', async () => {
    const user = userEvent.setup(); let current: User | null = null;
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/auth/admin')) { expect(JSON.parse(options?.body as string)).toEqual({ identifier: 'manager@example.com', password: 'manager-password-123' }); current = { ...customer, id: 'admin', role: 'admin', email: 'manager@example.com', has_password: true }; return response(current); }
      if (url.endsWith('/me')) return current ? response(current) : response({}, 401);
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher); wrap(<AdminShell section={['account']} />);
    await user.type(await screen.findByLabelText('نام کاربری، ایمیل یا شماره موبایل مدیر'), 'manager@example.com');
    await user.type(screen.getByLabelText('رمز عبور', { exact: true }), 'manager-password-123');
    await user.click(screen.getByRole('button', { name: 'ورود به پنل' }));
    expect(await screen.findByRole('heading', { name: 'اطلاعات ورود مدیر' })).toBeTruthy();
    expect(screen.getByLabelText('رمز عبور فعلی')).toBeTruthy();
    expect(fetcher.mock.calls.some(([url]) => url.endsWith('/auth/login'))).toBe(false);
  });
});

describe('Account credentials', () => {
  it('lets an OTP customer enable password login in account settings and clears password fields', async () => {
    const user = userEvent.setup(); let current = { ...customer };
    const fetcher = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/me/credentials') && options?.method === 'PUT') {
        expect(JSON.parse(options.body as string)).toEqual({ username: 'zarrin.fan', email: 'fan@example.com', current_password: '', new_password: 'customer-password-123' });
        current = { ...current, username: 'zarrin.fan', email: 'fan@example.com', has_password: true };
        return response(current);
      }
      if (url.endsWith('/me')) return response(current);
      if (url.includes('/orders?')) return response({ items: [], total: 0, page: 1, pages: 1, counts: {} });
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher); wrap(<Account />);
    await user.click(await screen.findByRole('button', { name: 'اطلاعات حساب' }));
    await user.type(screen.getByLabelText('نام کاربری', { exact: true }), 'zarrin.fan');
    await user.type(screen.getByLabelText('ایمیل برای ورود'), 'fan@example.com');
    await user.type(screen.getByLabelText('رمز عبور جدید', { exact: true }), 'customer-password-123');
    await user.type(screen.getByLabelText('تکرار رمز عبور جدید'), 'customer-password-123');
    await user.click(screen.getByRole('button', { name: 'ذخیره اطلاعات ورود' }));
    expect(await screen.findByText('اطلاعات ورود ذخیره شد')).toBeTruthy();
    expect((screen.getByLabelText('رمز عبور جدید (اختیاری)') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('تکرار رمز عبور جدید') as HTMLInputElement).value).toBe('');
  });

  it('rejects mismatched password confirmation before writing account settings', async () => {
    const user = userEvent.setup();
    const fetcher = vi.fn((url: string) => url.endsWith('/me') ? response(customer) : response([]));
    vi.stubGlobal('fetch', fetcher); wrap(<CredentialsSettings />);
    await user.type(await screen.findByLabelText('نام کاربری', { exact: true }), 'zarrin.fan');
    await user.type(screen.getByLabelText('رمز عبور جدید', { exact: true }), 'customer-password-123');
    await user.type(screen.getByLabelText('تکرار رمز عبور جدید'), 'different-password-123');
    await user.click(screen.getByRole('button', { name: 'ذخیره اطلاعات ورود' }));
    expect(screen.getByRole('alert').textContent).toBe('تکرار رمز عبور یکسان نیست.');
    expect(fetcher.mock.calls.some(([url]) => url.endsWith('/me/credentials'))).toBe(false);
  });

  it('shows a current-password error without signing the customer out', async () => {
    const user = userEvent.setup(), unauthorized = vi.fn();
    window.addEventListener('zarrin:unauthorized', unauthorized);
    const fetcher = vi.fn((url: string) => url.endsWith('/me') ? response({ ...customer, username: 'zarrin.fan', has_password: true }) : url.endsWith('/me/credentials') ? response({ detail: 'رمز عبور فعلی نادرست است' }, 403) : response([]));
    vi.stubGlobal('fetch', fetcher); wrap(<CredentialsSettings />);
    await user.type(await screen.findByLabelText('رمز عبور فعلی'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'ذخیره اطلاعات ورود' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('رمز عبور فعلی نادرست است');
    expect(unauthorized).not.toHaveBeenCalled();
    window.removeEventListener('zarrin:unauthorized', unauthorized);
  });

  it('clears identifiers and unsaved passwords when the active account changes', async () => {
    const user = userEvent.setup(); let current: User = { ...customer, username: 'first.user', email: 'first@example.com', has_password: true };
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/me') ? response(current) : response([])));
    wrap(<CredentialsSettings />);
    await user.type(await screen.findByLabelText('رمز عبور فعلی'), 'private-password-123');
    current = { ...customer, id: 'u2', username: 'second.user', email: 'second@example.com', has_password: true };
    fireEvent.focus(window);
    await waitFor(() => expect((screen.getByLabelText('نام کاربری', { exact: true }) as HTMLInputElement).value).toBe('second.user'));
    expect((screen.getByLabelText('ایمیل برای ورود') as HTMLInputElement).value).toBe('second@example.com');
    expect((screen.getByLabelText('رمز عبور فعلی') as HTMLInputElement).value).toBe('');
  });

  it('clears the password reset draft when closed and can reuse the SMS after reopening', async () => {
    const user = userEvent.setup();
    const fetcher = vi.fn((url: string) => {
      if (url.endsWith('/me')) return response({ ...customer, username: 'zarrin.fan', has_password: true });
      if (url.endsWith('/auth/otp')) return response({ development_code: '123456', retry_after: 60 });
      return response([]);
    });
    vi.stubGlobal('fetch', fetcher);
    wrap(<CredentialsSettings />);

    const openReset = () => screen.findByRole('button', { name: /رمز فعلی را فراموش کرده‌اید/ });
    const fields = () => within(screen.getByRole('heading', { name: 'تغییر رمز با تأیید پیامکی' }).closest('form')!);
    await user.click(await openReset());
    await user.type(await fields().findByLabelText('کد پیامکی برای تغییر رمز'), '123456');
    await user.type(fields().getByLabelText('رمز عبور جدید', { exact: true }), 'private-password-123');
    await user.type(fields().getByLabelText('تکرار رمز عبور جدید'), 'private-password-123');
    await user.click(fields().getByRole('button', { name: 'بستن' }));
    await user.click(await openReset());

    expect(fields().getByLabelText<HTMLInputElement>('کد پیامکی برای تغییر رمز').value).toBe('');
    expect(fields().getByLabelText<HTMLInputElement>('رمز عبور جدید', { exact: true }).value).toBe('');
    expect(fields().getByLabelText<HTMLInputElement>('تکرار رمز عبور جدید').value).toBe('');
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/auth/otp'))).toHaveLength(1);
  });
});
