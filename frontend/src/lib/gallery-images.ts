const galleryHero = '/media/zarrin-velvet.webp';
const previousHero = '/media/zarrin-hero.webp';

export function galleryHeroImage(image?: string) {
  return image && image !== previousHero ? image : galleryHero;
}

export const galleryHeroAlt = 'انگشتر و آویز طلا روی مخمل شرابی';
