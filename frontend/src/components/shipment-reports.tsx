'use client';
import { useId, useRef, useState, type FormEvent } from 'react';
import { Download, FileText, Pencil, Plus, X } from 'lucide-react';

import { date } from '@/lib/types';
import { api } from '@/lib/api';
import { useStore } from './providers';
import { ErrorState, Loading, useLoad } from './ui';
import { AdminFilters, AdminResults, markAdminDraft, useAdminList, useAdminQuery } from './admin-tools';
import { MediaPicker } from './admin-widgets';
import { AdminStatusBadge } from './admin/status-badge';
import { PrivateMediaLink } from './admin/private-media-link';
import { JalaliDate } from './jalali-date';
import { iranToday } from '@/lib/jalali';

interface Report { id: string; title: string; date: string; media_id: string; published: boolean; url?: string }

function pdfFilename(title: string) {
  const name = title.trim().replace(/[\\/]/g, '-') || 'shipment-report';
  return name.toLowerCase().endsWith('.pdf') ? name : `${name}.pdf`;
}

export function ShipmentReports() {
  const { data, loading, error, refresh } = useLoad<Report[]>('/shipment-reports');
  if (loading) return <Loading label="دریافت گزارش‌های ارسال…" />;
  if (error) return <ErrorState message={error} retry={refresh} />;
  return <section className="shipment-report-list"><div className="section-head"><h2>گزارش‌های ارسال</h2></div>{data?.length ? <div className="shipment-report-grid">{data.map(report => <a key={report.id} href={report.url} target="_blank" rel="noreferrer"><FileText size={23} /><span><strong>{report.title}</strong><small>{date(report.date)}</small></span><Download size={18} /></a>)}</div> : <p className="muted">گزارش عمومی هنوز منتشر نشده است. کد اختصاصی مرسوله در جزئیات سفارش خودت نمایش داده می‌شود.</p>}</section>;
}

export function AdminShipmentReports() {
  const state=useAdminQuery('/admin/shipments',{sort:'newest'}), load=useAdminList<Report>('/admin/shipment-reports',state), {toast}=useStore();
  const [edit,setEdit]=useState<Report|null>(null),[busy,setBusy]=useState(false),[picker,setPicker]=useState(false),[error,setError]=useState(''),[filename,setFilename]=useState('');
  const titleId = useId();
  const editorForm = useRef<HTMLFormElement>(null);
  const closeEditor = () => { if (!busy) { setPicker(false); setEdit(null); } };
  const open=(report:Report)=>{setError('');setFilename('');setEdit(report);};
  const save=async(e:FormEvent)=>{e.preventDefault(); const submittedForm=e.currentTarget;if(!edit||busy)return;setBusy(true);setError('');try{await api('/admin/shipment-reports'+(edit.id?'/'+edit.id:''),{method:edit.id?'PUT':'POST',body:JSON.stringify(edit)});setEdit(null);load.refresh();submittedForm.dispatchEvent(new Event('admin:saved',{bubbles:true})); toast('گزارش ارسال ذخیره شد');}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
  return <><div className="admin-title"><div><h1>گزارش‌های ارسال</h1><p>گزارش PDF ارسال‌ها را در صفحه پیگیری منتشر کن.</p></div><button type="button" className="btn" onClick={()=>open({id:'',title:'',date:iranToday(),media_id:'',published:false})}><Plus size={16}/>گزارش جدید</button></div><div className="admin-card"><AdminFilters state={state} placeholder="جستجوی عنوان گزارش…" dateLabel="تاریخ ارسال" fields={[{key:'published',label:'وضعیت انتشار',options:{true:'منتشرشده',false:'پیش‌نویس'}}]} /><AdminResults load={load} state={state} empty="هنوز گزارشی ثبت نشده است.">{items=><div className="table-wrap" role="region" aria-label="جدول قابل پیمایش افقی" tabIndex={0}><table className="data-table"><thead><tr><th>عنوان</th><th>تاریخ ارسال</th><th>وضعیت</th><th>PDF</th><th>عملیات</th></tr></thead><tbody>{items.map(report=><tr key={report.id}><td>{report.title}</td><td>{date(report.date+'T12:00:00Z')}</td><td><AdminStatusBadge label={report.published ? 'منتشرشده' : 'پیش‌نویس'} tone={report.published ? 'success' : 'neutral'} /></td><td><PrivateMediaLink className="text-link" href={'/api/media/'+report.media_id+'/content'} filename={pdfFilename(report.title)}><Download size={15}/>دریافت PDF</PrivateMediaLink></td><td><button type="button" className="icon-button" aria-label="ویرایش گزارش" onClick={()=>open(report)}><Pencil size={15}/></button></td></tr>)}</tbody></table></div>}</AdminResults></div>
    {edit&&<div className="overlay"><form ref={editorForm} className="modal form-stack" role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={save}><fieldset className="admin-form-fields" disabled={busy}><div className="drawer-head"><h3 id={titleId}>گزارش ارسال</h3><button type="button" className="icon-button" aria-label="بستن" disabled={busy} onClick={closeEditor}><X/></button></div><label>عنوان<input required minLength={3} maxLength={120} value={edit.title} onChange={e=>setEdit({...edit,title:e.target.value})}/></label><JalaliDate label="تاریخ ارسال" required value={edit.date} onChange={date=>setEdit({...edit,date})}/><div><label>فایل PDF</label>{edit.media_id&&<PrivateMediaLink className="text-link" href={'/api/media/'+edit.media_id+'/content'} filename={pdfFilename(filename||edit.title)}>{filename||'دریافت PDF انتخاب‌شده'}<Download size={15}/></PrivateMediaLink>}<button type="button" className="btn outline small" onClick={()=>setPicker(true)}>{edit.media_id?'تغییر فایل PDF':'انتخاب یا بارگذاری PDF'}</button></div><label className="inline-check"><input type="checkbox" checked={edit.published} onChange={e=>setEdit({...edit,published:e.target.checked})}/>انتشار عمومی در صفحه پیگیری</label><div className="notice">فایل منتشرشده برای همه قابل دریافت است. گزارش عمومی را بدون شماره موبایل، آدرس و اطلاعات خصوصی مشتریان آماده کن. فایل پیش‌نویس فقط برای مدیر قابل دریافت است.</div>{error&&<p className="error-inline" role="alert">{error}</p>}<button type="submit" className="btn" disabled={busy||!edit.media_id}>{busy?'در حال ذخیره…':'ذخیره گزارش'}</button></fieldset></form></div>}
    {picker&&edit&&<MediaPicker kind="pdf" onClose={()=>setPicker(false)} onPick={(_, media) => {
      if (media.id !== edit.media_id) {
        setEdit({ ...edit, media_id: media.id });
        markAdminDraft(editorForm.current);
      }
      setFilename(media.name);
    }}/>}
  </>;
}
