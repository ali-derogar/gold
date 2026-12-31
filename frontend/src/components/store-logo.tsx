import { DEFAULT_STORE_LOGO, getStoreLogoPath } from '@/lib/store-logo';

type StoreLogoProps = {
  src?: string | null;
  alt: string;
  placement: 'header' | 'menu' | 'footer' | 'login';
};

export function StoreLogo({ src, alt, placement }: StoreLogoProps) {
  const logo = getStoreLogoPath(src);
  const isDefaultLogo = logo === DEFAULT_STORE_LOGO;

  return <span className={`store-logo-frame store-logo-frame--${placement}${isDefaultLogo ? ' is-zarrin-logo' : ''}`}>
    <img src={logo} alt={alt} width="1080" height="1080" />
  </span>;
}
