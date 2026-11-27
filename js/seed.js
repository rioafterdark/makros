// Built-in favourites (Rui's usual foods). Added once per device on startup.
// A seed that has been added before is never added again, so foods you delete stay deleted.
// To add more later: append to SEED_FOODS with a new unique id, then bump VERSION in sw.js.
import { db, settings, setSetting } from './db.js';
import { round, MACROS } from './util.js';

// Each food is written the way it appears on the label: `per` g/ml with those macros.
// `unit` is 'g' or 'ml'. `servings` are quick-pick amounts in that unit.
const RAW = [
  { id: 'seed-mimosa-proteina', name: 'Leite Proteína sem Lactose', brand: 'Mimosa', unit: 'ml',
    per: 250, kcal: 150, p: 25, c: 11, f: 0.5, fib: 0.35, servings: [['1 garrafa', 250]] },
  { id: 'seed-pudim-proteina', name: 'Pudim +Proteína', brand: 'Continente', unit: 'g',
    per: 200, kcal: 158, p: 20, c: 13.4, f: 2.6, fib: 0, servings: [['1 pudim', 200]] },
  { id: 'seed-hamburguer-bovino', name: 'Hambúrguer de Bovino', brand: 'Continente', unit: 'g',
    per: 120, kcal: 172.8, p: 22.8, c: 5.16, f: 6.6, fib: 0, servings: [['1 hambúrguer', 120]] },
  // Spreadsheet said 118 kcal; USDA for a medium banana (118 g) is 105 kcal with these macros.
  { id: 'seed-banana', name: 'Banana', brand: '', unit: 'g',
    per: 118, kcal: 105, p: 1.3, c: 27, f: 0.4, fib: 3.1, servings: [['1 banana média', 118]] },
  { id: 'seed-maca', name: 'Maçã', brand: '', unit: 'g',
    per: 182, kcal: 95, p: 0.5, c: 25, f: 0.3, fib: 3.5, servings: [['1 maçã média', 182]] },
  { id: 'seed-arroz-integral-cigala', name: 'Arroz Integral Pronto a Comer', brand: 'Cigala', unit: 'g',
    per: 125, kcal: 228.75, p: 6.125, c: 38.75, f: 4.75, fib: 1.875, servings: [['1 copo', 125]] },
  { id: 'seed-peito-frango', name: 'Peito de frango cozinhado, sem pele', brand: '', unit: 'g',
    per: 100, kcal: 165, p: 31, c: 0, f: 3.6, fib: 0, servings: [] },
  { id: 'seed-caseina-zumub', name: 'Caseína (pó)', brand: 'Zumub', unit: 'g',
    per: 30, kcal: 109, p: 23, c: 1.8, f: 0.8, fib: 0.5, servings: [['1 dose', 30]] },
  // Values are for raw sweet potato: weigh before air-frying.
  { id: 'seed-batata-doce-fries', name: 'Batata-doce fries (air fryer) — pesar crua', brand: '', unit: 'g',
    per: 100, kcal: 86, p: 1.6, c: 20.1, f: 0.1, fib: 3, servings: [] },
  { id: 'seed-massa-cozida', name: 'Massa cozida', brand: '', unit: 'g',
    per: 100, kcal: 158, p: 5.8, c: 31, f: 0.9, fib: 1.8, servings: [] },
  { id: 'seed-santal-laranja-cenoura', name: 'Santal Laranja Cenoura', brand: 'Santal', unit: 'ml',
    per: 100, kcal: 15, p: 0.1, c: 3.6, f: 0, fib: 0, servings: [['1 copo', 200]] },
];

export const SEED_FOODS = RAW.map((r) => {
  const per100 = {};
  for (const k of MACROS) per100[k] = round((r[k] * 100) / r.per, 2);
  return {
    id: r.id, name: r.name, brand: r.brand, unit: r.unit, barcode: '', per100,
    servings: r.servings.map(([label, grams]) => ({ label, grams })),
    favourite: true, source: 'custom',
  };
});

const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

export async function applySeeds() {
  const done = new Set(settings().seeded || []);
  const todo = SEED_FOODS.filter((f) => !done.has(f.id));
  if (!todo.length) return 0;
  const existing = await db.all('foods');
  const byName = new Map(existing.map((f) => [norm(f.name), f]));
  let added = 0;
  for (const seed of todo) {
    const same = existing.find((f) => f.id === seed.id) || byName.get(norm(seed.name));
    if (same) {
      // Already have it (maybe typed in by hand): just make sure it's a favourite.
      if (!same.favourite) await db.put('foods', { ...same, favourite: true });
    } else {
      await db.put('foods', { ...seed, createdAt: Date.now() });
      added++;
    }
    done.add(seed.id);
  }
  await setSetting('seeded', [...done]);
  return added;
}
