import { digits } from './types';
const dayMs = 86400000;
export const MIN_JALALI_YEAR = 1000;
export const MAX_JALALI_YEAR = 2000;
const formatter = new Intl.DateTimeFormat('en-u-ca-persian-nu-latn', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC' });
export function jalaliParts(iso: string) {
  const parts = formatter.formatToParts(new Date(iso.slice(0, 10) + 'T12:00:00Z'));
  return ['year', 'month', 'day'].map(key => Number(parts.find(p => p.type === key)?.value));
}
export function isISODate(iso: string) { return /^\d{4}-\d{2}-\d{2}$/.test(iso) && Number.isFinite(Date.parse(iso+'T12:00:00Z')) && new Date(iso+'T12:00:00Z').toISOString().slice(0,10) === iso; }
export function jalaliText(iso: string) { return isISODate(iso) ? jalaliParts(iso).map((n, i) => String(n).padStart(i ? 2 : 4, '0')).join('/') : iso; }
export function fromJalali(input: string): string | null {
  const match = digits(input).trim().match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (!match) return null;
  const [y, m, d] = match.slice(1).map(Number);
  if (y < MIN_JALALI_YEAR || y > MAX_JALALI_YEAR || m < 1 || m > 12 || d < 1 || d > 31) return null;
  // Search real calendar days; this also rejects non-existent Esfand dates.
  let low = Math.floor(Date.UTC(y + 621, 0, 1) / dayMs), high = Math.floor(Date.UTC(y + 622, 11, 31) / dayMs);
  const target = y * 10000 + m * 100 + d;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2), iso = new Date(mid * dayMs).toISOString().slice(0, 10);
    const [jy, jm, jd] = jalaliParts(iso), value = jy * 10000 + jm * 100 + jd;
    if (value === target) return iso;
    if (value < target) low = mid + 1; else high = mid - 1;
  }
  return null;
}
export function addDays(iso: string, days: number) { return new Date(Date.parse(iso + 'T12:00:00Z') + days * dayMs).toISOString().slice(0, 10); }
export function iranLocal(value = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(value);
  const get = (type: string) => parts.find(p => p.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}
export function iranToday() { return iranLocal().slice(0, 10); }
export function iranToISO(day: string, time: string) {
  const wall = Date.parse(`${day}T${time}:00Z`);
  let guess = wall;
  for (let i = 0; i < 3; i++) guess += wall - Date.parse(iranLocal(new Date(guess)) + ':00Z');
  return iranLocal(new Date(guess)) === `${day}T${time}` ? new Date(guess).toISOString() : null;
}
