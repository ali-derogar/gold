'use client';
import { useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Check, CheckCircle2, MessageSquare, Star, X } from 'lucide-react';
import { api } from '@/lib/api';
import { date, money } from '@/lib/types';
import { useStore } from './providers';
import { ErrorState, Loading, useLoad } from './ui';
import { AdminFilters, AdminResults, useAdminList, useAdminQuery } from './admin-tools';
import { ProductFilter } from './product-filter';
import { AdminActivityRefresh, MarkAdminActivitySeen, type AdminActivityItem } from './admin/activity';
import { AdminStatusBadge, AdminUnreadBadge, reviewStatusTones } from './admin/status-badge';

interface Review { id: string; product_id: string; product_name: string; name: string; rating: number; message: string; status: 'pending' | 'approved' | 'rejected'; created_at: string; revision: number }
interface Reviews { items: Review[]; count: number; average: number }
const states = { pending: 'در انتظار بررسی', approved: 'منتشرشده', rejected: 'منتشر نشده' };
function Stars({ value }: { value: number }) { return <span className="review-stars" aria-label={`${money(value)} از ۵`}>{[1, 2, 3, 4, 5].map(n => <Star key={n} size={15} fill={n <= Math.round(value) ? 'currentColor' : 'none'} />)}</span>; }

export function ProductReviews({ productId }: { productId: string }) {
  const { user, authReady, toast } = useStore();
  const reviews = useLoad<Reviews>('/products/' + productId + '/reviews');
  const own = useLoad<{ can_review: boolean; review: Review | null }>(user ? '/me/reviews/' + productId : null);
  const [rating, setRating] = useState(5), [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const saving = busy || own.loading;
  const savedReview = own.data?.review;
  const unchanged = savedReview?.rating === rating && savedReview.message === message.trim();
  useEffect(() => { setRating(own.data?.review?.rating || 5); setMessage(own.data?.review?.message || ''); }, [own.data]);
  useEffect(() => {
    setBusy(false);
    setError('');
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [productId]);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (pending.current || saving || unchanged || !own.data?.can_review) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError('');
    try {
      const review = await api<Review>('/products/' + productId + '/review', {
        method: 'PUT', body: JSON.stringify({ rating, message }), signal: request.signal,
      });
      if (request.signal.aborted) return;
      own.setData({ can_review: true, review });
      reviews.refresh();
      toast('دیدگاه برای بررسی مدیر ثبت شد');
    } catch (error) {
      if (!request.signal.aborted) setError((error as Error).message);
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setBusy(false);
      }
    }
  };
  return <section className="product-reviews" aria-labelledby="reviews-heading"><div className="section-head"><div><span className="eyebrow">FROM THE ZARRIN COMMUNITY</span><h2 id="reviews-heading">تجربه خریدارها</h2></div>{!!reviews.data?.count && <div className="review-summary"><strong>{money(reviews.data.average)}</strong><Stars value={reviews.data.average} /><small>{money(reviews.data.count)} دیدگاه</small></div>}</div>
    <div className="reviews-layout"><div>{reviews.loading ? <Loading /> : reviews.error ? <ErrorState message={reviews.error} retry={reviews.refresh} /> : reviews.data?.items.length ? reviews.data.items.map(r => <article key={r.id} className="review-card"><div><strong>{r.name}</strong><Stars value={r.rating} /></div><span className="verified-review"><CheckCircle2 size={13} />خریدار این محصول · {date(r.created_at)}</span><p>{r.message}</p></article>) : <div className="review-empty"><MessageSquare size={25} /><h3>اولین تجربه را تو بنویس</h3><p>پس از تحویل خریدت، دیدگاهت را با بقیه به اشتراک بگذار.</p></div>}</div>
      <aside className="panel">{!authReady || own.loading ? <Loading /> : !user ? <><h3>تجربه‌ات برای ما مهمه</h3><p>برای ثبت دیدگاه وارد حسابت شو. دیدگاه‌های خریداران پس از بررسی منتشر می‌شوند.</p><Link href="/account" className="btn outline">ورود به حساب</Link></> : own.error ? <ErrorState message={own.error} retry={own.refresh} /> : own.data?.can_review ? <form className="form-stack" onSubmit={save}><fieldset className="admin-form-fields" disabled={saving}><h3>{own.data.review ? 'دیدگاه شما' : 'تجربه خریدت را بنویس'}</h3>{own.data.review && <span className={'review-moderation ' + own.data.review.status}>{states[own.data.review.status]}</span>}<label>امتیاز<select value={rating} onChange={e => setRating(Number(e.target.value))}>{[5, 4, 3, 2, 1].map(n => <option value={n} key={n}>{money(n)} از ۵</option>)}</select></label><label>متن دیدگاه<textarea minLength={10} maxLength={2000} required value={message} onChange={e => setMessage(e.target.value)} placeholder="درباره کیفیت، اندازه و تجربه استفاده بنویس…" /></label><small>ویرایش دیدگاه دوباره برای بررسی مدیر ارسال می‌شود.</small>{error && <div className="error-inline" role="alert">{error}</div>}<button className="btn" disabled={saving || unchanged || message.trim().length < 10}>{busy ? 'در حال ثبت…' : own.data.review ? 'ذخیره دیدگاه' : 'ثبت دیدگاه'}</button></fieldset></form> : <><CheckCircle2 size={25} /><h3>دیدگاه از خریدارها</h3><p>پس از تحویل سفارش این محصول، ثبت دیدگاه برای حسابت فعال می‌شود.</p></>}</aside>
    </div>
  </section>;
}

