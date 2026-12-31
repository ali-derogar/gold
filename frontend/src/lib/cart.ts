import { digits, type CartLine, type LegacyOrderLine, type OrderLine, type Variant } from './types';

export const MAX_UNIT_QUANTITY = 100000;
export const MAX_CART_LINES = 30;
export const isLegacyPackLine = (line: OrderLine): line is LegacyOrderLine => !('variant_id' in line) || 'pack_id' in line;
export const cartLineKey = (line: Pick<CartLine, 'product_id' | 'variant_id'>) =>
  JSON.stringify([line.product_id, line.variant_id]);
export const orderLineKey = (line: OrderLine) => 'variant_id' in line
  ? cartLineKey(line)
  : JSON.stringify([line.product_id, line.pack_id ?? '', line.size ?? '', line.color ?? '', line.weight_mg ?? 0, line.price]);
export const currentCartLines = (lines: OrderLine[]): CartLine[] =>
  lines.filter((line): line is CartLine => 'variant_id' in line);
export const cartItems = (cart: CartLine[]) => cart.map(({ product_id, variant_id, quantity }) => ({ product_id, variant_id, quantity }));

export function parseQuantity(input: string) {
  const value = digits(input).trim();
  return /^\d+$/.test(value) ? Number(value) : NaN;
}

export function variantLabel(variant: Pick<Variant, 'size' | 'weight_mg' | 'karat'>) {
  return [variant.size, `${new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 3 }).format(variant.weight_mg / 1000)} گرم`, `${variant.karat} عیار`]
    .filter(Boolean).join(' · ');
}

export function orderItemImage(line: OrderLine) {
  const image = line.image;
  return image && (isLegacyPackLine(line) || image.startsWith('/api/media/')) ? image : '/placeholder.svg';
}

export function readCart(value: unknown): CartLine[] {
  if (!Array.isArray(value)) return [];
  const lines = new Map<string, CartLine>();
  for (const item of value) {
    if (!item || typeof item.product_id !== 'string' || typeof item.variant_id !== 'string' || !item.variant_id) continue;
    if (!['name', 'image', 'slug', 'size'].every(key => typeof item[key] === 'string')) continue;
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_UNIT_QUANTITY) continue;
    if (!Number.isSafeInteger(item.price) || item.price < 1 || !Number.isInteger(item.weight_mg) || item.weight_mg < 1) continue;
    if (!Number.isInteger(item.karat) || item.karat < 1 || item.karat > 24) continue;
    const key = cartLineKey(item);
    const previous = lines.get(key);
    if (!previous && lines.size >= MAX_CART_LINES) continue;
    lines.set(key, { ...item, quantity: Math.min(MAX_UNIT_QUANTITY, item.quantity + (previous?.quantity ?? 0)) });
  }
  return [...lines.values()];
}
