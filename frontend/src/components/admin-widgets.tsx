'use client';
import { useId, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { Box as BoxIcon, ChevronLeft, File, ImageIcon, Upload, X } from 'lucide-react';
import { api } from '@/lib/api';
import { date, money, type Media, type Order } from '@/lib/types';
import { useStore } from './providers';
import { AdminFilters, AdminResults, markAdminDraft, useAdminList, useAdminQuery } from './admin-tools';
import type { AdminActivityItem } from './admin/activity';
import { AdminOrderStatus, AdminUnreadBadge } from './admin/status-badge';

export function Title({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) { return <div className="admin-title"><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{children}</div>; }

export function Confirm({ title, text, onClose, onConfirm, busy }: { title: string; text: string; onClose: () => void; onConfirm: () => void; busy?: boolean }) {
  const titleId = useId();
  const close = () => { if (!busy) onClose(); };
  return <div className="overlay"><div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId}><div className="drawer-head"><h3 id={titleId}>{title}</h3><button type="button" className="icon-button" onClick={close} disabled={busy} aria-label="بستن"><X /></button></div><p>{text}</p><div className="form-actions"><button type="button" className="btn danger" onClick={onConfirm} disabled={busy}>تأیید</button><button type="button" className="btn outline" onClick={close} disabled={busy}>انصراف</button></div></div></div>;
}

export function OrdersTable({ orders, href = (path: string) => path }: {
  orders: (Order & AdminActivityItem)[];
  href?: (path: string) => string;
}) {
  return (
    <div className="table-wrap" role="region" aria-label="جدول قابل پیمایش افقی" tabIndex={0}>
      <table className="data-table">
        <thead><tr><th>شماره سفارش</th><th>وضعیت</th><th>مشتری</th><th>تاریخ</th><th>مبلغ</th><th /></tr></thead>
        <tbody>{orders.map(order => (
          <tr key={order.id} data-unread={order.unread_version ? true : undefined}>
            <td dir="ltr" style={{ textAlign: 'right' }}>{order.number}</td>
            <td><div className="admin-status-group">
              <AdminOrderStatus status={order.status} />
              {order.unread_version && <AdminUnreadBadge label="دیده‌نشده" />}
            </div></td>
            <td>{order.address.name}<br /><small className="muted">{order.phone}</small></td>
            <td>{date(order.created_at)}</td>
            <td>{money(order.total)} تومان</td>
            <td><Link className="icon-button" href={href('/admin/orders/' + order.id)} aria-label="جزئیات سفارش"><ChevronLeft size={17} /></Link></td>
          </tr>
        ))}</tbody>
      </table>
      {!orders.length && <p className="admin-note" style={{ textAlign: 'center', padding: 20 }}>سفارشی ثبت نشده است.</p>}
    </div>
  );
}


export function ImageField({ label = 'تصویر', ratioHint, value, change }: {
  label?: string;
  ratioHint: string;
  value: string;
  change: (url: string) => void;
}) {
  const [picker, setPicker] = useState(false);
  const field = useRef<HTMLDivElement>(null);
  const ratioHintId = useId();
  return <div ref={field}>
    <label>{label}</label>
    <p className="image-ratio-hint" id={ratioHintId}>{ratioHint}</p>
    <div className="admin-images">
      {value && <div className="admin-image"><img src={value} alt={label} /><button type="button" aria-label="حذف تصویر" data-draft-change onClick={() => change('')}><X size={13} /></button></div>}
      <button className="btn outline small" type="button" aria-describedby={ratioHintId} onClick={() => setPicker(true)}><ImageIcon size={16} />انتخاب تصویر</button>
    </div>
    {picker && <MediaPicker ratioHint={ratioHint} onPick={(url) => {
      if (url === value) return;
      change(url);
      markAdminDraft(field.current);
    }} onClose={() => setPicker(false)} />}
  </div>;
}

export function ModelField({ label = 'مدل سه‌بعدی GLB', value, change }: {
  label?: string;
  value: string;
  change: (url: string) => void;
}) {
  const [picker, setPicker] = useState(false);
  const field = useRef<HTMLDivElement>(null);
  return <div ref={field}>
    <label>{label}</label>
    <p className="image-ratio-hint">فایل GLB نسخهٔ ۲، حداکثر ۲۰ مگابایت.</p>
    <div className="admin-images">
      {value && <div className="admin-model-file" aria-label="فایل مدل انتخاب‌شده">
        <span className="file-icon"><BoxIcon size={28} /></span>
        <button type="button" aria-label="حذف مدل سه‌بعدی" data-draft-change onClick={() => change('')}><X size={13} /></button>
        <small>فایل GLB انتخاب شده</small>
      </div>}
      <button className="btn outline small" type="button" onClick={() => setPicker(true)}>
        <BoxIcon size={16} />{value ? 'انتخاب فایل دیگر' : 'بارگذاری فایل GLB'}
      </button>
    </div>
    {picker && <MediaPicker kind="glb" onPick={(url) => {
      if (url === value) return;
      change(url);
      markAdminDraft(field.current);
    }} onClose={() => setPicker(false)} />}
  </div>;
}

type MediaPickerProps = {
  onPick: (url: string, media: Media) => void;
  onClose: () => void;
} & (
  | { kind?: 'image'; ratioHint: string }
  | { kind: 'video' | 'pdf' | 'glb'; ratioHint?: never }
);

export function MediaPicker({ onPick, onClose, kind = 'image', ratioHint }: MediaPickerProps) {
  const state = useAdminQuery('/admin/media', { kind, visibility: kind === 'pdf' ? '' : 'public' }, true),
    load = useAdminList<Media>('/admin/media', state);
  const { toast } = useStore(), [busy, setBusy] = useState(false);
  const titleId = useId();
  const ratioHintId = useId();
  const close = () => { if (!busy) onClose(); };
  const pick = (media: Media) => {
    onPick(media.url, media);
    onClose();
  };
  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      toast('حداکثر حجم فایل ۲۰ مگابایت است', true);
      input.value = '';
      return;
    }
    setBusy(true);
    try {
      const body = new FormData();
      body.append('file', file);
      const media = await api<Media>('/admin/media', { method: 'POST', body });
      if (kind === 'pdf' ? media.type !== 'application/pdf'
        : kind === 'glb' ? media.type !== 'model/gltf-binary'
        : !media.type.startsWith(kind + '/')) {
        throw new Error('نوع فایل با انتخابگر مطابقت ندارد');
      }
      pick(media);
    } catch (error) {
      toast((error as Error).message, true);
    } finally {
      input.value = '';
      setBusy(false);
    }
  };
  return <div className="overlay" data-admin-auxiliary>
    <div className="modal wide" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="drawer-head">
        <h3 id={titleId}>{kind === 'video' ? 'انتخاب ویدیو' : kind === 'pdf' ? 'انتخاب PDF' : kind === 'glb' ? 'انتخاب مدل GLB' : 'انتخاب تصویر'}</h3>
        <button type="button" onClick={close} disabled={busy} className="icon-button" aria-label="بستن"><X /></button>
      </div>
      <div>
        <label className="upload-box">
          <Upload size={23} />{busy ? 'در حال بارگذاری…' : 'بارگذاری رسانه جدید'}<small>حداکثر ۲۰ مگابایت</small>
          <input type="file" accept={kind === 'pdf' ? 'application/pdf,.pdf' : kind === 'glb' ? 'model/gltf-binary,.glb' : kind + '/*'} aria-describedby={ratioHint ? ratioHintId : undefined} disabled={busy} onChange={upload} />
        </label>
        {ratioHint && <p className="image-ratio-hint" id={ratioHintId}>{ratioHint}</p>}
      </div>
      <AdminFilters state={state} placeholder="جستجوی نام فایل…" dateLabel="تاریخ بارگذاری" />
      <AdminResults load={load} state={state} empty="هنوز فایل مناسبی بارگذاری نشده است.">
        {items => <div className="media-grid">{items.map(media => (
          <button type="button" className="media-item" disabled={busy} key={media.id} onClick={() => pick(media)}>
            {kind === 'image' ? <img src={media.url} alt="" /> : <div className="file-icon"><File size={30} /></div>}
            <p>{media.name}</p><small>{money(Math.ceil(media.size / 1024))} KB</small>
          </button>
        ))}</div>}
      </AdminResults>
    </div>
  </div>;
}
