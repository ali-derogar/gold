'use client';
import { cartLineKey, orderItemImage } from '@/lib/cart';
import type { Order } from '@/lib/types';
import { date, money, statuses } from '@/lib/types';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';

export function OrderCard({ order }: { order: Order }) {
  return (
    <article className="order-card">
      <header className="order-card-head">
        <div className="order-card-reference">
          <span>
            سفارش <strong dir="ltr">{order.number}</strong>
          </span>
          <time className="muted">{date(order.created_at)}</time>
        </div>
        <span className={`status ${order.status}`}>{statuses[order.status]}</span>
      </header>
      <div className="order-card-body">
        <div className="order-mini-items" aria-label={`${money(order.items.length)} قلم محصول`}>
          {order.items.slice(0, 5).map((l) => (
            <img key={cartLineKey(l)} src={orderItemImage(l)} alt={l.name} />
          ))}
          {order.items.length > 5 && (
            <span className="order-items-more">+{money(order.items.length - 5)}</span>
          )}
        </div>
        <div className="order-card-footer">
          <div className="order-card-total">
            <small>مبلغ سفارش</small>
            <strong>
              {money(order.total)} <small>تومان</small>
            </strong>
          </div>
          <Link className="btn outline small" href={`/account/orders/${order.id}`}>
            جزئیات سفارش <ArrowLeft size={15} />
          </Link>
        </div>
      </div>
    </article>
  );
}
