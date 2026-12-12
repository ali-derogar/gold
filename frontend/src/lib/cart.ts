import { digits, type CartLine, type PackLine, type UnitLine } from './types';

export const MAX_UNIT_QUANTITY = 100000;
export const MAX_CART_LINES = 30;
export const isPackLine = (line: CartLine): line is PackLine => Boolean(line.pack_id);
export const isUnitLine = (line: CartLine): line is UnitLine => !line.pack_id && !line.variant_id;
export const cartLineKey = (line: Pick<CartLine, 'product_id' | 'pack_id' | 'variant_id'>) =>
  line.pack_id || line.variant_id ? JSON.stringify([line.product_id, line.pack_id ?? line.variant_id, Boolean(line.pack_id)]) : line.product_id;
export function orderItemImage(line: CartLine) {
  const image = line.image;
  return image && (isUnitLine(line) || image.startsWith('/api/media/')) ? image : '/placeholder.svg';
}
export const unitItems = (cart: CartLine[]) => cart.filter(isUnitLine).map(({ product_id, quantity }) => ({ product_id, quantity }));

export function parseQuantity(input: string) {
  const value = digits(input).trim();
  return /^\d+$/.test(value) ? Number(value) : NaN;
}

export function readCart(value: unknown): UnitLine[] {
  if (!Array.isArray(value)) return [];
  const lines = new Map<string, UnitLine>();
  for (const item of value) {
    if (!item || item.pack_id !== undefined || item.variant_id !== undefined) continue;
    if (!['product_id', 'name', 'image', 'slug', 'sku', 'size'].every(key => typeof item[key] === 'string')) continue;
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_UNIT_QUANTITY) continue;
    if (!Number.isSafeInteger(item.price) || item.price < 1 || !Number.isInteger(item.weight_mg) || item.weight_mg < 1) continue;
    if (!Number.isInteger(item.karat) || item.karat < 1 || item.karat > 24) continue;
    const previous = lines.get(item.product_id);
    if (!previous && lines.size >= MAX_CART_LINES) continue;
    lines.set(item.product_id, { ...item, quantity: Math.min(MAX_UNIT_QUANTITY, item.quantity + (previous?.quantity ?? 0)) });
  }
  return [...lines.values()];
}