export function AdminReviews() {
  const state = useAdminQuery('/admin/reviews', { status: 'pending', sort: 'newest' });
  const reviews = useAdminList<Review & AdminActivityItem>('/admin/reviews', state);
  const [busy, setBusy] = useState('');
  const { toast } = useStore();
  const refreshActivity = useContext(AdminActivityRefresh);

  async function moderate(review: Review, status: 'approved' | 'rejected') {
    if (busy) return;
    setBusy(review.id);
    try {
      await api('/admin/reviews/' + review.id, { method: 'PATCH', body: JSON.stringify({ status, revision: review.revision }) });
      refreshActivity();
      toast('وضعیت دیدگاه ذخیره شد');
    } catch (error) {
      toast((error as Error).message, true);
    } finally {
      reviews.refresh();
      setBusy('');
    }
  }

  return <>
    <div className="admin-title"><div><h1>دیدگاه‌های خریداران</h1><p>دیدگاه فقط پس از تحویل سفارش ثبت می‌شود و برای انتشار به تأیید شما نیاز دارد.</p></div></div>
    <div className="admin-card">
      <AdminFilters state={state} placeholder="متن، نام نویسنده یا نام محصول…" dateLabel="تاریخ ثبت"
        sorts={{ newest: 'آخرین تغییر', oldest: 'قدیمی‌ترین تغییر', 'rating-asc': 'کمترین امتیاز', 'rating-desc': 'بیشترین امتیاز' }}
        fields={[
          { key: 'status', label: 'وضعیت دیدگاه', options: { ...states, unread: 'دیده‌نشده' } },
          { key: 'rating', label: 'امتیاز', options: Object.fromEntries([1, 2, 3, 4, 5].map(n => [String(n), money(n) + ' از ۵'])) },
        ]}
        extra={<ProductFilter value={state.values.product_id || ''} change={product_id => state.update({ product_id })} />}
      />
      <AdminResults load={reviews} state={state} empty="هنوز دیدگاهی ثبت نشده است.">{items => items.map(review => (
        <article className="review-card" key={review.id} data-unread={review.unread_version ? true : undefined}>
          <div><strong>{review.product_name} — {review.name}</strong><Stars value={review.rating} /></div>
          <div className="admin-status-group admin-review-meta">
            <small>{date(review.created_at)}</small>
            {review.unread_version && <AdminUnreadBadge label="دیده‌نشده" />}
            <AdminStatusBadge label={states[review.status]} tone={reviewStatusTones[review.status]} />
          </div>
          <p>{review.message}</p>
          <div className="form-actions">
            <button className="btn small" disabled={!!busy || review.status === 'approved'} onClick={() => moderate(review, 'approved')}><Check size={15} />انتشار</button>
            <button className="btn outline small" disabled={!!busy || review.status === 'rejected'} onClick={() => moderate(review, 'rejected')}><X size={15} />عدم انتشار</button>
            <MarkAdminActivitySeen section="reviews" item={review} onChange={reviews.refresh} disabled={!!busy} />
          </div>
        </article>
      ))}</AdminResults>
    </div>
  </>;
}
