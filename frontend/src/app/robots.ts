import type { MetadataRoute } from 'next';
export const dynamic = 'force-dynamic';
export default function robots(): MetadataRoute.Robots { const origin = process.env.APP_ORIGIN?.split(',')[0]?.trim() || 'http://localhost:3100'; return { rules: { userAgent: '*', allow: '/', disallow: ['/admin', '/account', '/checkout', '/payment', '/api', '/cart', '/wishlist', '/support'] }, sitemap: `${origin}/sitemap.xml` }; }
