import { SupportPage } from '@/components/support';
export const metadata = { title: 'پشتیبانی خرید و سفارش', robots: { index: false, follow: false } };
export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string | string[] }> }) {
  const { order } = await searchParams;
  const orderId = typeof order === 'string' ? order : '';
  return <SupportPage key={orderId} orderId={orderId} />;
}
