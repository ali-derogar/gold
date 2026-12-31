'use client';

import { useState, type ComponentProps } from 'react';
import { useStore } from '@/components/providers';
import { apiBlob } from '@/lib/api';

export function PrivateMediaLink({ href, filename, children, ...props }: Omit<ComponentProps<'a'>, 'href'> & {
  href: string;
  filename: string;
}) {
  const { toast } = useStore();
  const [busy, setBusy] = useState(false);

  return <a {...props} href={href} download={filename} aria-busy={busy} onClick={async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const blob = await apiBlob(href.slice('/api'.length));
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (error) {
      toast((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  }}>{children}</a>;
}
