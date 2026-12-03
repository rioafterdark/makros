// Data operations shared by the views.
import { db, settings, setSetting } from './db.js';
import { uid, scale, sum, zero, addDays, round, kcalFromMacros, today } from './util.js';

export const state = { tab: 'today', date: today(), historyRange: 30, foodsTab: 'foods' };
let _render = () => {};
export function setRenderer(fn) { _render = fn; }
export function render() { return _render(); }

export function entryMacros(e) { return e.macros || zero(); }
export function totals(entries) { return sum(entries.map(entryMacros)); }

// Log a food (from the library or freshly fetched) into a day/slot.
export async function logFood(food, grams, date, slot) {
  if (!food.id) {
    food.id = uid();
    food.createdAt = Date.now();
  }
  food.lastUsed = Date.now();
  food.useCount = (food.useCount || 0) + 1;
  await db.put('foods', food);
  const entry = {
    id: uid(), date, slot, createdAt: Date.now(),
    foodId: food.id, name: food.name, brand: food.brand || '', grams: round(grams, 1), unit: food.unit === 'ml' ? 'ml' : 'g',
    per100: { ...food.per100 }, macros: roundM(scale(food.per100, grams)),
  };
  await db.put('entries', entry);
  return entry;
}

export async function logQuick(name, macros, date, slot) {
  const m = { ...zero(), ...macros };
  if (!m.kcal) m.kcal = kcalFromMacros(m);
  const entry = { id: uid(), date, slot, createdAt: Date.now(), quick: true, name: name || 'Quick add', grams: null, macros: roundM(m) };
  await db.put('entries', entry);
  return entry;
}

export async function updateEntryGrams(entry, grams, slot) {
  if (entry.per100) {
    entry.grams = round(grams, 1);
    entry.macros = roundM(scale(entry.per100, grams));
  }
  if (slot) entry.slot = slot;
  await db.put('entries', entry);
}

export function roundM(m) {
  return { kcal: round(m.kcal, 0), p: round(m.p, 1), c: round(m.c, 1), f: round(m.f, 1), fib: round(m.fib, 1) };
}

// Log a saved meal: each item becomes its own entry (editable afterwards).
export async function logMeal(meal, date, slot, factor = 1) {
  const foods = new Map((await db.all('foods')).map((f) => [f.id, f]));
  const out = [];
  for (const it of meal.items) {
    if (it.foodId && foods.has(it.foodId)) out.push(await logFood(foods.get(it.foodId), it.grams * factor, date, slot));
    else if (it.macros) {
      const m = {}; for (const k of Object.keys(it.macros)) m[k] = it.macros[k] * factor;
      out.push(await logQuick(it.name, m, date, slot));
    }
  }
  meal.lastUsed = Date.now();
  meal.useCount = (meal.useCount || 0) + 1;
  await db.put('meals', meal);
  return out;
}

// Copy entries to another day/slot. With `grams`, a single food entry is re-scaled to that amount.
export async function copyToDay(entries, toDate, slot = null, grams = null) {
  const out = entries.map((e, i) => {
    const c = { ...e, id: uid(), date: toDate, slot: slot || e.slot, createdAt: Date.now() + i };
    if (grams != null && e.per100) { c.grams = round(grams, 1); c.macros = roundM(scale(e.per100, grams)); }
    return c;
  });
  if (out.length) await db.putMany('entries', out);
  return out;
}

export async function copyEntries(fromDate, toDate, slot = null, toSlot = null) {
  const src = (await db.entriesFor(fromDate)).filter((e) => !slot || e.slot === slot);
  const copies = src.map((e) => ({ ...e, id: uid(), date: toDate, slot: toSlot || e.slot, createdAt: Date.now() }));
  if (copies.length) await db.putMany('entries', copies);
  return copies;
}

// Recipe → a food whose per-100 g comes from ingredients / cooked weight.
export async function syncRecipeFood(meal) {
  if (meal.type !== 'recipe') { await db.del('foods', meal.id); return; }
  const foods = new Map((await db.all('foods')).map((f) => [f.id, f]));
  const tot = mealTotals(meal, foods);
  const w = meal.cookedWeight || meal.items.reduce((a, it) => a + (it.grams || 0), 0) || 100;
  const per100 = {};
  for (const k of Object.keys(tot)) per100[k] = round((tot[k] * 100) / w, 2);
  const existing = foods.get(meal.id) || {};
  await db.put('foods', {
    ...existing, id: meal.id, name: meal.name, brand: 'Recipe', source: 'recipe', per100,
    servings: [{ label: `Whole recipe (${round(w)} g)`, grams: w }, ...(meal.portions > 1 ? [{ label: `1 of ${meal.portions} portions`, grams: round(w / meal.portions, 1) }] : [])],
    favourite: existing.favourite ?? meal.favourite ?? false, createdAt: existing.createdAt || Date.now(),
  });
}

export function mealTotals(meal, foodsMap) {
  return sum(meal.items.map((it) => {
    if (it.foodId && foodsMap.has(it.foodId)) return scale(foodsMap.get(it.foodId).per100, it.grams);
    return it.macros || zero();
  }));
}

// Map date -> kcal for every day that has entries, within [from, to].
export async function intakeMap(from = '2000-01-01', to = '2999-12-31') {
  const entries = await db.entriesRange(from, to);
  const m = new Map();
  for (const e of entries) m.set(e.date, (m.get(e.date) || 0) + (e.macros?.kcal || 0));
  return m;
}

export async function dailyTotals(from, to) {
  const entries = await db.entriesRange(from, to);
  const m = new Map();
  for (const e of entries) {
    const t = m.get(e.date) || zero();
    const em = entryMacros(e);
    for (const k of Object.keys(t)) t[k] += em[k] || 0;
    m.set(e.date, t);
  }
  return m;
}

export function slots() { return settings().slots; }
export function defaultSlot() {
  const h = new Date().getHours();
  const s = slots();
  if (s.length < 4) return s[0];
  return h < 11 ? s[0] : h < 16 ? s[1] : h < 21 ? s[2] : s[3];
}

export async function saveWeight(date, kg) {
  if (!kg) await db.del('weights', date);
  else await db.put('weights', { date, kg: round(kg, 2) });
}

export async function markCheckIn() {
  await setSetting('coach', { ...settings().coach, lastCheckIn: today() });
}

export { addDays };
