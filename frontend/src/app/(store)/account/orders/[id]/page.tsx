import { OrderDetails } from '@/components/customer';
export const metadata = { title: 'جزئیات سفارش', robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = await params; return <OrderDetails id={id} />; }
