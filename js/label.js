// Read a nutrition label from a photo, entirely on the phone.
// Text recognition: Tesseract (self-hosted in js/vendor/ocr, ~5 MB downloaded the first time, then cached).
// Parser: Portuguese / English / Spanish EU-style tables ("por 100 g" column first).
import { round, kcalFromMacros } from './util.js';

const BASE = new URL('./vendor/ocr/', import.meta.url).href;
let workerP = null;
let idleTimer = null;
let progressCb = null;

async function getWorker() {
  if (!workerP) {
    workerP = (async () => {
      const mod = await import('./vendor/ocr/tesseract.esm.min.js');
      const { createWorker } = mod.default || mod;
      const w = await createWorker(['por', 'eng'], 1 /* LSTM only */, {
        workerPath: BASE + 'worker.min.js',
        corePath: BASE + 'core',
        langPath: BASE + 'lang',
        workerBlobURL: false,
        logger: (m) => progressCb?.(m),
      });
      await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
      return w;
    })().catch((e) => { workerP = null; throw e; });
  }
  return workerP;
}

function scheduleIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(async () => {
    const p = workerP; workerP = null;
    try { (await p)?.terminate(); } catch { /* ignore */ }
  }, 90000);
}

// Downscale, greyscale and stretch contrast so small print reads better.
export async function prepareImage(file, maxSide = 2000) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('Could not open that image.'));
      i.src = url;
    });
    const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    // upscale small crops so letters are ~30 px tall
    const up = Math.max(img.naturalWidth, img.naturalHeight) < 1000 ? 1000 / Math.max(img.naturalWidth, img.naturalHeight) : 1;
    const k = s < 1 ? s : up;
    const w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h);
    const px = d.data;
    const hist = new Uint32Array(256);
    for (let i = 0; i < px.length; i += 4) {
      const y = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000;
      px[i] = y; hist[y | 0]++;
    }
    const total = w * h;
    let lo = 0, hi = 255, acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > total * 0.02) { lo = v; break; } }
    acc = 0;
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > total * 0.02) { hi = v; break; } }
    const span = Math.max(1, hi - lo);
    // dark labels with light text: invert so text is dark on light
    let mean = 0; for (let v = 0; v < 256; v++) mean += v * hist[v]; mean /= total;
    const invert = mean < 110;
    for (let i = 0; i < px.length; i += 4) {
      let y = ((px[i] - lo) * 255) / span;
      y = y < 0 ? 0 : y > 255 ? 255 : y;
      if (invert) y = 255 - y;
      px[i] = px[i + 1] = px[i + 2] = y;
    }
    g.putImageData(d, 0, 0);
    return c;
  } finally { URL.revokeObjectURL(url); }
}

export async function readLabel(file, onProgress) {
  progressCb = (m) => {
    if (m.status === 'recognizing text') onProgress?.('Reading label…', m.progress);
    else onProgress?.('Loading reader (first time takes a moment)…', null);
  };
  onProgress?.('Preparing photo…', null);
  const canvas = await prepareImage(file);
  const w = await getWorker();
  const { data } = await w.recognize(canvas);
  scheduleIdle();
  progressCb = null;
  return { text: data.text || '', ...parseLabel(data.text || '') };
}

// ------------------------------------------------------------------ parser
const NUM = /(<\s*)?(\d{1,4}(?:[.,]\d{1,2})?)/g;

function clean(text) {
  return text
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[|]/g, ' ')
    .replace(/(\d)\s*[,.]\s+(\d)/g, '$1.$2')   // "3, 5" -> "3.5"
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\d)\s*o\b/g, '$10')             // "1o" -> "10"
    .replace(/\bo[.,](\d)/g, '0.$1')           // "o,5" -> "0.5"
    // the unit "g" is often read as "9": "1,5 g" -> "1,59", "(125 g)" -> "(125 9)"
    .replace(/(\d+\.\d)9(?=\s|$)(?!\s*g\b)/gm, '$1 g')
    .replace(/(\d)\s9(?=[)\s]|$)/gm, '$1 g')
    .replace(/[ \t]+/g, ' ');
}

const SUB = /(saturad|saturat|dos quais|das quais|of which|de los cuales|de las cuales|acuca|acucar|sugar|azucar|monoinsat|polinsat|mono-|poly-|polio|amido|starch|polyols|poliois|trans)/;
const KEYS = {
  f: /^(?:[^a-z0-9]{0,3})(lipidos|gordura|gorduras|materia gorda|materias gordas|fat|total fat|grasas)\b/,
  c: /^(?:[^a-z0-9]{0,3})(hidratos de carbono|hidratos|carboidratos|carbohidratos|carbohydrate|carbohydrates|glucidos)/,
  fib: /^(?:[^a-z0-9]{0,3})(fibra|fibras|fibre|fiber|fibra alimentar|dietary fib)/,
  p: /^(?:[^a-z0-9]{0,3})(proteinas|proteina|protein|proteins|proteinas)/,
};

function numbersIn(s) {
  const out = [];
  let m;
  NUM.lastIndex = 0;
  while ((m = NUM.exec(s))) out.push({ v: parseFloat(m[2].replace(',', '.')), dec: /[.,]/.test(m[2]), raw: m[0], idx: m.index });
  return out;
}

