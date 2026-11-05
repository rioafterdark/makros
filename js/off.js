// Open Food Facts (free, open database — https://world.openfoodfacts.org) + barcode scanner.
import { round } from './util.js';

const BASE = 'https://world.openfoodfacts.org';
const FIELDS = 'code,product_name,product_name_pt,product_name_en,generic_name,brands,nutriments,serving_size,serving_quantity,quantity';

function per100(n = {}) {
  let kcal = n['energy-kcal_100g'];
  if (kcal == null && n['energy_100g'] != null) kcal = n['energy_100g'] / 4.184; // kJ → kcal
  const p = n['proteins_100g'] ?? 0;
  const c = n['carbohydrates_100g'] ?? 0;
  const f = n['fat_100g'] ?? 0;
  if (kcal == null) kcal = p * 4 + c * 4 + f * 9;
  return { kcal: round(kcal, 1), p: round(p, 1), c: round(c, 1), f: round(f, 1), fib: round(n['fiber_100g'] ?? 0, 1) };
}

export function normalize(prod) {
  const name = prod.product_name_pt || prod.product_name || prod.product_name_en || prod.generic_name || 'Unnamed product';
  const servings = [];
  const sq = parseFloat(prod.serving_quantity);
  if (sq > 0) servings.push({ label: prod.serving_size || `${sq} g serving`, grams: sq });
  return {
    name: name.trim(),
    brand: (prod.brands || '').split(',')[0].trim(),
    barcode: prod.code || '',
    per100: per100(prod.nutriments),
    servings,
    hasNutrition: !!(prod.nutriments && (prod.nutriments['energy-kcal_100g'] != null || prod.nutriments['energy_100g'] != null || prod.nutriments['proteins_100g'] != null)),
    source: 'off',
  };
}

async function getJSON(url, ms = 12000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (r.status === 429) throw new Error('Open Food Facts is rate-limiting searches. Wait a minute and try again.');
    if (!r.ok) throw new Error(`Open Food Facts answered ${r.status}.`);
    return await r.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Open Food Facts took too long to answer.');
    if (e instanceof TypeError) throw new Error('No connection to Open Food Facts.');
    throw e;
  } finally { clearTimeout(t); }
}

export async function lookupBarcode(code) {
  const j = await getJSON(`${BASE}/api/v2/product/${encodeURIComponent(code)}.json?fields=${FIELDS}`);
  if (j.status !== 1 || !j.product) return null;
  return normalize({ ...j.product, code: j.product.code || code });
}

// Search is limited by OFF to ~10 requests/minute, so the UI only calls it on submit.
export async function search(q, { portugalOnly = false } = {}) {
  const params = new URLSearchParams({
    search_terms: q, search_simple: '1', action: 'process', json: '1', page_size: '25', fields: FIELDS, lc: 'pt',
  });
  if (portugalOnly) {
    params.set('tagtype_0', 'countries'); params.set('tag_contains_0', 'contains'); params.set('tag_0', 'portugal');
  }
  const j = await getJSON(`${BASE}/cgi/search.pl?${params}`);
  return (j.products || []).map(normalize).filter((p) => p.hasNutrition);
}

// ---- scanner ----
// Uses the native BarcodeDetector where it exists (Chrome/Android); otherwise a bundled ZXing reader (iOS Safari).
export async function startScanner(video, onCode) {
  let stopped = false;
  const formats = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
  if ('BarcodeDetector' in window) {
    try {
      const supported = await window.BarcodeDetector.getSupportedFormats();
      if (formats.some((f) => supported.includes(f))) {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        video.srcObject = stream;
        await video.play();
        const det = new window.BarcodeDetector({ formats: formats.filter((f) => supported.includes(f)) });
        const loop = async () => {
          if (stopped) return;
          try {
            const codes = await det.detect(video);
            if (codes.length) { onCode(codes[0].rawValue); return; }
          } catch { /* frame not ready */ }
          setTimeout(loop, 180);
        };
        loop();
        return () => { stopped = true; stream.getTracks().forEach((t) => t.stop()); video.srcObject = null; };
      }
    } catch (e) {
      if (e.name === 'NotAllowedError') throw new Error('Camera permission was refused.');
    }
  }
  const { BrowserMultiFormatReader } = await import('./vendor/zxing.js');
  const reader = new BrowserMultiFormatReader();
  const controls = await reader.decodeFromConstraints(
    { video: { facingMode: 'environment' }, audio: false }, video,
    (result) => { if (result && !stopped) { stopped = true; onCode(result.getText()); } }
  );
  return () => { stopped = true; controls.stop(); };
}
