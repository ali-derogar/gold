'use client';
import { MediaPicker } from '@/components/admin-widgets';
import { fallbackToPlaceholder } from '@/lib/image-fallback';
import { ImagePlus, X } from 'lucide-react';
import { useState } from 'react';

const ratioHint = 'تصویر مربعی یا افقی از زیورآلات همین دسته‌بندی.';

export function CategoryArtworkField({ categoryName, value, change, onBusyChange }: { categoryName: string; value: string; change: (image: string) => void; onBusyChange?: (busy: boolean) => void }) {
  const [picker, setPicker] = useState(false);
  const open = () => { onBusyChange?.(true); setPicker(true); };
  const close = () => { setPicker(false); onBusyChange?.(false); };
  return <div className="category-artwork-field"><div className="artwork-current"><div className="artwork-current-image">{value ? <img src={value} alt={`تصویر دسته‌بندی ${categoryName}`} onError={fallbackToPlaceholder} /> : <ImagePlus size={28} />}</div><div><strong>تصویر دسته‌بندی</strong><p className="image-ratio-hint">برای ویترین دسته‌ها یک تصویر روشن و مرتبط انتخاب کنید.</p><button type="button" className="btn outline small" onClick={open}>{value ? 'تغییر تصویر' : 'انتخاب تصویر'}</button>{value && <button type="button" className="text-link" onClick={() => change('')}><X size={14} />حذف تصویر</button>}</div></div>{picker && <MediaPicker ratioHint={ratioHint} onPick={url => change(url)} onClose={close} />}</div>;
}
