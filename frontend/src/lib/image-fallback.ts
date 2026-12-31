import type { SyntheticEvent } from 'react';

export function fallbackToPlaceholder(event: SyntheticEvent<HTMLImageElement>) {
  const image = event.currentTarget;
  if (image.dataset.placeholderApplied) return;
  image.dataset.placeholderApplied = 'true';
  image.removeAttribute('srcset');
  image.src = '/placeholder.svg';
}
