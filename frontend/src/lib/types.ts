export interface Variant { id: string; size: string; weight_mg: number; karat: number; price: number; compare_price: number; stock: number }
export interface Product { id: string; slug: string; name: string; sku: string; category_id: string; price: number; compare_price: number; gold_price_per_gram?: number; tax_percent?: number; labor_percent?: number; profit_percent?: number; vat_percent?: number; discount_percent?: number; images: string[]; studio_model_url?: string | null; description: string; size_guide?: string; variants: Variant[]; active: boolean; featured: boolean; created_at?: string; revision?: number; demo?: boolean }
export interface Category { id: string; name: string; image: string; slug?: string; description?: string | null; parent_id?: string | null; is_active?: boolean; sort_order?: number; product_count?: number; children?: Category[] }
export interface Store {
  id: string; name: string; announcement: string; hero_image: string; editorial_images: string[]; logo: string;
  support_phone: string; support_email: string; contact_heading: string; contact_intro: string; working_hours: string; map_url: string; map_latitude?: number | null; map_longitude?: number | null; instagram: string; address: string; shipping_fee: number; free_shipping_threshold: number; about: string; development: boolean; payment_provider: string; payment_sandbox?: boolean; sms_provider?: string;
  home_hero_kicker?: string; home_hero_title?: string; home_hero_emphasis?: string; home_hero_description?: string; home_hero_primary_cta?: string; home_hero_secondary_cta?: string; home_hero_index?: string; home_hero_note_title?: string; home_hero_note_subtitle?: string; home_hero_image_alt?: string;
  home_ticker?: string; home_categories_kicker?: string; home_categories_title?: string; home_categories_emphasis?: string; home_categories_cta?: string;
  home_category_ids?: string[] | null;
  home_arrivals_kicker?: string; home_arrivals_title?: string; home_arrivals_description?: string; home_arrivals_cta?: string;
  home_editorial_kicker?: string; home_editorial_title?: string; home_editorial_emphasis?: string; home_editorial_description?: string; home_editorial_cta?: string; home_editorial_image_kickers?: string[]; home_editorial_image_titles?: string[]; home_editorial_image_alts?: string[];
  home_sale_kicker?: string; home_sale_title?: string; home_sale_emphasis?: string; home_sale_cta?: string; home_sale_description?: string; home_sale_product_cta?: string;
  home_manifesto_kicker?: string; home_manifesto_title?: string; home_manifesto_emphasis?: string; home_manifesto_description?: string; home_manifesto_cta?: string;
  home_promise_1_title?: string; home_promise_1_description?: string; home_promise_2_title?: string; home_promise_2_description?: string; home_promise_3_title?: string; home_promise_3_description?: string;
  home_show_ticker?: boolean; home_show_categories?: boolean; home_show_arrivals?: boolean; home_show_editorial?: boolean; home_show_sales?: boolean; home_show_manifesto?: boolean; home_show_promises?: boolean;
  header_motto?: string; header_sale_cta?: string; footer_cta_kicker?: string; footer_cta_title?: string; footer_cta_emphasis?: string; footer_cta_button?: string; footer_marquee?: string; footer_products_heading?: string; footer_guide_heading?: string; footer_contact_heading?: string; footer_copyright_label?: string;
  enamad_url?: string;
}
export interface Address { id?: string; name: string; phone: string; province: string; city: string; address: string; postal_code: string }
export interface User { id: string; name: string; phone: string; role: 'admin' | 'customer'; phone_verified: boolean; username?: string; email?: string; has_password?: boolean; addresses?: Address[]; default_address_id?: string }
interface LineDetails { product_id: string; quantity: number; name: string; image: string; price: number; slug: string; line_total?: number; sku?: string }
export interface CartLine extends LineDetails { variant_id: string; size: string; weight_mg: number; karat: number; compare_price?: number; available_quantity?: number }
export interface LegacyPackPart { color?: string; size?: string; quantity?: number }
export interface LegacyOrderLine extends LineDetails { pack_id?: string; parts?: LegacyPackPart[]; piece_count?: number; color?: string; size?: string; weight_mg?: number; karat?: number }
export type OrderLine = CartLine | LegacyOrderLine;
export interface Quote { items: CartLine[]; subtotal: number; shipping: number; discount: number; total: number; coupon: string }
export interface PaymentReview {
  state: 'waiting' | 'checking' | 'unconfirmed' | 'unavailable' | 'confirmed' | 'failed';
  last_checked_at: string | null;
  retry_at?: string | null;
  gateway_code: number | null;
  gateway_status: string | null;
  ref_id: string | null;
  sandbox: boolean;
  can_recheck: boolean;
}
export interface Order extends Omit<Quote, 'items'> { items: OrderLine[]; id: string; number: string; status: string; address: Address; created_at: string; expires_at: string; tracking_code: string; note: string; phone: string; payment?: { authority: string; ref_id?: string; provider: string; retryable?: boolean }; payment_review?: PaymentReview }
export interface PageData { items: Product[]; total: number; page: number; pages: number }
export interface OrderPage { items: Order[]; total: number; page: number; pages: number; counts: Record<string, number> }
export interface Paginated<T> { items: T[]; total: number; page: number; pages: number }
export interface Media { id: string; name: string; type: string; size: number; public: boolean; url: string }
export interface MusicTrack { id: string; title: string; url: string }
export interface AdminMusicTrack extends MusicTrack { deleting: boolean }
export interface Coupon { id: string; code: string; percent: number; min_total: number; max_discount: number; usage_limit: number; used: number; active: boolean; expires_at: string | null; effective_status?: 'usable' | 'inactive' | 'expired' | 'exhausted' }
export interface Ticket { id: string; subject: string; kind: 'question' | 'order'; status: 'open' | 'answered' | 'closed'; order_id: string; order_number: string; phone: string; name: string; created_at: string; updated_at: string; messages: { id: string; author: 'customer' | 'admin'; body: string; created_at: string }[] }
export interface AboutSection { id: string; type: 'text' | 'image' | 'team_members' | 'statistics'; label: string; is_active: boolean; show_in_footer?: boolean; sort_order: number; config: { title: string; body: string; image_url: string; caption: string; members: { name: string; role: string; bio: string; image_url: string }[]; values?: { label: string; value: number }[] }; created_at: string; updated_at: string }
export interface ContactInfo { heading: string; intro: string; address: string; phones: string[]; emails: string[]; working_hours: { day: string; hours: string }[]; map_url: string; map_latitude?: number | null; map_longitude?: number | null }
export interface ContactPageData { contact_info: ContactInfo; social_links: { instagram?: string } }
export interface ContactMessage { id: string; name: string; email: string; phone: string; subject: string; message: string; status: 'new' | 'read' | 'replied'; admin_note: string; created_at: string; updated_at: string; revision?: number }
const numberFormatter = new Intl.NumberFormat('fa-IR');
const dateFormatter = new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran' });
export const money = (value: number) => numberFormatter.format(value || 0);
export const grams = (weightMg: number) => new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 3 }).format((weightMg || 0) / 1000);
export const date = (value: string) => dateFormatter.format(new Date(value));
export const digits = (value: string) => value.replace(/[۰-۹٠-٩]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.includes(d) ? '۰۱۲۳۴۵۶۷۸۹'.indexOf(d) : '٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
export const normalizeMobile = (value: string) => digits(value).replace(/[\s-]+/g, '').replace(/^\+98/, '0');
export function flattenCategories(categories: Category[]): Category[] { return categories.flatMap(category => [category, ...flattenCategories(category.children || [])]); }
export function isClothingCategory(category: Category) { return category.id === 'clothing' || category.slug === 'clothing'; }
const categoryIndexCache = new WeakMap<Category[], Map<string, Category>>();
export function categoryLabel(categories: Category[], id: string): string {
  let byId = categoryIndexCache.get(categories);
  if (!byId) { byId = new Map(flattenCategories(categories).map(category => [category.id, category])); categoryIndexCache.set(categories, byId); }
  const names: string[] = [], seen = new Set<string>();
  let current = byId.get(id);
  while (current && !seen.has(current.id)) { seen.add(current.id); names.unshift(current.name); current = current.parent_id ? byId.get(current.parent_id) : undefined; }
  return names.join(' / ');
}
export const statuses: Record<string, string> = { pending: 'در انتظار پرداخت', starting: 'اتصال به درگاه', verifying: 'در حال تأیید پرداخت', paid: 'پرداخت شده', processing: 'در حال آماده‌سازی', shipped: 'ارسال شده', delivered: 'تحویل شده', cancelled: 'لغو شده', expired: 'منقضی شده' };
