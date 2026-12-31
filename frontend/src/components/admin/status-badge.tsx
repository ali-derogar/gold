import {
  Archive, Check, Clock, CreditCard, LoaderCircle, Mail, Minus, Package,
  Truck, X, type LucideIcon,
} from 'lucide-react';
import { statuses } from '@/lib/types';

const icons = {
  neutral: Minus,
  warning: Clock,
  progress: LoaderCircle,
  info: Mail,
  success: Check,
  payment: CreditCard,
  danger: X,
};

export type AdminStatusTone = keyof typeof icons;

export function AdminStatusBadge({ label, tone = 'neutral', icon: Icon = icons[tone] }: {
  label: string;
  tone?: AdminStatusTone;
  icon?: LucideIcon;
}) {
  return (
    <span className="admin-status-badge" data-status-tone={tone}>
      <Icon size={14} aria-hidden="true" />
      {label}
    </span>
  );
}

export function AdminUnreadBadge({ label = 'خوانده‌نشده' }: { label?: string }) {
  return <AdminStatusBadge label={label} tone="info" />;
}

export const orderStatusTones: Record<string, AdminStatusTone> = {
  pending: 'warning', starting: 'payment', verifying: 'warning', paid: 'payment',
  processing: 'progress', shipped: 'info', delivered: 'success', cancelled: 'danger', expired: 'neutral',
};

const orderStatusIcons: Record<string, LucideIcon> = {
  verifying: LoaderCircle, paid: Check, processing: Package, shipped: Truck, expired: Archive,
};

export function AdminOrderStatus({ status, label = statuses[status] || status || 'نامشخص' }: {
  status: string;
  label?: string;
}) {
  return <AdminStatusBadge label={label} tone={orderStatusTones[status]} icon={orderStatusIcons[status]} />;
}

export const ticketStatusTones = { open: 'warning', answered: 'success', closed: 'neutral' } as const;
export const contactStatusTones = { new: 'warning', read: 'neutral', replied: 'success' } as const;
export const contactStatusLabels = { new: 'در انتظار پیگیری', read: 'خوانده‌شده', replied: 'پاسخ‌داده‌شده' };
export const reviewStatusTones = { pending: 'warning', approved: 'success', rejected: 'danger' } as const;
