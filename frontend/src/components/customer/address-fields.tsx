'use client';
import type { Address } from '@/lib/types';
import { digits, normalizeMobile } from '@/lib/types';

export const emptyAddress: Address = {
  name: '',
  phone: '',
  province: '',
  city: '',
  address: '',
  postal_code: '',
};
export function AddressFields({
  value,
  onChange,
  disabled = false,
}: {
  value: Address;
  onChange: (v: Address) => void;
  disabled?: boolean;
}) {
  return (
    <div className="form-grid">
      {(
        [
          { key: 'name', label: 'نام و نام خانوادگی', auto: 'name' },
          { key: 'phone', label: 'شماره موبایل گیرنده', auto: 'tel', pattern: '09[0-9]{9}', normalize: normalizeMobile },
          { key: 'province', label: 'استان', auto: 'address-level1' },
          { key: 'city', label: 'شهر', auto: 'address-level2' },
          { key: 'address', label: 'آدرس کامل، پلاک و واحد', auto: 'street-address', wide: true },
          {
            key: 'postal_code',
            label: 'کد پستی ۱۰ رقمی',
            auto: 'postal-code',
            pattern: '[0-9]{10}',
            normalize: digits,
          },
        ] as const
      ).map((field) => (
        <label key={field.key} className={'wide' in field ? 'span-2' : ''}>
          {field.label}
          <input
            name={field.key}
            disabled={disabled}
            value={value[field.key]}
            onChange={(e) =>
              onChange({
                ...value,
                [field.key]: 'normalize' in field
                  ? field.normalize(e.target.value)
                  : e.target.value,
              })
            }
            required
            autoComplete={field.auto}
            pattern={'pattern' in field ? field.pattern : undefined}
            minLength={field.key === 'address' ? 10 : field.key === 'name' ? 3 : 2}
            maxLength={field.key === 'address' ? 600 : 100}
            inputMode={field.key === 'phone' || field.key === 'postal_code' ? 'numeric' : 'text'}
            dir={field.key === 'phone' || field.key === 'postal_code' ? 'ltr' : undefined}
          />
        </label>
      ))}
    </div>
  );
}
