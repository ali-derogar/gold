'use client';

import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ComponentType, type HTMLAttributes, type Ref } from 'react';
import { GalleryDialog } from './gallery-dialog';

type ModelViewerProps = HTMLAttributes<HTMLElement> & {
  ref?: Ref<HTMLElement>;
  src: string;
  alt: string;
  'camera-controls': string;
  'touch-action': string;
  'environment-image': string;
  'shadow-intensity': string;
  exposure: string;
};

const ModelViewer = 'model-viewer' as unknown as ComponentType<ModelViewerProps>;

export function ProductModelDialog({ name, src, close }: { name: string; src: string; close: () => void }) {
  const titleId = useId();
  const viewer = useRef<HTMLElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    const element = viewer.current;
    if (!element) return;
    let active = true;
    const onLoad = () => { if (active) setState('ready'); };
    const onError = () => { if (active) setState('error'); };
    element.addEventListener('load', onLoad);
    element.addEventListener('error', onError);

    void import('@google/model-viewer').then(() => {
      if (active && (element as HTMLElement & { loaded?: boolean }).loaded) setState('ready');
    }).catch(() => {
      if (active) setState('error');
    });

    return () => {
      active = false;
      element.removeEventListener('load', onLoad);
      element.removeEventListener('error', onError);
    };
  }, [src]);

  return <GalleryDialog className="product-model-dialog" titleId={titleId} close={close}>
    <div className="product-model-dialog-content">
      <header className="product-model-heading">
        <div><span className="zarrin-signature">استودیو سه‌بعدی</span><h2 id={titleId}>{name}</h2></div>
        <button type="button" className="icon-button" onClick={close} aria-label="بستن استودیو"><X size={21} /></button>
      </header>
      <div className="product-model-stage">
        <ModelViewer
          ref={viewer}
          className="product-model-viewer"
          src={src}
          alt={`مدل سه‌بعدی ${name}`}
          camera-controls=""
          touch-action="pan-y"
          environment-image="neutral"
          shadow-intensity="0.8"
          exposure="1"
        />
        {state === 'loading' && <p className="product-model-status" role="status">در حال بارگذاری مدل سه‌بعدی…</p>}
        {state === 'error' && <p className="product-model-status product-model-error" role="alert">بارگذاری مدل سه‌بعدی ممکن نشد. دوباره تلاش کنید.</p>}
      </div>
      <p className="product-model-help">برای چرخاندن مدل بکشید و برای بزرگ‌نمایی از اسکرول یا حرکت دو انگشت استفاده کنید.</p>
    </div>
  </GalleryDialog>;
}
