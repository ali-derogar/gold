import { ContactPage } from '@/components/contact-page';
import { serverApi } from '@/lib/server';
import type { ContactPageData } from '@/lib/types';
export const metadata = { title: 'تماس با گالری زرین' };
export default async function Page() { const data = await serverApi<ContactPageData>('/contact'); return <ContactPage data={data} />; }