export function parseLabel(rawText) {
  const text = clean(rawText);
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const res = { per100: {}, found: {}, unit: 'g', serving: null, notes: [] };

  // unit: "por 100 ml" / "per 100ml"
  if (/100\s*ml/.test(text) && !/100\s*g\b/.test(text)) res.unit = 'ml';

  // ---- energy
  let kcal = null;
  const kc = [...text.matchAll(/(\d{1,4}(?:\.\d)?)\s*k\s?c\s?a\s?l/g)].map((m) => parseFloat(m[1]));
  if (kc.length) kcal = kc[0];
  if (kcal == null) {
    for (let i = 0; i < lines.length; i++) {
      if (!/(energ|valor energetico|calor)/.test(lines[i])) continue;
      const seg = lines[i] + ' ' + (lines[i + 1] || '');
      const ns = numbersIn(seg).map((n) => n.v).filter((v) => v > 0);
      for (let j = 0; j + 1 < ns.length; j++) {
        const r = ns[j] / ns[j + 1];
        if (r > 4.0 && r < 4.3) { kcal = ns[j + 1]; break; }
      }
      if (kcal == null) {
        const kj = seg.match(/(\d{2,4}(?:\.\d)?)\s*kj/);
        if (kj) kcal = round(parseFloat(kj[1]) / 4.184, 0);
      }
      if (kcal != null) break;
    }
  }
  if (kcal != null) { res.per100.kcal = kcal; res.found.kcal = true; }

  // ---- macros: first number after the keyword on its line (or the next line)
  const raw = {};
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    for (const [k, re] of Object.entries(KEYS)) {
      if (raw[k]) continue;
      const m = l.match(re);
      if (!m) continue;
      if (SUB.test(l.slice(0, 40)) && k !== 'fib') continue;
      let rest = l.slice(m.index + m[0].length);
      let ns = numbersIn(rest);
      if (!ns.length && lines[i + 1] && /^[<\d]/.test(lines[i + 1])) ns = numbersIn(lines[i + 1]);
      if (ns.length) raw[k] = ns[0];
    }
  }
  for (const k of ['p', 'c', 'f', 'fib']) {
    if (raw[k]) {
      let v = raw[k].v;
      if (v > 100 && /9$/.test(raw[k].raw.trim())) v = Math.floor(v / 10); // "13 g" read as "139"
      else if (v > 100) v = v / 10; // lost decimal point
      res.per100[k] = v; res.found[k] = true;
    }
  }

  // ---- reconcile calories with the macros
  if (res.found.kcal && res.found.p && res.found.c && res.found.f) {
    const ks = ['p', 'c', 'f'];
    const err = (t) => Math.abs(kcalFromMacros(t) - res.per100.kcal) / Math.max(1, res.per100.kcal);
    if (err(res.per100) > 0.25) {
      // 1) a dropped decimal point in one or more macros ("35 g" for "3,5 g")
      let best = null;
      for (let mask = 1; mask < 8; mask++) {
        const t = { ...res.per100 };
        let ok = true;
        ks.forEach((k, b) => { if (mask & (1 << b)) { if (raw[k].dec || raw[k].v < 10) ok = false; t[k] = raw[k].v / 10; } });
        if (ok && err(t) <= 0.1 && (!best || err(t) < err(best.t))) best = { t, mask };
      }
      if (best) {
        ks.forEach((k, b) => { if (best.mask & (1 << b)) res.notes.push(`Assumed a missing decimal point in ${k === 'p' ? 'protein' : k === 'c' ? 'carbs' : 'fat'}.`); });
        Object.assign(res.per100, { p: best.t.p, c: best.t.c, f: best.t.f });
      } else {
        // 2) the calorie figure lost a digit ("75" for "375"): trust the macros
        const calc = kcalFromMacros(res.per100);
        const cands = [res.per100.kcal * 10];
        for (let d = 1; d <= 9; d++) cands.push(d * (res.per100.kcal < 100 ? 100 : 1000) + res.per100.kcal);
        const fix = cands.find((v) => Math.abs(v - calc) / calc <= 0.15);
        res.per100.kcal = fix ?? round(calc, 0);
        res.notes.push(fix ? 'Calories were partly unreadable — corrected using the macros. Check them.' : 'Calories didn\'t match the macros — calculated from the macros instead. Check them.');
      }
    }
  }

  if (!res.found.kcal && (res.found.p || res.found.c || res.found.f)) {
    res.per100.kcal = round(kcalFromMacros(res.per100), 0);
    res.notes.push('Calories calculated from the macros (not read from the label).');
  }
  for (const k of ['kcal', 'p', 'c', 'f', 'fib']) if (res.per100[k] == null) res.per100[k] = 0;

  // ---- serving size: "por porção (30 g)", "per serving 30g", "dose de 25 g"
  const sv = text.match(/(?:porcao|porcoes|dose|serving|portion|racion|unidade|embalagem)[^\d\n]{0,18}(\d{1,4}(?:\.\d)?)\s*(g|ml)\b/)
    || text.match(/(?:per|por|\/)\s*(\d{1,4}(?:\.\d)?)\s*(g|ml)\s*(?:serving|portion|porcao|dose|racion)/);
  if (sv) {
    const g = parseFloat(sv[1]);
    if (g > 0 && g !== 100) res.serving = { grams: g, unit: sv[2] };
  }

  // ---- confidence
  const n = ['kcal', 'p', 'c', 'f'].filter((k) => res.found[k]).length;
  const calc = kcalFromMacros(res.per100);
  res.consistent = res.found.kcal && n === 4 ? Math.abs(calc - res.per100.kcal) <= Math.max(25, res.per100.kcal * 0.15) : null;
  res.ok = n >= 2;
  return res;
}
