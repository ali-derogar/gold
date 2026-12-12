import { DevelopmentPayment } from '@/components/customer';
export const metadata = { title: 'پرداخت آزمایشی', robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = await params; return <DevelopmentPayment id={id} />; }
