import { api } from '@/lib/api';
import type { User } from '@/lib/types';

export function isCheckoutNameComplete(name: string) {
  const length = name.trim().length;
  return length >= 2 && length <= 100;
}

export function saveCheckoutName(name: string) {
  return api<User>('/me', {
    method: 'PATCH',
    body: JSON.stringify({ name: name.trim() }),
  });
}

export function CheckoutNameField({ name, onChange, disabled }: {
  name: string;
  onChange: (name: string) => void;
  disabled: boolean;
}) {
  return (
    <label>
      نام و نام خانوادگی حساب
      <input
        name="account-name"
        autoComplete="name"
        minLength={2}
        maxLength={100}
        value={name}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        required
      />
    </label>
  );
}
