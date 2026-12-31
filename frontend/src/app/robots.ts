import type { MetadataRoute } from 'next';
import { siteOrigin } from '@/lib/site-origin';
export const dynamic = 'force-dynamic';
export default function robots(): MetadataRoute.Robots { return { rules: { userAgent: '*', allow: '/', disallow: ['/admin', '/account', '/checkout', '/payment', '/api', '/cart', '/wishlist', '/support'] }, sitemap: `${siteOrigin()}/sitemap.xml` }; }
