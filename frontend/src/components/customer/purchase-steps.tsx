import Link from 'next/link';
import { Check } from 'lucide-react';
import { money } from '@/lib/types';

const stages = ['سبد خرید', 'اطلاعات سفارش', 'پرداخت'];

export function PurchaseSteps({ current }: { current: 0 | 1 }) {
  return (
    <nav aria-label="مراحل خرید">
      <ol className="purchase-steps">
        {stages.map((label, index) => {
          const item = <><span aria-hidden="true">{index < current ? <Check size={15} /> : money(index + 1)}</span>{label}</>;
          return <li key={label} aria-current={current === index ? 'step' : undefined} data-complete={index < current || undefined}>
            {index < current ? <Link href="/cart">{item}</Link> : <span>{item}</span>}
          </li>;
        })}
      </ol>
    </nav>
  );
}
