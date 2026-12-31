import { getImageProps } from 'next/image';
import type { ComponentProps } from 'react';

type MediaImageProps = Omit<ComponentProps<'img'>, 'src' | 'width' | 'height'> & {
  src: string;
  alt: string;
  width: number;
  height: number;
  sizes: string;
};

export function MediaImage({ decoding = 'async', sizes, ...image }: MediaImageProps) {
  if (/^\/media\/[\w/-]+\.webp$/.test(image.src)) {
    const { props } = getImageProps({ ...image, decoding, sizes });
    return <img {...props} />;
  }
  return <img {...image} decoding={decoding} />;
}
