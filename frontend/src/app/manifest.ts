import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'گالری زرین | طلا و زیورآلات',
    short_name: 'گالری زرین',
    description: 'خرید تکی طلا با انتخاب سایز، وزن و قیمت هر گزینه',
    lang: 'fa',
    dir: 'rtl',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f7f4ed',
    theme_color: '#f7f4ed',
    icons: [
      { src: '/icons/zarrin-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/zarrin-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
