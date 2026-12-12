import { Checkout } from '@/components/customer';
export const metadata = { title: 'ثبت سفارش', robots: { index: false } };
export default async function Page({ searchParams }: { searchParams: Promise<{ coupon?: string }> }) { const { coupon } = await searchParams; return <Checkout coupon={coupon || ''} />; }
