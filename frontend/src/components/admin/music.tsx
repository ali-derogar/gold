'use client';

import { Confirm, Title } from '@/components/admin-widgets';
import { useStore } from '@/components/providers';
import { ErrorState, Loading, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import type { AdminMusicTrack } from '@/lib/types';
import { Music, Trash2, Upload } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { AdminStatusBadge } from './status-badge';

const endpoint = '/admin/music';

export function AdminMusic() {
  const load = useLoad<AdminMusicTrack[]>(endpoint);
  const { toast } = useStore();
  const [operation, setOperation] = useState<'upload' | 'delete' | null>(null);
  const [selected, setSelected] = useState<AdminMusicTrack | null>(null);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (operation) return;
    const form = event.currentTarget;
    const body = new FormData(form);
    const file = body.get('file');
    if (file instanceof File && file.size > 20 * 1024 * 1024) {
      toast('حداکثر حجم فایل ۲۰ مگابایت است', true);
      return;
    }

    setOperation('upload');
    try {
      await api<AdminMusicTrack>(endpoint, { method: 'POST', body });
      form.reset();
      form.dispatchEvent(new Event('admin:saved', { bubbles: true }));
      load.refresh();
      toast('آهنگ به موزیک فروشگاه اضافه شد');
    } catch (error) {
      toast((error as Error).message, true);
    } finally {
      setOperation(null);
    }
  }

  async function remove(track: AdminMusicTrack) {
    if (operation) return;
    setOperation('delete');
    try {
      await api(endpoint + '/' + track.id, { method: 'DELETE' });
      toast('آهنگ حذف شد');
    } catch (error) {
      toast((error as Error).message, true);
    } finally {
      setSelected(null);
      load.refresh();
      setOperation(null);
    }
  }

  return (
    <>
      <Title title="موزیک فروشگاه" />
      <form className="admin-card form-stack" onSubmit={upload}>
        <fieldset className="admin-form-fields" disabled={!!operation}>
          <div className="form-grid">
            <div>
              <label>
                فایل MP3
                <input
                  name="file"
                  type="file"
                  accept=".mp3,audio/mpeg"
                  aria-describedby="music-upload-limit"
                  required
                />
              </label>
              <small id="music-upload-limit">حداکثر حجم فایل ۲۰ مگابایت</small>
            </div>
            <label>
              عنوان آهنگ (اختیاری)
              <input name="title" type="text" maxLength={120} />
            </label>
          </div>
          <div className="form-actions">
            <button type="submit" className="btn">
              <Upload size={16} aria-hidden="true" />
              {operation === 'upload' ? 'در حال بارگذاری…' : 'افزودن آهنگ'}
            </button>
          </div>
        </fieldset>
      </form>

      <section className="admin-card" aria-label="آهنگ‌های فروشگاه">
        {load.error ? (
          <ErrorState message={load.error} retry={load.refresh} />
        ) : !load.data ? (
          <Loading />
        ) : load.data.length ? (
          <ul className="admin-music-list" aria-busy={load.loading}>
            {load.data.map((track) => (
              <li key={track.id}>
                <bdi>{track.title}</bdi>
                <AdminStatusBadge
                  label={track.deleting ? 'حذف فایل در انتظار تکرار' : 'آمادهٔ پخش'}
                  tone={track.deleting ? 'warning' : 'success'}
                />
                <button
                  type="button"
                  className="btn outline small"
                  disabled={!!operation || load.loading}
                  aria-label={(track.deleting ? 'تلاش دوباره برای حذف ' : 'حذف ') + track.title}
                  onClick={() => (track.deleting ? void remove(track) : setSelected(track))}
                >
                  <Trash2 size={15} aria-hidden="true" />
                  {track.deleting ? 'تلاش دوباره' : 'حذف'}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="admin-empty">
            <Music size={30} aria-hidden="true" />
            <p>هنوز آهنگی اضافه نشده است.</p>
          </div>
        )}
      </section>
      {selected && (
        <Confirm
          title="حذف آهنگ"
          text={`«${selected.title}» از موزیک فروشگاه حذف شود؟`}
          busy={operation === 'delete'}
          onClose={() => setSelected(null)}
          onConfirm={() => void remove(selected)}
        />
      )}
    </>
  );
}
