import { db } from '../db.js';
import { esc, fmt, matches } from '../util.js';
import { ICON } from '../ui.js';
import { state, render, mealTotals } from '../logic.js';
import { openFoodForm, openMealBuilder, openScanner, openLabelReader, draftFromLabel } from '../sheets.js';

let query = '';

export async function renderFoods(view, top) {
  top.innerHTML = `<div class="seg" data-ft><button data-f="foods" class="${state.foodsTab === 'foods' ? 'on' : ''}">Foods</button><button data-f="meals" class="${state.foodsTab === 'meals' ? 'on' : ''}">Meals &amp; recipes</button></div>`;
  top.querySelector('[data-ft]').onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) { state.foodsTab = b.dataset.f; render(); } };

  const [foods, meals] = await Promise.all([db.all('foods'), db.all('meals')]);
  const fm = new Map(foods.map((f) => [f.id, f]));
  const isFoods = state.foodsTab === 'foods';

  let html = `<div class="searchbar" style="margin-bottom:10px">${ICON.search}<input class="input" type="search" data-q placeholder="Filter ${isFoods ? 'foods' : 'meals & recipes'}…" value="${esc(query)}"></div>
    <div class="row" style="margin-bottom:12px">
      ${isFoods ? `<button class="btn sm primary" data-new>New food</button><button class="btn sm" data-scan>Barcode</button><button class="btn sm" data-label>Read label</button>` : `<button class="btn sm primary" data-newmeal>New meal / recipe</button>`}
    </div><section class="card" style="padding:4px 14px"><div class="list" data-list></div></section>`;
  view.innerHTML = html;

  const list = view.querySelector('[data-list]');
  const draw = () => {
    if (isFoods) {
      const fl = foods.filter((f) => f.source !== 'recipe' && (!query || matches(`${f.name} ${f.brand || ''}`, query)))
        .sort((a, b) => (b.favourite - a.favourite) || a.name.localeCompare(b.name));
      list.innerHTML = fl.length ? fl.map((f) => `<button class="item" data-food="${f.id}"><div class="main">
          <div class="n">${f.favourite ? '<span class="gold">★</span> ' : ''}${esc(f.name)}${f.source === 'off' ? '<span class="badge">OFF</span>' : ''}</div>
          <div class="d">${f.brand ? esc(f.brand) + ' · ' : ''}100 ${f.unit || 'g'}: ${fmt(f.per100.kcal)} kcal · P ${fmt(f.per100.p, 1)} · C ${fmt(f.per100.c, 1)} · F ${fmt(f.per100.f, 1)}</div></div></button>`).join('')
        : `<div class="empty"><span class="glyph">M</span>${query ? 'No matches.' : 'Your food library is empty.<br>Foods you create, scan or find online are saved here.'}</div>`;
      list.querySelectorAll('[data-food]').forEach((b) => b.onclick = () => openFoodForm({ food: fm.get(b.dataset.food) }));
    } else {
      const ml = meals.filter((m) => !query || matches(m.name, query)).sort((a, b) => (b.favourite - a.favourite) || a.name.localeCompare(b.name));
      list.innerHTML = ml.length ? ml.map((m) => {
        const t = mealTotals(m, fm);
        return `<button class="item" data-meal="${m.id}"><div class="main">
          <div class="n">${m.favourite ? '<span class="gold">★</span> ' : ''}${esc(m.name)}<span class="badge">${m.type === 'recipe' ? 'Recipe' : 'Meal'}</span></div>
          <div class="d">${m.items.length} items · ${fmt(t.kcal)} kcal · P ${fmt(t.p)} · C ${fmt(t.c)} · F ${fmt(t.f)}${m.type === 'recipe' ? ' (whole batch)' : ''}</div></div></button>`;
      }).join('')
        : `<div class="empty"><span class="glyph">M</span>${query ? 'No matches.' : 'No meals yet.<br>Build one here, or use “Save as meal” on any day’s slot.'}</div>`;
      list.querySelectorAll('[data-meal]').forEach((b) => b.onclick = () => openMealBuilder({ meal: meals.find((m) => m.id === b.dataset.meal) }));
    }
  };
  draw();
  const qi = view.querySelector('[data-q]');
  qi.addEventListener('input', () => { query = qi.value.trim(); draw(); });
  view.querySelector('[data-new]')?.addEventListener('click', () => openFoodForm({}));
  view.querySelector('[data-newmeal]')?.addEventListener('click', () => openMealBuilder({}));
  view.querySelector('[data-scan]')?.addEventListener('click', () => openScanner({ library: true }));
  view.querySelector('[data-label]')?.addEventListener('click', () => openLabelReader({ onResult: (r) => openFoodForm({ draft: draftFromLabel(r), fromLabel: r }) }));
}
