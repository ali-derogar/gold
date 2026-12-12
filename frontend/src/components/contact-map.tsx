'use client';

import { useState } from 'react';
import { ArrowUpLeft, Copy } from 'lucide-react';
import { mapEmbedUrl, mapShareUrl } from '@/lib/map';

export function ContactMap({
  latitude,
  longitude,
  mapUrl,
}: {
  latitude: number;
  longitude: number;
  mapUrl: string;
}) {
  const [copyStatus, setCopyStatus] = useState('');
  const shareUrl = mapUrl || mapShareUrl(latitude, longitude);

  async function copyLink() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(shareUrl);
      setCopyStatus('لینک نقشه کپی شد.');
    } catch {
      setCopyStatus('کپی خودکار در این مرورگر در دسترس نیست. از لینک «بازکردن نقشه» استفاده کن.');
    }
  }

  return (
    <div className="contact-map">
      <iframe
        className="contact-map-frame"
        title="موقعیت فروشگاه روی نقشه"
        src={mapEmbedUrl(latitude, longitude)}
        loading="lazy"
      />
      <div className="contact-map-actions">
        <a href={shareUrl} target="_blank" rel="noreferrer">
          بازکردن نقشه <ArrowUpLeft size={15} />
        </a>
        <button type="button" className="btn outline small" onClick={copyLink}>
          <Copy size={15} /> کپی لینک نقشه
        </button>
      </div>
      <p className="contact-map-copy-status" role="status" aria-live="polite">{copyStatus}</p>
    </div>
  );
}
