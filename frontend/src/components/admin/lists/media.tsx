'use client';
import {
  AdminFilters,
  AdminResults,
  CopyButton,
  chronological,
  useAdminList,
  useAdminQuery,
} from '@/components/admin-tools';
import { Title } from '@/components/admin-widgets';
import { useStore } from '@/components/providers';
import { api } from '@/lib/api';
import { money, type Media } from '@/lib/types';
import { File, Upload } from 'lucide-react';
import { useState } from 'react';

export function AdminMedia() {
  const state = useAdminQuery('/admin/media', { sort: 'newest' }),
    load = useAdminList<Media>('/admin/media', state),
    { toast } = useStore(),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState('');
  return (
    <>
      <Title
        title="کتابخانه رسانه"
        subtitle="تصاویر و ویدیوها عمومی‌اند؛ PDF و ZIP فقط برای مدیر قابل دریافت‌اند."
      />
      <div className="admin-card">
        <label className="upload-box">
          <Upload size={28} />
          {busy ? progress : 'برای بارگذاری، فایل انتخاب کن'}
          <p className="admin-note">تصویر، MP4، WebM، PDF و ZIP — حداکثر ۲۰ مگابایت برای هر فایل</p>
          <input
            type="file"
            multiple
            accept="image/*,video/mp4,video/webm,.pdf,.zip"
            disabled={busy}
            onChange={async (e) => {
              const input = e.currentTarget,
                files = Array.from(input.files || []);
              if (!files.length || busy) return;
              setBusy(true);
              let successful = 0;
              for (const [index, file] of files.entries()) {
                setProgress(
                  `بارگذاری ${money(index + 1)} از ${money(files.length)} — ${file.name}`,
                );
                try {
                  if (file.size > 20 * 1024 * 1024)
                    throw new Error('حداکثر حجم فایل ۲۰ مگابایت است');
                  const form = new FormData();
                  form.append('file', file);
                  await api('/admin/media', { method: 'POST', body: form });
                  successful++;
                } catch (e) {
                  toast(file.name + ': ' + (e as Error).message, true);
                }
              }
              load.refresh();
              setBusy(false);
              input.value = '';
              if (successful) toast(`${money(successful)} فایل بارگذاری شد`);
            }}
          />
        </label>
      </div>
      <div className="admin-card">
        <AdminFilters
          state={state}
          placeholder="جستجوی نام فایل…"
          dateLabel="تاریخ بارگذاری"
          sorts={{ ...chronological, 'size-desc': 'بیشترین حجم', 'size-asc': 'کمترین حجم' }}
          fields={[
            {
              key: 'kind',
              label: 'نوع فایل',
              options: { image: 'تصویر', video: 'ویدیو', pdf: 'PDF', zip: 'ZIP' },
            },
            { key: 'visibility', label: 'دسترسی', options: { public: 'عمومی', private: 'خصوصی' } },
          ]}
        />
        <AdminResults load={load} state={state} empty="هنوز فایلی بارگذاری نشده است.">
          {(items) => (
            <div className="media-grid">
              {items.map((m) => (
                <article className="media-item" key={m.id}>
                  <a href={m.url} target="_blank" rel="noreferrer" aria-label={'مشاهده ' + m.name}>
                    {m.type.startsWith('image/') ? (
                      <img src={m.url} alt="" />
                    ) : (
                      <div className="file-icon">
                        <File size={35} />
                      </div>
                    )}
                  </a>
                  <p title={m.name}>{m.name}</p>
                  <div>
                    <small>
                      {money(Math.ceil(m.size / 1024))} KB · {m.public ? 'عمومی' : 'خصوصی'}
                    </small>
                    <CopyButton value={m.url} label="کپی آدرس فایل" />
                  </div>
                </article>
              ))}
            </div>
          )}
        </AdminResults>
      </div>
    </>
  );
}
