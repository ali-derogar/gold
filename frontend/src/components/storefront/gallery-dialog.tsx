'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';

export function GalleryDialog({ className, titleId, close, children }: {
  className: string;
  titleId: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      if (dialog.open) dialog.close();
    };
  }, []);

  return (
    <dialog ref={ref} className={`gallery-dialog ${className}`} aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={({ target, currentTarget }) => { if (target === currentTarget) close(); }}>
      {children}
    </dialog>
  );
}
