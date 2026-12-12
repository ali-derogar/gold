'use client';
import { ErrorState } from '@/components/ui';
export default function Error({ reset }: { reset: () => void }) { return <main className="container"><ErrorState message="اتصال به فروشگاه برقرار نشد. دوباره تلاش کنید." retry={reset} /></main>; }
