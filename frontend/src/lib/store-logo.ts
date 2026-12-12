export const DEFAULT_STORE_LOGO = '/brand/zarrin.svg';

export function getStoreLogoPath(logo?: string | null) {
  return logo || DEFAULT_STORE_LOGO;
}
