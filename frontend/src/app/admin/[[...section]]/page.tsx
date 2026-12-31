import { Suspense } from 'react';
import { Loading } from '@/components/ui';
import { AdminShell } from '@/components/admin';
import '../status.css';
export const metadata = { title: 'مدیریت فروشگاه', robots: { index: false, follow: false } };
export default async function Page({ params }: { params: Promise<{ section?: string[] }> }) { const { section } = await params; return <Suspense fallback={<Loading />}><AdminShell section={section || []} /></Suspense>; }
