'use client';
import { useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, FileText, ImageIcon, Pencil, Plus, Trash2, TrendingUp, Users } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import type { AboutSection, ContactMessage } from '@/lib/types';
import { date, digits, money } from '@/lib/types';
import { useStore } from './providers';
import { AdminFilters, AdminResults, useAdminList, useAdminQuery } from './admin-tools';
import { Confirm, ImageField, Title } from './admin-widgets';
import { ErrorState, Loading, useLoad } from './ui';
import { AdminActivityRefresh, useMarkAdminActivityOnView, type AdminActivityItem } from './admin/activity';
import { AdminStatusBadge, AdminUnreadBadge, contactStatusLabels as messageStatuses, contactStatusTones } from './admin/status-badge';

const sectionTypes = { text: 'متن', image: 'تصویر', team_members: 'تیم', statistics: 'آمار زنده' };
const blankSection = (type: AboutSection['type'] = 'text'): AboutSection => ({
  id: '', type, label: '', is_active: true, sort_order: 0, created_at: '', updated_at: '',
  config: { title: '', body: '', image_url: '', caption: '', members: [] },
});

export function AdminAbout() {
  const load = useLoad<AboutSection[]>('/admin/about/sections');
  const { toast } = useStore();
  const [edit, setEdit] = useState<AboutSection | null>(null), [remove, setRemove] = useState<AboutSection | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const rows = load.data || [];
  const open = (section: AboutSection) => { setError(''); setEdit({ ...section, config: { ...blankSection(section.type).config, ...section.config, members: section.config.members || [] } }); };
  const reorder = async (index: number, delta: number) => {
    const target = index + delta;
    if (busy || target < 0 || target >= rows.length) return;
    const ids = rows.map(section => section.id); [ids[index], ids[target]] = [ids[target], ids[index]];
    setBusy(true);
    try { await api('/admin/about/sections/reorder', { method: 'PUT', body: JSON.stringify({ ordered_ids: ids }) }); load.refresh(); toast('ترتیب بخش‌ها ذخیره شد'); }
    catch (e) { toast((e as Error).message, true); }
    finally { setBusy(false); }
  };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const submittedForm = event.currentTarget;
    if (!edit || busy) return;
    setBusy(true); setError('');
    try {
      const body = { type: edit.type, label: edit.label, is_active: edit.is_active, config: edit.config };
      await api('/admin/about/sections' + (edit.id ? '/' + edit.id : ''), { method: edit.id ? 'PUT' : 'POST', body: JSON.stringify(body) });
      load.refresh(); setEdit(null); submittedForm.dispatchEvent(new Event('admin:saved', { bubbles: true })); toast('بخش درباره ما ذخیره شد');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const toggle = async (section: AboutSection) => {
    if (busy) return;
    setBusy(true);
    try { await api('/admin/about/sections/' + section.id, { method: 'PUT', body: JSON.stringify({ type: section.type, label: section.label, is_active: !section.is_active, config: section.config }) }); load.refresh(); }
    catch (e) { toast((e as Error).message, true); }
    finally { setBusy(false); }
  };
  const setFooterVisibility = async (section: AboutSection, showInFooter: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const updated = await api<AboutSection>(`/admin/about/sections/${section.id}/footer`, {
        method: 'PATCH', body: JSON.stringify({ show_in_footer: showInFooter }),
      });
      load.setData(sections => sections?.map(row => row.id === updated.id ? updated : row));
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const deleteSection = async () => {
    if (!remove || busy) return;
    setBusy(true);
    try { await api('/admin/about/sections/' + remove.id, { method: 'DELETE' }); load.refresh(); setRemove(null); toast('بخش حذف شد'); }
    catch (e) { toast((e as Error).message, true); }
    finally { setBusy(false); }
  };
  return <>
    <Title title="محتوای درباره ما" subtitle="بخش‌های متنی، تصویری، معرفی تیم و آمار را بساز و ترتیب نمایش را تنظیم کن."><button className="btn" type="button" onClick={() => open(blankSection())}><Plus size={16} />افزودن بخش</button></Title>
    {load.loading ? <Loading /> : load.error ? <ErrorState message={load.error} retry={load.refresh} /> : rows.length ? (
      <div className="about-admin-list">
        {rows.map((section, index) => {
          const title = section.label || section.config.title || sectionTypes[section.type];
          return <article className="admin-card about-admin-row" key={section.id}>
            <span className="about-admin-icon">{section.type === 'text' ? <FileText /> : section.type === 'image' ? <ImageIcon /> : section.type === 'team_members' ? <Users /> : <TrendingUp />}</span>
            <div className="about-admin-copy">
              <strong>{title}</strong>
              <small>{sectionTypes[section.type]}{section.config.title && section.label ? ' · ' + section.config.title : ''}</small>
              <AdminStatusBadge label={section.is_active ? 'نمایش در سایت' : 'پنهان'} tone={section.is_active ? 'success' : 'neutral'} />
            </div>
            <div className="table-actions">
              <label className="inline-check about-footer-option">
                <input type="checkbox" aria-label={'نمایش در فوتر برای ' + title} disabled={busy}
                  checked={section.show_in_footer === true} onChange={event => void setFooterVisibility(section, event.target.checked)} />
                نمایش در فوتر
              </label>
              <button className="icon-button" type="button" aria-label="انتقال بخش به بالا" disabled={busy || index === 0} onClick={() => void reorder(index, -1)}><ArrowUp size={15} /></button>
              <button className="icon-button" type="button" aria-label="انتقال بخش به پایین" disabled={busy || index === rows.length - 1} onClick={() => void reorder(index, 1)}><ArrowDown size={15} /></button>
              <button className="icon-button" type="button" aria-label={section.is_active ? 'پنهان کردن بخش' : 'نمایش بخش'} disabled={busy} onClick={() => void toggle(section)}>{section.is_active ? 'پنهان' : 'نمایش'}</button>
              <button className="icon-button" type="button" aria-label={'ویرایش ' + section.label} onClick={() => open(section)}><Pencil size={15} /></button>
              <button className="icon-button" type="button" aria-label={'حذف ' + section.label} onClick={() => setRemove(section)}><Trash2 size={15} /></button>
            </div>
          </article>;
        })}
      </div>
    ) : <div className="admin-card admin-empty"><h3>هنوز محتوایی ثبت نشده است</h3><button className="btn outline small" type="button" onClick={() => open(blankSection())}>ساخت اولین بخش</button></div>}
    {edit && <div className="overlay"><form className="modal wide form-stack" onSubmit={save}><fieldset className="admin-form-fields" disabled={busy}><div className="drawer-head"><h3>{edit.id ? 'ویرایش بخش' : 'بخش جدید درباره ما'}</h3><button type="button" className="icon-button" aria-label="بستن" disabled={busy} onClick={() => setEdit(null)}>×</button></div><div className="form-grid"><label>نوع بخش<select value={edit.type} onChange={event => setEdit({ ...edit, type: event.target.value as AboutSection['type'] })}>{Object.entries(sectionTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label>عنوان در مدیریت<input maxLength={120} value={edit.label} onChange={event => setEdit({ ...edit, label: event.target.value })} placeholder="اختیاری؛ برای شناسایی در پنل" /></label></div>
      <label>عنوان نمایشی<input maxLength={150} value={edit.config.title} onChange={event => setEdit({ ...edit, config: { ...edit.config, title: event.target.value } })} /></label>
      {edit.type === 'text' && <label>متن<textarea required maxLength={10000} rows={8} value={edit.config.body} onChange={event => setEdit({ ...edit, config: { ...edit.config, body: event.target.value } })} /></label>}
      {edit.type === 'image' && <>
        <ImageField
          ratioHint="تصویر افقی با نسبت پیشنهادی ۱۶:۹، مثلاً ۱۲۸۰ در ۷۲۰ پیکسل."
          value={edit.config.image_url}
          change={image_url => setEdit({ ...edit, config: { ...edit.config, image_url } })}
        />
        <label>زیرنویس تصویر<input maxLength={300} value={edit.config.caption} onChange={event => setEdit({ ...edit, config: { ...edit.config, caption: event.target.value } })} /></label>
      </>}
      {edit.type === 'statistics' && <div className="notice"><TrendingUp size={17} />آمار محصولات فعال، دسته‌بندی‌ها و سفارش‌های ارسال‌شده به‌صورت خودکار از داده‌های فروشگاه نمایش داده می‌شود.</div>}
      {edit.type === 'team_members' && <div className="about-member-editor"><div className="section-head"><h4>اعضای تیم</h4><button className="btn outline small" type="button" data-draft-change onClick={() => setEdit({ ...edit, config: { ...edit.config, members: [...edit.config.members, { name: '', role: '', bio: '', image_url: '' }] } })}><Plus size={14} />افزودن عضو</button></div>{edit.config.members.map((member, index) => <div className="panel" key={index}><div className="form-grid"><label>نام<input required maxLength={120} value={member.name} onChange={event => { const members = [...edit.config.members]; members[index] = { ...member, name: event.target.value }; setEdit({ ...edit, config: { ...edit.config, members } }); }} /></label><label>سمت<input maxLength={120} value={member.role} onChange={event => { const members = [...edit.config.members]; members[index] = { ...member, role: event.target.value }; setEdit({ ...edit, config: { ...edit.config, members } }); }} /></label><label className="span-2">معرفی کوتاه<textarea maxLength={500} value={member.bio} onChange={event => { const members = [...edit.config.members]; members[index] = { ...member, bio: event.target.value }; setEdit({ ...edit, config: { ...edit.config, members } }); }} /></label>
        <div className="span-2">
          <ImageField
            label="تصویر عضو"
            ratioHint="عکس مربعی با نسبت ۱:۱، مثلاً ۶۰۰ در ۶۰۰ پیکسل. چهره در مرکز عکس باشد."
            value={member.image_url}
            change={image_url => { const members = [...edit.config.members]; members[index] = { ...member, image_url }; setEdit({ ...edit, config: { ...edit.config, members } }); }}
          />
        </div>
      </div><button className="btn outline small" type="button" data-draft-change onClick={() => setEdit({ ...edit, config: { ...edit.config, members: edit.config.members.filter((_, i) => i !== index) } })}><Trash2 size={14} />حذف عضو</button></div>)}</div>}
      <label className="inline-check"><input type="checkbox" checked={edit.is_active} onChange={event => setEdit({ ...edit, is_active: event.target.checked })} />نمایش این بخش در سایت</label>{error && <p className="error-inline" role="alert">{error}</p>}<div className="form-actions"><button className="btn" disabled={busy}>{busy ? 'در حال ذخیره…' : 'ذخیره بخش'}</button><button className="btn outline" type="button" disabled={busy} onClick={() => setEdit(null)}>انصراف</button></div></fieldset></form></div>}
    {remove && <Confirm title="حذف بخش درباره ما" text={`«${remove.label || remove.config.title || sectionTypes[remove.type]}» حذف شود؟`} onClose={() => setRemove(null)} onConfirm={() => void deleteSection()} busy={busy} />}
  </>;
}

function ContactStatus({ status }: { status: ContactMessage['status'] }) {
  return <AdminStatusBadge tone={contactStatusTones[status]} label={messageStatuses[status]} />;
}

export function AdminContactMessages() {
  const state = useAdminQuery('/admin/contact-messages', { sort: 'newest', status: '' });
  const load = useAdminList<ContactMessage & AdminActivityItem>('/admin/contact-messages', state, 'message');
  const selected = state.values.message || '', detail = useLoad<ContactMessage & AdminActivityItem>(selected ? '/admin/contact-messages/' + selected : null);
  const refreshActivity = useContext(AdminActivityRefresh);
  useMarkAdminActivityOnView('contact-messages', detail.error || detail.loading ? undefined : detail.data, load.refresh);
  const { toast } = useStore();
  const [status, setStatus] = useState<ContactMessage['status']>('new'), [note, setNote] = useState('');
  const [busy, setBusy] = useState(false), [remove, setRemove] = useState<string | null>(null);
  const [conflict, setConflict] = useState('');
  const selection = useRef({ id: selected, page: state.values.page });
  selection.current = { id: selected, page: state.values.page };
  useEffect(() => { if (detail.data) { setStatus(detail.data.status); setNote(detail.data.admin_note || ''); } }, [detail.data]);
  useEffect(() => {
    setRemove(null);
    setConflict('');
  }, [selected]);
  const selectMessage = (id: string) => {
    if (!busy && id !== selected) state.update({ message: id, page: state.values.page });
  };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const message = detail.data;
    if (!message || busy || conflict) return;
    setBusy(true);
    try {
      const updated = await api<ContactMessage & AdminActivityItem>('/admin/contact-messages/' + message.id, {
        method: 'PATCH', body: JSON.stringify({ status, admin_note: note, revision: message.revision ?? 0 }),
      });
      detail.setData(updated);
      load.refresh();
      form.dispatchEvent(new Event('admin:saved', { bubbles: true }));
      toast('وضعیت پیام ذخیره شد');
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && selection.current.id === message.id) {
        setConflict(error.message);
        load.refresh();
      } else {
        toast((error as Error).message, true);
      }
    } finally {
      setBusy(false);
    }
  };
  const deleteMessage = async () => {
    if (!remove || remove !== selected || busy) return;
    setBusy(true);
    try {
      await api('/admin/contact-messages/' + remove, { method: 'DELETE' });
      setRemove(null);
      if (selection.current.id === remove) state.update({ message: '', page: selection.current.page });
      load.refresh();
      refreshActivity();
      toast('پیام حذف شد');
    }
    catch (e) { toast((e as Error).message, true); }
    finally { setBusy(false); }
  };
  const phoneNumber = detail.data?.phone ? digits(detail.data.phone).replace(/[^+\d]/g, '') : '';
  const phoneHref = /\d/.test(phoneNumber) ? phoneNumber : '';
  const message = !detail.loading && !detail.error ? detail.data : undefined;
  return <><Title title="پیام‌های تماس" subtitle="پیام‌های فرم تماس فروشگاه را بررسی و وضعیت یا یادداشت داخلی آن‌ها را ثبت کن." />
    <div className="admin-card">
      <AdminFilters state={state} placeholder="نام، ایمیل، تلفن یا متن پیام…" fields={[{ key: 'status', label: 'وضعیت پیام', options: messageStatuses }]} />
      <AdminResults load={load} state={state} empty="هنوز پیامی دریافت نشده است." keepResultsOnRefresh>
        {items => (
          <div className="table-wrap" role="region" aria-label="جدول قابل پیمایش افقی" tabIndex={0}>
            <table className="data-table admin-contact-table">
              <thead><tr><th>موضوع</th><th>وضعیت</th><th>فرستنده</th><th>تاریخ</th><th /></tr></thead>
              <tbody>{items.map(message => (
                <tr key={message.id} className={selected === message.id ? 'selected-row' : ''} data-unread={message.unread_version ? true : undefined}>
                  <td><span className="contact-message-subject">{message.subject || 'بدون موضوع'}</span><small className="muted contact-message-preview">{message.message}</small></td>
                  <td><div className="admin-status-group">
                    {message.unread_version && <AdminUnreadBadge />}
                    <ContactStatus status={message.status} />
                  </div></td>
                  <td><strong>{message.name}</strong><small className="muted" dir="ltr">{message.email || message.phone}</small></td>
                  <td>{date(message.created_at)}</td>
                  <td><button type="button" className="btn outline small" aria-expanded={selected === message.id} disabled={busy} data-discard-draft={selected !== message.id ? true : undefined} onClick={() => selectMessage(message.id)}>مشاهده</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </AdminResults>
    </div>
    {selected && (
      <div className="contact-message-detail">
        <section className="admin-card">
          <div className="section-head">
            <div>
              <h2>{message ? message.subject || 'بدون موضوع' : 'جزئیات پیام'}</h2>
              {message && <ContactStatus status={message.status} />}
            </div>
            <button className="icon-button" type="button" aria-label="بستن پیام" data-discard-draft disabled={busy} onClick={() => selectMessage('')}>×</button>
          </div>
          {detail.loading ? <Loading /> : message ? <>
            <p><strong>{message.name}</strong> · {date(message.created_at)}</p>
            <p className="contact-message-body">{message.message}</p>
            <div className="contact-message-links">
              {message.email && <a href={'mailto:' + message.email} dir="ltr">{message.email}</a>}
              {phoneHref && <a href={'tel:' + phoneHref} dir="ltr">{message.phone}</a>}
            </div>
          </> : <ErrorState message={detail.error || 'پیام پیدا نشد'} retry={detail.refresh} />}
        </section>
        {message && (
          <form className="admin-card form-stack" onSubmit={save}>
            <fieldset className="admin-form-fields" disabled={busy}>
              <h3>پیگیری پیام</h3>
              <label>وضعیت<select value={status} onChange={event => setStatus(event.target.value as ContactMessage['status'])}>
                {Object.entries(messageStatuses).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
              </select></label>
              <label>یادداشت داخلی<textarea maxLength={2000} rows={4} value={note} onChange={event => setNote(event.target.value)} placeholder="یادداشت برای تیم فروشگاه؛ برای فرستنده نمایش داده نمی‌شود." /></label>
              {conflict && <div className="error-inline" role="alert">
                <p>{conflict}</p>
                <button className="btn outline small" type="button" data-discard-draft onClick={() => {
                  setConflict('');
                  detail.refresh();
                }}>دریافت آخرین نسخه</button>
              </div>}
              <div className="form-actions">
                <button className="btn" disabled={Boolean(conflict)}>{busy ? 'در حال ذخیره…' : 'ذخیره وضعیت'}</button>
                <button className="btn danger" type="button" onClick={() => setRemove(selected)}><Trash2 size={15} />حذف پیام</button>
              </div>
            </fieldset>
          </form>
        )}
      </div>
    )}
    {remove && remove === selected && <Confirm title="حذف پیام تماس" text="این پیام برای همیشه حذف شود؟" onClose={() => setRemove(null)} onConfirm={() => void deleteMessage()} busy={busy} />}
  </>;
}
