// Small shared helpers.

export const MACROS = ['kcal', 'p', 'c', 'f', 'fib'];
export const MACRO_LABEL = { kcal: 'Calories', p: 'Protein', c: 'Carbs', f: 'Fat', fib: 'Fiber' };
export const MACRO_UNIT = { kcal: 'kcal', p: 'g', c: 'g', f: 'g', fib: 'g' };

export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---- dates (always local time, stored as YYYY-MM-DD) ----
export function ymd(d = new Date()) {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
export function parseYmd(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(s, n) {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}
export function daysBetween(a, b) {
  return Math.round((parseYmd(b) - parseYmd(a)) / 86400000);
}
export function today() { return ymd(); }

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function prettyDate(s) {
  const t = today();
  if (s === t) return 'Today';
  if (s === addDays(t, -1)) return 'Yesterday';
  if (s === addDays(t, 1)) return 'Tomorrow';
  const d = parseYmd(s);
  return `${WD[d.getDay()]} ${d.getDate()} ${MO[d.getMonth()]}`;
}
export function shortDate(s) {
  const d = parseYmd(s);
  return `${d.getDate()} ${MO[d.getMonth()]}`;
}
export function weekday(s) { return WD[parseYmd(s).getDay()]; }

// ---- macro math ----
export function zero() { return { kcal: 0, p: 0, c: 0, f: 0, fib: 0 }; }
export function add(a, b) {
  const r = zero();
  for (const k of MACROS) r[k] = (a[k] || 0) + (b[k] || 0);
  return r;
}
export function scale(per100, grams) {
  const r = zero();
  for (const k of MACROS) r[k] = ((per100[k] || 0) * grams) / 100;
  return r;
}
export function sum(list) { return list.reduce((acc, x) => add(acc, x), zero()); }
export function kcalFromMacros(m) { return (m.p || 0) * 4 + (m.c || 0) * 4 + (m.f || 0) * 9; }

export function round(n, d = 0) {
  const k = 10 ** d;
  return Math.round((Number(n) || 0) * k) / k;
}
export function fmt(n, d = 0) {
  return round(n, d).toLocaleString('en-GB', { minimumFractionDigits: 0, maximumFractionDigits: d });
}
export function num(v) {
  if (v === null || v === undefined || v === '') return 0;
  const n = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

// Unit a food or entry is measured in: grams (default) or millilitres.
export const U = (x) => (x && x.unit === 'ml' ? 'ml' : 'g');

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function debounce(fn, ms = 250) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function mean(arr) {
  const v = arr.filter((x) => Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN;
}

// Simple fuzzy-ish match: every word in query appears in the haystack.
export function matches(hay, q) {
  const h = hay.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  return q.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .split(/\s+/).filter(Boolean).every((w) => h.includes(w));
}
