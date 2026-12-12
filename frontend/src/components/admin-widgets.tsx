'use client';
import { useId, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronLeft, File, ImageIcon, Upload, X } from 'lucide-react';
import { api } from '@/lib/api';
import { date, money, statuses, type Media, type Order } from '@/lib/types';
import { useStore } from './providers';
import { AdminFilters, AdminResults, markAdminDraft, useAdminList, useAdminQuery } from './admin-tools';

export function Title({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) { return <div className="admin-title"><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{children}</div>; }

export function Status({ status }: { status: string }) { return <span className={`status ${status}`}>{statuses[status] || status}</span>; }

export function Confirm({ title, text, onClose, onConfirm, busy }: { title: string; text: string; onClose: () => void; onConfirm: () => void; busy?: boolean }) {
  const titleId = useId();
  const close = () => { if (!busy) onClose(); };
  return <div className="overlay"><div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId}><div className="drawer-head"><h3 id={titleId}>{title}</h3><button type="button" className="icon-button" onClick={close} disabled={busy} aria-label="بستن"><X /></button></div><p>{text}</p><div className="form-actions"><button type="button" className="btn danger" onClick={onConfirm} disabled={busy}>تأیید</button><button type="button" className="btn outline" onClick={close} disabled={busy}>انصراف</button></div></div></div>;
}

export function OrdersTable({ orders, href = (path: string) => path }: { orders: Order[]; href?: (path: string) => string }) { return <div className="table-wrap" role="region" aria-label="جدول قابل پیمایش افقی" tabIndex={0}><table className="data-table"><thead><tr><th>شماره سفارش</th><th>مشتری</th><th>تاریخ</th><th>مبلغ</th><th>وضعیت</th><th /></tr></thead><tbody>{orders.map(o => <tr key={o.id}><td dir="ltr" style={{ textAlign: 'right' }}>{o.number}</td><td>{o.address.name}<br /><small className="muted">{o.phone}</small></td><td>{date(o.created_at)}</td><td>{money(o.total)} تومان</td><td><Status status={o.status} /></td><td><Link className="icon-button" href={href('/admin/orders/' + o.id)} aria-label="جزئیات سفارش"><ChevronLeft size={17} /></Link></td></tr>)}</tbody></table>{!orders.length && <p className="admin-note" style={{ textAlign: 'center', padding: 20 }}>سفارشی ثبت نشده است.</p>}</div>; }


export function ImageField({ label = 'تصویر', value, change }: { label?: string; value: string; change: (url: string) => void }) {
  const [picker, setPicker] = useState(false);
  return <div><label>{label}</label><div className="admin-images">{value && <div className="admin-image"><img src={value} alt={label} /><button type="button" aria-label="حذف تصویر" data-draft-change onClick={() => change('')}><X size={13} /></button></div>}<button className="btn outline small" type="button" onClick={() => setPicker(true)}><ImageIcon size={16} />انتخاب تصویر</button></div>{picker && <MediaPicker onPick={change} onClose={() => setPicker(false)} />}</div>;
}

export function MediaPicker({ onPick, onClose, kind = 'image' }: { onPick: (url: string, media: Media) => void; onClose: () => void; kind?: 'image' | 'video' | 'pdf' }) {
  const state = useAdminQuery('/admin/media', { kind, visibility: kind === 'pdf' ? '' : 'public' }, true), load = useAdminList<Media>('/admin/media', state);
  const { toast } = useStore(), [busy, setBusy] = useState(false);
  const titleId = useId();
  const close = () => { if (!busy) onClose(); };
  return <div className="overlay"><div className="modal wide" role="dialog" aria-modal="true" aria-labelledby={titleId}><div className="drawer-head"><h3 id={titleId}>{kind === 'video' ? 'انتخاب ویدیو' : kind === 'pdf' ? 'انتخاب PDF' : 'انتخاب تصویر'}</h3><button type="button" onClick={close} disabled={busy} className="icon-button" aria-label="بستن"><X /></button></div>
    <label className="upload-box"><Upload size={23} />{busy ? 'در حال بارگذاری…' : 'بارگذاری رسانه جدید'}<small>حداکثر ۲۰ مگابایت</small><input type="file" accept={kind === 'video' ? 'video/mp4,video/webm' : kind === 'pdf' ? 'application/pdf,.pdf' : 'image/*'} disabled={busy} onChange={async e => { const input = e.currentTarget, file = input.files?.[0]; if (!file) return; if (file.size > 20*1024*1024) { toast('حداکثر حجم فایل ۲۰ مگابایت است', true); input.value = ''; return; } setBusy(true); try { const form = new FormData(); form.append('file',file); const media = await api<Media>('/admin/media', { method:'POST', body:form }); if (kind === 'pdf' ? media.type !== 'application/pdf' : !media.type.startsWith(kind+'/')) throw new Error('نوع فایل با انتخابگر مطابقت ندارد'); onPick(media.url, media); markAdminDraft(); onClose(); } catch(e) { toast((e as Error).message,true); } finally { input.value = ''; setBusy(false); } }} /></label>
    <AdminFilters state={state} placeholder="جستجوی نام فایل…" dateLabel="تاریخ بارگذاری" /><AdminResults load={load} state={state} empty="هنوز فایل مناسبی بارگذاری نشده است.">{items => <div className="media-grid">{items.map(m => <button data-draft-change type="button" className="media-item" disabled={busy} key={m.id} onClick={() => { onPick(m.url,m); markAdminDraft(); onClose(); }}>{kind === 'image' ? <img src={m.url} alt="" /> : <div className="file-icon"><File size={30} /></div>}<p>{m.name}</p><small>{money(Math.ceil(m.size/1024))} KB</small></button>)}</div>}</AdminResults>
  </div></div>;
}
