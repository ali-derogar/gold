'use client';
import { useStore } from '@/components/providers';
import { Copy } from 'lucide-react';

export function CopyButton({ value, label }: { value: string; label: string }) {
  const { toast } = useStore();
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={label}
      title={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          toast('کپی شد');
        } catch {
          toast('مرورگر اجازه کپی نمی‌دهد', true);
        }
      }}
    >
      <Copy size={15} />
    </button>
  );
}
