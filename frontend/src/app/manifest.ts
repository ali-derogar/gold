import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'گالری زرین',
    short_name: 'زرین',
    description: 'گالری و فروشگاه آنلاین زیورآلات طلا',
    lang: 'fa',
    dir: 'rtl',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#fbf8f3',
    theme_color: '#fbf8f3',
    icons: [
      { src: '/icons/zarrin-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/zarrin-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
