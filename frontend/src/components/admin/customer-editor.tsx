'use client';
import { AddressFields } from '@/components/customer/address-fields';
import { useStore } from '@/components/providers';
import { api } from '@/lib/api';
import { normalizeMobile, type Address, type User } from '@/lib/types';
import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { AdminActivityItem } from './activity';

export type AdminCustomer = Pick<User, 'name' | 'phone' | 'email' | 'username' | 'addresses' | 'default_address_id'> &
  AdminActivityItem & { created_at?: string };

const profileFields = ['name', 'phone', 'email', 'username'] as const;

export function CustomerEditor({ customer, address, onClose, onSaved }: {
  customer: AdminCustomer;
  address?: Address;
  onClose: () => void;
  onSaved: (customer: AdminCustomer) => void;
}) {
  const titleId = useId();
  const { toast } = useStore();
  const [draftAddress, setDraftAddress] = useState(address);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (request.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const endpoint = `/admin/customers/${encodeURIComponent(customer.id)}`;
      let updated: AdminCustomer;
      if (draftAddress?.id) {
        const saved = await api<Address>(`${endpoint}/addresses/${encodeURIComponent(draftAddress.id)}`, {
          method: 'PUT', body: JSON.stringify(draftAddress), signal: controller.signal,
        });
        updated = { ...customer, addresses: customer.addresses?.map((item) => item.id === saved.id ? saved : item) };
      } else {
        const patch: Partial<Record<(typeof profileFields)[number], string>> = {};
        for (const field of profileFields) {
          const value = String(fields.get(field) ?? '').trim();
          const normalized = field === 'phone' ? normalizeMobile(value) : value;
          if (normalized !== (customer[field] ?? '')) patch[field] = normalized;
        }
        if (Object.keys(patch).length === 0) {
          form.dispatchEvent(new Event('admin:saved', { bubbles: true }));
          onClose();
          return;
        }
        updated = await api<AdminCustomer>(endpoint, {
          method: 'PATCH', body: JSON.stringify(patch), signal: controller.signal,
        });
      }
      if (controller.signal.aborted) return;
      form.dispatchEvent(new Event('admin:saved', { bubbles: true }));
      onSaved(updated);
      toast(draftAddress ? 'آدرس مشتری ذخیره شد' : 'اطلاعات مشتری ذخیره شد');
    } catch (error) {
      if (!controller.signal.aborted) setError((error as Error).message);
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  return (
    <div className="overlay">
      <form className="modal form-stack" role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={submit}>
        <fieldset className="admin-form-fields" disabled={busy}>
          <div className="drawer-head">
            <h3 id={titleId}>{address ? 'ویرایش آدرس مشتری' : 'ویرایش اطلاعات مشتری'}</h3>
            <button type="button" className="icon-button" aria-label="بستن" disabled={busy} onClick={onClose}>
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          {draftAddress ? <AddressFields value={draftAddress} onChange={setDraftAddress} /> : (
            <>
              <div className="form-grid">
                <label>
                  نام مشتری
                  <input name="name" defaultValue={customer.name} minLength={2} maxLength={100} required={!!customer.name} />
                </label>
                <label>
                  شماره موبایل
                  <input name="phone" type="tel" dir="ltr" defaultValue={customer.phone} maxLength={32} required />
                </label>
                <label>
                  ایمیل
                  <input name="email" type="email" dir="ltr" defaultValue={customer.email} maxLength={254} />
                </label>
                <label>
                  نام کاربری
                  <input name="username" dir="ltr" defaultValue={customer.username} maxLength={32} />
                </label>
              </div>
              <small className="muted">
                با تغییر شماره موبایل، ایمیل یا نام کاربری، مشتری باید دوباره وارد شود.
                شمارهٔ جدید با کد پیامکی تأیید می‌شود.
              </small>
            </>
          )}
          {error && <p className="error-inline" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="submit" className="btn">{busy ? 'در حال ذخیره…' : 'ذخیره تغییرات'}</button>
            <button type="button" className="btn outline" onClick={onClose}>انصراف</button>
          </div>
        </fieldset>
      </form>
    </div>
  );
}
