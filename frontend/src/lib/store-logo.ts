export const DEFAULT_STORE_LOGO = '/brand/zarrin.svg';

const previousDefaultLogos = new Set(['/brand/zarrin_logo.jpg', '/brand/zarrin-street.svg']);

export function getStoreLogoPath(logo?: string | null) {
  return !logo || previousDefaultLogos.has(logo) ? DEFAULT_STORE_LOGO : logo;
}
