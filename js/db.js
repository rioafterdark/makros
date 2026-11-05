// IndexedDB storage. Everything lives on the device; use Backup in Settings to move it.
import { today } from './util.js';

const DB_NAME = 'makros';
const DB_VER = 1;
let _db;

function open() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('foods')) {
        const s = db.createObjectStore('foods', { keyPath: 'id' });
        s.createIndex('barcode', 'barcode', { unique: false });
      }
      if (!db.objectStoreNames.contains('meals')) db.createObjectStore('meals', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('entries')) {
        const s = db.createObjectStore('entries', { keyPath: 'id' });
        s.createIndex('date', 'date', { unique: false });
      }
      if (!db.objectStoreNames.contains('weights')) db.createObjectStore('weights', { keyPath: 'date' });
    };
    req.onsuccess = () => { _db = req.result; resolve(_db); };
    req.onerror = () => reject(req.error);
  });
}

function tx(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    const r = fn(s);
    if (r && 'onsuccess' in r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export const db = {
  get: (store, key) => tx(store, 'readonly', (s) => s.get(key)),
  all: (store) => tx(store, 'readonly', (s) => s.getAll()),
  put: (store, val) => tx(store, 'readwrite', (s) => s.put(val)),
  del: (store, key) => tx(store, 'readwrite', (s) => s.delete(key)),
  clear: (store) => tx(store, 'readwrite', (s) => s.clear()),
  putMany: (store, vals) => tx(store, 'readwrite', (s) => { vals.forEach((v) => s.put(v)); }),

  entriesFor: (date) => tx('entries', 'readonly', (s) => s.index('date').getAll(IDBKeyRange.only(date))),
  entriesRange: (from, to) => tx('entries', 'readonly', (s) => s.index('date').getAll(IDBKeyRange.bound(from, to))),
  weightsRange: (from, to) => tx('weights', 'readonly', (s) => s.getAll(IDBKeyRange.bound(from, to))),
  foodByBarcode: (code) => tx('foods', 'readonly', (s) => s.index('barcode').get(code)),
};

// ---- settings ----
export const DEFAULTS = {
  // Target history: each row applies from its date onward, so old days are judged by old targets.
  targets: [{ from: '2000-01-01', kcal: 2250, p: 200, c: 205, f: 70, fib: 38 }],
  slots: ['Breakfast', 'Lunch', 'Dinner', 'Snacks'],
  coach: {
    goal: 'lose',          // lose | maintain | gain
    ratePct: 0.75,         // % of body weight per week
    initialTdee: 3000,     // starting maintenance estimate until data takes over
    proteinG: 200,
    fatG: 70,
    fiberG: 38,
    lastCheckIn: null,
  },
  onboarded: false,
};

let cache = null;
export async function loadSettings() {
  const rows = await db.all('settings');
  const s = structuredClone(DEFAULTS);
  for (const r of rows) s[r.key] = r.value;
  s.coach = { ...DEFAULTS.coach, ...(s.coach || {}) };
  cache = s;
  return s;
}
export function settings() { return cache; }
export async function setSetting(key, value) {
  cache[key] = value;
  await db.put('settings', { key, value });
}

export function targetFor(date) {
  const rows = [...cache.targets].sort((a, b) => a.from.localeCompare(b.from));
  let t = rows[0];
  for (const r of rows) if (r.from <= date) t = r;
  return t;
}
export async function setTargetsFrom(date, t) {
  const rows = cache.targets.filter((r) => r.from !== date);
  rows.push({ from: date, kcal: Math.round(t.kcal), p: Math.round(t.p), c: Math.round(t.c), f: Math.round(t.f), fib: Math.round(t.fib) });
  await setSetting('targets', rows);
}

// ---- backup ----
export async function exportAll() {
  const [settingsRows, foods, meals, entries, weights] = await Promise.all(
    ['settings', 'foods', 'meals', 'entries', 'weights'].map((s) => db.all(s))
  );
  return { app: 'makros', version: 1, exportedAt: new Date().toISOString(), settings: settingsRows, foods, meals, entries, weights };
}
export async function importAll(data, { replace = true } = {}) {
  if (!data || data.app !== 'makros') throw new Error('Not a MAKROS backup file.');
  for (const s of ['settings', 'foods', 'meals', 'entries', 'weights']) {
    if (replace) await db.clear(s);
    if (Array.isArray(data[s]) && data[s].length) await db.putMany(s, data[s]);
  }
  await loadSettings();
}

export function backupStamp() { return today(); }
