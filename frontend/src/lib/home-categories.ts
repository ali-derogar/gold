import { flattenCategories, type Category } from './types';

export const homeCategoryLimit = 3;

export function homeCategories(categories: Category[], selectedIds?: string[] | null): Category[] {
  if (selectedIds == null) return categories.slice(0, homeCategoryLimit);
  const byId = new Map(flattenCategories(categories).map((category) => [category.id, category]));
  return selectedIds.flatMap((id) => {
    const category = byId.get(id);
    return category ? [category] : [];
  });
}
