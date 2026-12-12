'use client';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Check, CheckCircle2, MessageSquare, Star, X } from 'lucide-react';
import { api } from '@/lib/api';
import { date, money } from '@/lib/types';
import { useStore } from './providers';
import { ErrorState, Loading, useLoad } from './ui';
import { AdminFilters, AdminResults, useAdminList, useAdminQuery } from './admin-tools';
import { ProductFilter } from './product-filter';

interface Review { id: string; product_id: string; product_name: string; name: string; rating: number; message: string; status: 'pending' | 'approved' | 'rejected'; created_at: string; revision: number }
interface Reviews { items: Review[]; count: number; average: number }
const states = { pending: 'در انتظار بررسی', approved: 'منتشرشده', rejected: 'منتشر نشده' };
function Stars({ value }: { value: number }) { return <span className="review-stars" aria-label={`${money(value)} از ۵`}>{[1, 2, 3, 4, 5].map(n => <Star key={n} size={15} fill={n <= Math.round(value) ? 'currentColor' : 'none'} />)}</span>; }

export function ProductReviews({ productId }: { productId: string }) {
  const { user, authReady, toast } = useStore();
  const reviews = useLoad<Reviews>('/products/' + productId + '/reviews');
  const own = useLoad<{ can_review: boolean; review: Review | null }>(user ? '/me/reviews/' + productId : null);
  const [rating, setRating] = useState(5), [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const saving = busy || own.loading;
  const savedReview = own.data?.review;
  const unchanged = savedReview?.rating === rating && savedReview.message === message.trim();
  useEffect(() => { setRating(own.data?.review?.rating || 5); setMessage(own.data?.review?.message || ''); }, [own.data]);
  const save = async (event: FormEvent) => {
    event.preventDefault(); if (saving || unchanged) return; setBusy(true); setError('');
    try { await api('/products/' + productId + '/review', { method: 'PUT', body: JSON.stringify({ rating, message }) }); toast('دیدگاه برای بررسی مدیر ثبت شد'); own.refresh(); reviews.refresh(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return <section className="product-reviews" aria-labelledby="reviews-heading"><div className="section-head"><div><h2 id="reviews-heading">تجربه خریدارها</h2></div>{!!reviews.data?.count && <div className="review-summary"><strong>{money(reviews.data.average)}</strong><Stars value={reviews.data.average} /><small>{money(reviews.data.count)} دیدگاه</small></div>}</div>
    <div className="reviews-layout"><div>{reviews.loading ? <Loading /> : reviews.error ? <ErrorState message={reviews.error} retry={reviews.refresh} /> : reviews.data?.items.length ? reviews.data.items.map(r => <article key={r.id} className="review-card"><div><strong>{r.name}</strong><Stars value={r.rating} /></div><span className="verified-review"><CheckCircle2 size={13} />خریدار این محصول · {date(r.created_at)}</span><p>{r.message}</p></article>) : <div className="review-empty"><MessageSquare size={25} /><h3>اولین تجربه را تو بنویس</h3><p>پس از تحویل خریدت، دیدگاهت را با بقیه به اشتراک بگذار.</p></div>}</div>
      <aside className="panel">{!authReady || own.loading ? <Loading /> : !user ? <><h3>تجربه‌ات برای ما مهمه</h3><p>برای ثبت دیدگاه وارد حسابت شو. دیدگاه‌های خریداران پس از بررسی منتشر می‌شوند.</p><Link href="/account" className="btn outline">ورود به حساب</Link></> : own.error ? <ErrorState message={own.error} retry={own.refresh} /> : own.data?.can_review ? <form className="form-stack" onSubmit={save}><fieldset className="admin-form-fields" disabled={saving}><h3>{own.data.review ? 'دیدگاه شما' : 'تجربه خریدت را بنویس'}</h3>{own.data.review && <span className={'review-moderation ' + own.data.review.status}>{states[own.data.review.status]}</span>}<label>امتیاز<select value={rating} onChange={e => setRating(Number(e.target.value))}>{[5, 4, 3, 2, 1].map(n => <option value={n} key={n}>{money(n)} از ۵</option>)}</select></label><label>متن دیدگاه<textarea minLength={10} maxLength={2000} required value={message} onChange={e => setMessage(e.target.value)} placeholder="درباره کیفیت، اندازه و تجربه استفاده بنویس…" /></label><small>ویرایش دیدگاه دوباره برای بررسی مدیر ارسال می‌شود.</small>{error && <div className="error-inline" role="alert">{error}</div>}<button className="btn" disabled={saving || unchanged || message.trim().length < 10}>{busy ? 'در حال ثبت…' : own.data.review ? 'ذخیره دیدگاه' : 'ثبت دیدگاه'}</button></fieldset></form> : <><CheckCircle2 size={25} /><h3>دیدگاه از خریدارها</h3><p>پس از تحویل سفارش این محصول، ثبت دیدگاه برای حسابت فعال می‌شود.</p></>}</aside>
    </div>
  </section>;
}

export function AdminReviews() {
  const state=useAdminQuery('/admin/reviews',{status:'pending',sort:'newest'}), reviews=useAdminList<Review>('/admin/reviews',state);
  const [busy,setBusy]=useState(''), {toast}=useStore();
  const moderate=async(review:Review,status:'approved'|'rejected')=>{if(busy)return;setBusy(review.id);try{await api('/admin/reviews/'+review.id,{method:'PATCH',body:JSON.stringify({status,revision:review.revision})});reviews.refresh();toast('وضعیت دیدگاه ذخیره شد');}catch(e){toast((e as Error).message,true);reviews.refresh();}finally{setBusy('');}};
  return <><div className="admin-title"><div><h1>دیدگاه‌های خریداران</h1><p>دیدگاه فقط پس از تحویل سفارش ثبت می‌شود و برای انتشار به تأیید شما نیاز دارد.</p></div></div><div className="admin-card"><AdminFilters state={state} placeholder="متن، نام نویسنده یا نام محصول…" dateLabel="تاریخ ثبت" sorts={{newest:'آخرین تغییر',oldest:'قدیمی‌ترین تغییر','rating-asc':'کمترین امتیاز','rating-desc':'بیشترین امتیاز'}} fields={[{key:'status',label:'وضعیت دیدگاه',options:states},{key:'rating',label:'امتیاز',options:Object.fromEntries([1,2,3,4,5].map(n=>[String(n),money(n)+' از ۵']))}]} extra={<ProductFilter value={state.values.product_id||''} change={product_id=>state.update({product_id})} />} />
    <AdminResults load={reviews} state={state} empty="هنوز دیدگاهی ثبت نشده است.">{items=>items.map(r=><article className="review-card" key={r.id}><div><strong>{r.product_name} — {r.name}</strong><Stars value={r.rating}/></div><small>{date(r.created_at)} · {states[r.status]}</small><p>{r.message}</p><div className="form-actions"><button className="btn small" disabled={!!busy||r.status==='approved'} onClick={()=>moderate(r,'approved')}><Check size={15}/>انتشار</button><button className="btn outline small" disabled={!!busy||r.status==='rejected'} onClick={()=>moderate(r,'rejected')}><X size={15}/>عدم انتشار</button></div></article>)}</AdminResults></div></>;
}
