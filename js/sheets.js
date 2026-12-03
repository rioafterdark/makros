// All bottom-sheet flows: add food, amount, scan, quick add, food form, meal builder, check-in, welcome.
import { db, settings, setSetting, setTargetsFrom, targetFor } from './db.js';
import { openSheet, closeSheet, toast, confirmSheet, ICON } from './ui.js';
import { esc, fmt, num, round, scale, sum, zero, matches, uid, today, kcalFromMacros, MACROS, U, prettyDate, addDays } from './util.js';
import { readLabel } from './label.js';
import { lookupBarcode, search as offSearch, startScanner } from './off.js';
import {
  state, render, logFood, logQuick, logMeal, updateEntryGrams, slots, defaultSlot,
  mealTotals, syncRecipeFood, intakeMap, saveWeight, markCheckIn, copyToDay,
} from './logic.js';
import { currentState, recommend, KCAL_PER_KG } from './coach.js';

const per100Line = (p) => `${fmt(p.kcal)} kcal · P ${fmt(p.p, 1)} · C ${fmt(p.c, 1)} · F ${fmt(p.f, 1)}`;

function slotSelect(cur) {
  return `<select class="input" data-slot>${slots().map((s) => `<option ${s === cur ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>`;
}

function previewHTML(m) {
  return `<div class="macro-preview">
    <div><b>${fmt(m.kcal)}</b><span>kcal</span></div>
    <div><b class="gold">${fmt(m.p, 1)}</b><span>Protein</span></div>
    <div><b>${fmt(m.c, 1)}</b><span>Carbs</span></div>
    <div><b>${fmt(m.f, 1)}</b><span>Fat</span></div>
    <div><b>${fmt(m.fib, 1)}</b><span>Fiber</span></div></div>`;
}

async function toggleFav(store, obj) {
  obj.favourite = !obj.favourite;
  await db.put(store, obj);
  if (store === 'meals' && obj.type === 'recipe') {
    const f = await db.get('foods', obj.id);
    if (f) { f.favourite = obj.favourite; await db.put('foods', f); }
  }
  if (store === 'foods' && obj.source === 'recipe') {
    const m = await db.get('meals', obj.id);
    if (m) { m.favourite = obj.favourite; await db.put('meals', m); }
  }
  return obj.favourite;
}

// ================================================================== ADD
export function openAdd({ date = state.date, slot = defaultSlot(), pick = false, onPick } = {}) {
  let tab = 'fav';
  let q = '';
  let online = [];
  let ptOnly = false;
  const tabs = pick
    ? [['fav', 'Favourites'], ['history', 'History'], ['foods', 'My foods'], ['online', 'Online']]
    : [['fav', 'Favourites'], ['history', 'History'], ['foods', 'My foods'], ['meals', 'Meals'], ['online', 'Online']];
  const afterPick = (fd, g) => { if (pick) { onPick(fd, g); closeAdd?.(); } };
  let closeAdd = null;

  openSheet({
    title: pick ? 'Add ingredient' : `Add to ${slot}`,
    body: `
      <div class="searchbar">${ICON.search}<input class="input" type="search" placeholder="Search your foods…" data-q autocomplete="off" autofocus></div>
      <div class="row wrap" style="margin:10px 0">
        <button class="btn sm" data-scan>${iconInline(ICON.scan)} Barcode</button>
        <button class="btn sm" data-label>${iconInline(ICON.camera)} Label</button>
        ${pick ? '' : `<button class="btn sm" data-quick>${iconInline(ICON.bolt)} Quick add</button>`}
        <button class="btn sm" data-new>${iconInline(ICON.plus)} New food</button>
      </div>
      <div class="chips" data-tabs>${tabs.map(([k, l]) => `<button class="chip ${k === tab ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>
      <div data-results style="margin-top:6px"></div>`,
    onMount: async (el, close) => {
      closeAdd = close;
      const res = el.querySelector('[data-results]');
      const qi = el.querySelector('[data-q]');
      // open on History when there are no favourites yet
      if (!(await db.all('foods')).some((f) => f.favourite)) tab = 'history';

      const draw = async () => {
        el.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
        qi.placeholder = tab === 'online' ? 'Search Open Food Facts…' : tab === 'history' ? 'Search your history…' : 'Search your foods…';
        if (tab === 'online') return drawOnline();
        if (tab === 'history') return drawHistory();
        const [foods, meals] = await Promise.all([db.all('foods'), pick ? [] : db.all('meals')]);
        let fl = foods, ml = meals.filter((m) => m.type !== 'recipe');
        if (q) { fl = fl.filter((f) => matches(`${f.name} ${f.brand || ''}`, q)); ml = ml.filter((m) => matches(m.name, q)); }
        if (tab === 'fav') { fl = fl.filter((f) => f.favourite); ml = ml.filter((m) => m.favourite); }
        else if (tab === 'foods') { ml = []; }
        else if (tab === 'meals') { fl = []; }
        fl.sort((a, b) => (b.favourite - a.favourite) || (b.useCount || 0) - (a.useCount || 0) || a.name.localeCompare(b.name));
        ml.sort((a, b) => (b.favourite - a.favourite) || a.name.localeCompare(b.name));
        const fm = new Map(foods.map((f) => [f.id, f]));
        let html = '';
        for (const m of ml) {
          const t = mealTotals(m, fm);
          html += `<div class="item" data-meal="${m.id}" role="button" tabindex="0"><div class="main"><div class="n">${esc(m.name)}<span class="badge">Meal</span></div>
            <div class="d">${m.items.length} items · ${fmt(t.kcal)} kcal · P ${fmt(t.p)}</div></div>
            <button class="icon-btn star ${m.favourite ? 'on' : ''}" data-favm="${m.id}" aria-label="Favourite">${ICON.star}</button></div>`;
        }
        for (const f of fl) {
          const sv = f.servings?.[0];
          const line = sv && f.source !== 'recipe' ? `${esc(sv.label)}: ${fmt(scale(f.per100, sv.grams).kcal)} kcal · P ${fmt(scale(f.per100, sv.grams).p, 1)}` : `100 ${U(f)}: ${per100Line(f.per100)}`;
          html += `<div class="item" data-food="${f.id}" role="button" tabindex="0"><div class="main"><div class="n">${esc(f.name)}${f.source === 'recipe' ? '<span class="badge">Recipe</span>' : ''}</div>
            <div class="d">${f.brand && f.source !== 'recipe' ? esc(f.brand) + ' · ' : ''}${line}</div></div>
            <button class="icon-btn star ${f.favourite ? 'on' : ''}" data-favf="${f.id}" aria-label="Favourite">${ICON.star}</button></div>`;
        }
        if (!html) {
          const msg = q ? `Nothing saved matches “${esc(q)}”.` : tab === 'fav' ? 'Star foods and meals to keep them here.' : tab === 'meals' ? 'Build meals in Foods → Meals & recipes.' : 'Foods you create or log will show up here.';
          html = `<div class="empty">${msg}${q ? `<div style="margin-top:12px"><button class="btn gold sm" data-goonline>Search Open Food Facts</button></div>` : ''}</div>`;
        }
        res.innerHTML = `<div class="list">${html}</div>`;
        res.querySelector('[data-goonline]')?.addEventListener('click', () => { tab = 'online'; draw(); runOnline(); });
        res.querySelectorAll('[data-food]').forEach((n) => n.addEventListener('click', (e) => {
          if (e.target.closest('.star')) return;
          const f = fm.get(n.dataset.food);
          openAmount({ food: f, date, slot, pick, onDone: afterPick });
        }));
        res.querySelectorAll('[data-meal]').forEach((n) => n.addEventListener('click', (e) => {
          if (e.target.closest('.star')) return;
          openMealLog(meals.find((m) => m.id === n.dataset.meal), date, slot, close);
        }));
        res.querySelectorAll('[data-favf]').forEach((b) => b.addEventListener('click', async (e) => {
          e.stopPropagation(); b.classList.toggle('on', await toggleFav('foods', fm.get(b.dataset.favf)));
        }));
        res.querySelectorAll('[data-favm]').forEach((b) => b.addEventListener('click', async (e) => {
          e.stopPropagation(); b.classList.toggle('on', await toggleFav('meals', meals.find((m) => m.id === b.dataset.favm)));
        }));
      };

      // History: the last 15 things you logged that aren't favourites (same amount, one tap)
      const drawHistory = async () => {
        const [foods, entries] = await Promise.all([db.all('foods'), db.entriesRange(addDays(today(), -120), addDays(today(), 1))]);
        const fm = new Map(foods.map((f) => [f.id, f]));
        entries.sort((a, b) => b.createdAt - a.createdAt);
        const seen = new Set();
        const list = [];
        for (const e of entries) {
          if (list.length >= 15) break;
          const food = e.foodId ? fm.get(e.foodId) : null;
          if (food?.favourite) continue;
          if (pick && !e.per100) continue;
          if (q && !matches(`${e.name} ${e.brand || ''}`, q)) continue;
          const key = e.foodId ? `${e.foodId}|${e.grams}` : `q|${e.name}|${e.macros?.kcal}`;
          if (seen.has(key)) continue;
          seen.add(key);
          list.push(e);
        }
        res.innerHTML = list.length ? `<div class="list">${list.map((e, i) => `<div class="item" data-h="${i}" role="button" tabindex="0"><div class="main">
            <div class="n">${esc(e.name)}${e.per100 ? '' : '<span class="badge">Quick</span>'}</div>
            <div class="d">${e.grams ? `${fmt(e.grams)} ${e.unit || 'g'} · ` : ''}${fmt(e.macros.kcal)} kcal · P ${fmt(e.macros.p)} · ${prettyDate(e.date)}, ${esc(e.slot)}</div></div>
            ${e.foodId && fm.has(e.foodId) ? `<button class="icon-btn star" data-hfav="${e.foodId}" aria-label="Add to favourites">${ICON.star}</button>` : ''}</div>`).join('')}</div>
            <p class="small muted" style="margin:8px 4px 0">Last ${list.length} logged items that aren't favourites. Tap to log again with the same amount.</p>`
          : `<div class="empty">${q ? `Nothing in your history matches “${esc(q)}”.` : 'Nothing here yet — items you log (apart from favourites) show up here.'}</div>`;
        res.querySelectorAll('[data-h]').forEach((n) => n.addEventListener('click', (ev) => {
          if (ev.target.closest('.star')) return;
          const e = list[+n.dataset.h];
          if (!e.per100) { openQuick({ date, slot, preset: e }); return; }
          const food = fm.get(e.foodId) || { name: e.name, brand: e.brand, per100: e.per100, unit: e.unit, servings: [] };
          openAmount({ food, date, slot, pick, grams: e.grams, onDone: afterPick });
        }));
        res.querySelectorAll('[data-hfav]').forEach((b) => b.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          const f = fm.get(b.dataset.hfav);
          b.classList.toggle('on', await toggleFav('foods', f));
          toast(f.favourite ? `${f.name} added to favourites` : 'Removed from favourites');
        }));
      };

      const drawOnline = () => {
        let html = `<label class="row small muted" style="margin:8px 0"><input type="checkbox" data-pt ${ptOnly ? 'checked' : ''}> Only products sold in Portugal</label>`;
        if (!q) html += `<div class="empty">Type a product and press Search.<br><span class="small">Data: Open Food Facts (open database). Check labels — entries are crowd-sourced.</span></div>`;
        else html += `<button class="btn gold block" data-run>Search “${esc(q)}”</button>`;
        if (online.length) {
          html += `<div class="list" style="margin-top:6px">${online.map((p, i) => `<div class="item" data-off="${i}" role="button" tabindex="0"><div class="main">
            <div class="n">${esc(p.name)}</div><div class="d">${p.brand ? esc(p.brand) + ' · ' : ''}100 g: ${per100Line(p.per100)}</div></div></div>`).join('')}</div>`;
        }
        res.innerHTML = html;
        res.querySelector('[data-pt]').onchange = (e) => { ptOnly = e.target.checked; };
        res.querySelector('[data-run]')?.addEventListener('click', runOnline);
        res.querySelectorAll('[data-off]').forEach((n) => n.addEventListener('click', async () => {
          let food = online[+n.dataset.off];
          if (food.barcode) { const ex = await db.foodByBarcode(food.barcode); if (ex) food = ex; }
          openAmount({ food: { ...food }, date, slot, pick, onDone: afterPick });
        }));
      };

      const runOnline = async () => {
        if (!q) return;
        res.innerHTML = '<div class="empty">Searching Open Food Facts…</div>';
        try {
          online = await offSearch(q, { portugalOnly: ptOnly });
          drawOnline();
          if (!online.length) res.insertAdjacentHTML('beforeend', '<div class="empty">No products with nutrition data found. Try another wording, or create the food from its label.</div>');
        } catch (e) {
          drawOnline();
          res.insertAdjacentHTML('beforeend', `<div class="empty">${esc(e.message)}</div>`);
        }
      };

      let t;
      qi.addEventListener('input', () => { q = qi.value.trim(); clearTimeout(t); t = setTimeout(() => { if (tab === 'online') { online = []; drawOnline(); } else draw(); }, 120); });
      qi.addEventListener('keydown', (e) => { if (e.key === 'Enter' && tab === 'online') runOnline(); });
      el.querySelector('[data-tabs]').addEventListener('click', (e) => {
        const b = e.target.closest('[data-tab]'); if (!b) return;
        tab = b.dataset.tab; draw();
      });
      el.querySelector('[data-scan]').onclick = () => openScanner({ date, slot, pick, onDone: afterPick });
      el.querySelector('[data-label]').onclick = () => openLabelReader({
        onResult: (r) => openFoodForm({ draft: draftFromLabel(r), fromLabel: r, onSaved: (f) => openAmount({ food: f, date, slot, pick, onDone: afterPick }) }),
      });
      el.querySelector('[data-quick]')?.addEventListener('click', () => openQuick({ date, slot }));
      el.querySelector('[data-new]').onclick = () => openFoodForm({ onSaved: (f) => openAmount({ food: f, date, slot, pick, onDone: afterPick }) });
      draw();
    },
  });
}

function iconInline(svg) { return svg.replace('<svg ', '<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" '); }

// ================================================================== AMOUNT
export function openAmount({ food, date = state.date, slot = defaultSlot(), entry = null, pick = false, grams: presetGrams = null, onDone } = {}) {
  const servings = food.servings || [];
  const P = entry?.per100 || food.per100; // a logged entry keeps its own nutrition snapshot
  let grams = entry ? entry.grams : presetGrams || food.lastGrams || servings[0]?.grams || 100;
  const canCopy = entry && entry.date !== today();
  let unit = servings.findIndex((s) => s.grams === grams); // serving index when counting servings
  if (unit < 0) unit = null;
  let qty = 1;
  const isFoodSaved = !!food.id;

  openSheet({
    title: food.name,
    body: `
      <p class="small muted" style="margin:0 0 10px">${food.brand ? esc(food.brand) + ' · ' : ''}per 100 ${U(food)}: ${per100Line(P)}</p>
      <div class="chips" data-chips>
        <button class="chip" data-g="100">100 ${U(food)}</button>
        ${servings.map((s, i) => `<button class="chip" data-sv="${i}">${esc(s.label)} · ${fmt(s.grams)} ${U(food)}</button>`).join('')}
      </div>
      <div class="grid2" style="margin-top:12px; align-items:end">
        <label class="field"><span>${U(food) === 'ml' ? 'Millilitres' : 'Grams'}</span><input class="input big" inputmode="decimal" data-grams value="${round(grams, 1)}"></label>
        <label class="field ${servings.length ? '' : 'hidden'}" data-qtywrap><span>Servings</span><input class="input big" inputmode="decimal" data-qty value="1" ${unit === null ? 'disabled' : ''}></label>
      </div>
      <div style="margin-top:12px" data-prev></div>
      ${pick ? '' : `<div class="grid2" style="margin-top:12px"><label class="field"><span>Meal</span>${slotSelect(entry ? entry.slot : slot)}</label>
        <label class="field"><span>Favourite</span><button class="btn block star ${food.favourite ? 'on' : ''}" data-fav>${iconInline(ICON.star)} ${food.favourite ? 'Saved' : 'Save'}</button></label></div>`}
      ${canCopy ? `<button class="btn gold block" style="margin-top:12px" data-totoday>${iconInline(ICON.copy)} Add to today…</button>` : ''}
    `,
    footer: entry
      ? `<button class="btn danger" data-del>Delete</button><button class="btn primary" data-ok>Update</button>`
      : `<button class="btn primary" data-ok>${pick ? 'Add ingredient' : 'Log it'}</button>`,
    onMount: (el, close) => {
      const gi = el.querySelector('[data-grams]');
      const qi = el.querySelector('[data-qty]');
      const prev = el.querySelector('[data-prev]');
      const upd = () => {
        prev.innerHTML = previewHTML(scale(P, grams));
        el.querySelectorAll('[data-sv]').forEach((b) => b.classList.toggle('on', unit === +b.dataset.sv));
        el.querySelector('[data-g]').classList.toggle('on', unit === null && grams === 100);
      };
      gi.addEventListener('input', () => { grams = num(gi.value); unit = null; qi.disabled = true; qi.value = ''; upd(); });
      qi.addEventListener('input', () => { qty = num(qi.value); grams = round(qty * servings[unit].grams, 1); gi.value = grams; upd(); });
      el.querySelector('[data-g]').onclick = () => { unit = null; grams = 100; gi.value = 100; qi.disabled = true; qi.value = ''; upd(); };
      el.querySelectorAll('[data-sv]').forEach((b) => b.onclick = () => {
        unit = +b.dataset.sv; qty = 1; qi.disabled = false; qi.value = 1; grams = servings[unit].grams; gi.value = grams; upd();
      });
      el.querySelector('[data-fav]')?.addEventListener('click', async (e) => {
        food.favourite = !food.favourite;
        if (isFoodSaved) await db.put('foods', food);
        e.currentTarget.classList.toggle('on', food.favourite);
        e.currentTarget.innerHTML = `${iconInline(ICON.star)} ${food.favourite ? 'Saved' : 'Save'}`;
      });
      gi.addEventListener('focus', () => gi.select());
      upd();

      el.querySelector('[data-ok]').onclick = async () => {
        if (!(grams > 0)) { toast('Enter an amount in grams.'); return; }
        const s = el.querySelector('[data-slot]')?.value;
        if (pick) {
          if (!food.id) { food.id = uid(); food.createdAt = Date.now(); await db.put('foods', food); }
          close(); onDone?.(food, grams); return;
        }
        food.lastGrams = grams;
        if (entry) {
          await updateEntryGrams(entry, grams, s);
          if (isFoodSaved) await db.put('foods', food);
          toast('Updated');
        } else {
          await logFood(food, grams, date, s);
          toast(`Logged ${fmt(grams)} ${U(food)} ${food.name}`);
        }
        close(); onDone?.(food, grams);
        render();
      };
      el.querySelector('[data-del]')?.addEventListener('click', async () => {
        await db.del('entries', entry.id);
        close(); render();
        toast('Entry deleted', { label: 'Undo', run: async () => { await db.put('entries', entry); render(); } });
      });
      el.querySelector('[data-totoday]')?.addEventListener('click', async () => {
        if (!(grams > 0)) { toast('Enter an amount first.'); return; }
        const s = await pickSlot({ title: 'Add to today', cur: entry.slot, note: `${fmt(grams)} ${U(food)} ${food.name}` });
        if (!s) return;
        await copyToDay([entry], today(), s, grams);
        close(); render();
        addedToast(s);
      });
    },
  });
}

function addedToast(slot) {
  toast(`Added to today · ${slot}`, state.date !== today() ? { label: 'View', run: () => { state.date = today(); render(); } } : undefined);
}

// Ask which meal slot to use. Resolves to the slot name, or null if cancelled.
export function pickSlot({ title, cur = defaultSlot(), note = '', okLabel = 'Add' } = {}) {
  return new Promise((resolve) => {
    let chosen = slots().includes(cur) ? cur : slots()[0];
    let done = false;
    openSheet({
      title,
      body: `${note ? `<p class="small muted" style="margin:0 0 10px">${esc(note)}</p>` : ''}
        <div class="chips" data-slots style="flex-wrap:wrap">${slots().map((s) => `<button class="chip ${s === chosen ? 'on' : ''}" data-s="${esc(s)}">${esc(s)}</button>`).join('')}</div>`,
      footer: `<button class="btn primary" data-ok>${esc(okLabel)} to ${esc(chosen)}</button>`,
      onMount: (el, close) => {
        const ok = el.querySelector('[data-ok]');
        el.querySelector('[data-slots]').onclick = (e) => {
          const b = e.target.closest('[data-s]'); if (!b) return;
          chosen = b.dataset.s;
          el.querySelectorAll('[data-s]').forEach((x) => x.classList.toggle('on', x === b));
          ok.textContent = `${okLabel} to ${chosen}`;
        };
        ok.onclick = () => { done = true; close(); resolve(chosen); };
      },
      onClose: () => { if (!done) resolve(null); },
    });
  });
}

// edit an existing entry (food entry or quick add)
export async function openEntry(entry) {
  if (entry.quick || !entry.per100) return openQuick({ entry });
  const food = (entry.foodId && (await db.get('foods', entry.foodId))) || { name: entry.name, brand: entry.brand, per100: entry.per100, servings: [] };
  openAmount({ food, entry, date: entry.date, slot: entry.slot });
}

// ================================================================== MEAL LOG
function openMealLog(meal, date, slot, closeParent) {
  let factor = 1;
  openSheet({
    title: meal.name,
    body: `<p class="small muted" style="margin:0 0 10px">${meal.items.length} items — logged as separate entries you can tweak afterwards.</p>
      <div class="chips" data-f>${[0.5, 1, 1.5, 2].map((f) => `<button class="chip ${f === 1 ? 'on' : ''}" data-x="${f}">${f}×</button>`).join('')}</div>
      <div data-list class="list" style="margin:8px 0"></div><div data-prev></div>
      <label class="field" style="margin-top:12px"><span>Meal</span>${slotSelect(slot)}</label>`,
    footer: `<button class="btn primary" data-ok>Log meal</button>`,
    onMount: async (el, close) => {
      const fm = new Map((await db.all('foods')).map((f) => [f.id, f]));
      const upd = () => {
        el.querySelector('[data-list]').innerHTML = meal.items.map((it) => {
          const f = fm.get(it.foodId);
          return `<div class="item"><div class="main"><div class="n">${esc(f ? f.name : it.name)}</div></div><div class="small muted">${it.grams ? fmt(it.grams * factor) + ' ' + U(f) : 'quick'}</div></div>`;
        }).join('');
        const t = mealTotals(meal, fm);
        const m = {}; for (const k of MACROS) m[k] = t[k] * factor;
        el.querySelector('[data-prev]').innerHTML = previewHTML(m);
        el.querySelectorAll('[data-x]').forEach((b) => b.classList.toggle('on', +b.dataset.x === factor));
      };
      el.querySelector('[data-f]').onclick = (e) => { const b = e.target.closest('[data-x]'); if (b) { factor = +b.dataset.x; upd(); } };
      el.querySelector('[data-ok]').onclick = async () => {
        await logMeal(meal, date, el.querySelector('[data-slot]').value, factor);
        close(); closeParent?.(); render();
        toast(`Logged ${meal.name}`);
      };
      upd();
    },
  });
}

// ================================================================== QUICK ADD
export function openQuick({ date = state.date, slot = defaultSlot(), entry = null, preset = null } = {}) {
  const src = entry || preset;
  const m = src?.macros || zero();
  const canCopy = entry && entry.date !== today();
  openSheet({
    title: entry ? 'Edit quick add' : 'Quick add',
    body: `
      <label class="field"><span>Name (optional)</span><input class="input" data-name value="${esc(src?.name && src.name !== 'Quick add' ? src.name : '')}" placeholder="e.g. Restaurant lunch"></label>
      <div class="grid5" style="margin-top:12px">
        ${[['kcal', 'kcal'], ['p', 'Prot'], ['c', 'Carb'], ['f', 'Fat'], ['fib', 'Fiber']].map(([k, l]) => `<label class="field"><span>${l}</span><input class="input" inputmode="decimal" data-m="${k}" value="${m[k] || ''}"></label>`).join('')}
      </div>
      <p class="small muted" data-hint>Leave kcal empty to calculate it from the macros (4/4/9).</p>
      <label class="field"><span>Meal</span>${slotSelect(entry ? entry.slot : slot)}</label>
      ${canCopy ? `<button class="btn gold block" style="margin-top:12px" data-totoday>${iconInline(ICON.copy)} Add to today…</button>` : ''}`,
    footer: entry ? `<button class="btn danger" data-del>Delete</button><button class="btn primary" data-ok>Update</button>` : `<button class="btn primary" data-ok>Log it</button>`,
    onMount: (el, close) => {
      const read = () => { const o = {}; el.querySelectorAll('[data-m]').forEach((i) => { o[i.dataset.m] = num(i.value); }); return o; };
      const hint = el.querySelector('[data-hint]');
      el.querySelectorAll('[data-m]').forEach((i) => i.addEventListener('input', () => {
        const o = read();
        hint.textContent = o.kcal ? `Macros add up to ${fmt(kcalFromMacros(o))} kcal.` : `Calculated: ${fmt(kcalFromMacros(o))} kcal.`;
      }));
      el.querySelector('[data-ok]').onclick = async () => {
        const o = read();
        if (!o.kcal && !o.p && !o.c && !o.f) { toast('Enter at least calories or one macro.'); return; }
        const name = el.querySelector('[data-name]').value.trim();
        const s = el.querySelector('[data-slot]').value;
        if (entry) {
          if (!o.kcal) o.kcal = kcalFromMacros(o);
          Object.assign(entry, { name: name || 'Quick add', slot: s, macros: { kcal: round(o.kcal), p: o.p, c: o.c, f: o.f, fib: o.fib } });
          await db.put('entries', entry);
        } else await logQuick(name, o, date, s);
        close(); render(); toast(entry ? 'Updated' : 'Logged');
      };
      el.querySelector('[data-del]')?.addEventListener('click', async () => {
        await db.del('entries', entry.id); close(); render();
        toast('Entry deleted', { label: 'Undo', run: async () => { await db.put('entries', entry); render(); } });
      });
      el.querySelector('[data-totoday]')?.addEventListener('click', async () => {
        const o = read();
        if (!o.kcal && !o.p && !o.c && !o.f) { toast('Enter at least calories or one macro.'); return; }
        const name = el.querySelector('[data-name]').value.trim();
        const s = await pickSlot({ title: 'Add to today', cur: entry.slot, note: name || 'Quick add' });
        if (!s) return;
        await logQuick(name, o, today(), s);
        close(); render();
        addedToast(s);
      });
    },
  });
}

// ================================================================== LABEL READER
export function draftFromLabel(r) {
  const unit = r.unit === 'ml' || r.serving?.unit === 'ml' ? 'ml' : 'g';
  return { per100: { ...r.per100 }, unit, servings: r.serving ? [{ label: '1 porção', grams: r.serving.grams }] : [] };
}

function labelInfoHTML(r) {
  return `<div class="card banner" style="display:block;margin:0 0 12px;padding:10px 12px">
    <div class="t small">Read from your photo — check each number against the label.</div>
    ${r.notes.map((n) => `<div class="small muted">• ${esc(n)}</div>`).join('')}
    ${r.consistent === false ? '<div class="small" style="color:var(--warn)">• Calories and macros don’t quite add up — double-check them.</div>' : ''}
    <details style="margin-top:6px"><summary class="small muted">Text the reader saw</summary><pre class="ocr">${esc(r.text.trim())}</pre></details></div>`;
}

export function openLabelReader({ onResult } = {}) {
  openSheet({
    title: 'Read a label',
    body: `
      <p class="small muted" style="margin:0 0 12px">Photograph just the nutrition table: straight on, close, in good light, no glare. It's read on your phone — nothing is uploaded.</p>
      <div class="grid2">
        <label class="btn primary block">${iconInline(ICON.camera)} Take photo<input type="file" accept="image/*" capture="environment" data-file hidden></label>
        <label class="btn block">${iconInline(ICON.image)} From library<input type="file" accept="image/*" data-file hidden></label>
      </div>
      <div data-stage style="margin-top:14px"></div>`,
    onMount: (el, close) => {
      const stage = el.querySelector('[data-stage]');
      let busy = false;
      el.querySelectorAll('[data-file]').forEach((inp) => inp.addEventListener('change', async () => {
        const file = inp.files?.[0];
        inp.value = '';
        if (!file || busy) return;
        busy = true;
        const url = URL.createObjectURL(file);
        stage.innerHTML = `<img src="${url}" alt="Your label photo" class="labelprev">
          <p class="small" data-st style="margin:10px 0 6px">Preparing photo…</p><div class="meter"><i data-bar style="width:4%"></i></div>`;
        const st = stage.querySelector('[data-st]'), bar = stage.querySelector('[data-bar]');
        try {
          const r = await readLabel(file, (msg, p) => { st.textContent = msg; bar.style.width = p == null ? '8%' : `${Math.max(8, Math.round(p * 100))}%`; });
          if (!el.isConnected) return;
          if (!r.ok) {
            stage.innerHTML = `<div class="empty" style="padding:14px 4px">Couldn't find the nutrition values in that photo. Try again closer to the table, straight on and without glare — or crop the photo to just the table first.</div>
              <details><summary class="small muted">Text the reader saw</summary><pre class="ocr">${esc(r.text.trim() || '(nothing)')}</pre></details>`;
            return;
          }
          close();
          onResult?.(r);
        } catch (e) {
          console.error(e);
          stage.innerHTML = `<div class="empty" style="padding:14px 4px">${esc(e.message || 'The label reader failed to start.')} The first use needs an internet connection to download the reader.</div>`;
        } finally {
          busy = false;
          URL.revokeObjectURL(url);
        }
      }));
    },
  });
}

// ================================================================== SCANNER
export function openScanner({ date, slot, pick, onDone, library = false }) {
  let stop = null;
  let busy = false;
  openSheet({
    title: 'Scan barcode',
    body: `<div class="scanbox"><video playsinline muted data-v></video></div>
      <p class="small muted" data-st style="margin:10px 0">Starting camera…</p>
      <div class="row"><input class="input grow" inputmode="numeric" placeholder="…or type the barcode" data-code><button class="btn" data-go>Find</button></div>`,
    onClose: () => stop?.(),
    onMount: async (el, close) => {
      const st = el.querySelector('[data-st]');
      const handle = async (code) => {
        if (busy) return; busy = true;
        stop?.(); stop = null;
        code = String(code).replace(/\D/g, '');
        st.textContent = `Found ${code} — looking it up…`;
        try {
          let food = await db.foodByBarcode(code);
          if (!food) food = await lookupBarcode(code);
          close();
          if (library) {
            if (food?.id) openFoodForm({ food });
            else { if (!food) toast('Not in Open Food Facts — fill it in from the label.'); openFoodForm({ draft: food ? { ...food, hasNutrition: undefined } : { barcode: code } }); }
            return;
          }
          if (food && (food.id || food.hasNutrition)) {
            openAmount({ food, date, slot, pick, onDone });
          } else {
            toast(food ? 'Product found but without nutrition data — add it from the label.' : 'Not in Open Food Facts — add it from the label.');
            openFoodForm({ draft: { name: food?.name || '', brand: food?.brand || '', barcode: code }, onSaved: (f) => openAmount({ food: f, date, slot, pick, onDone }) });
          }
        } catch (e) {
          busy = false;
          st.textContent = `${e.message} You can still create the food from its label.`;
          el.querySelector('[data-code]').value = code;
        }
      };
      el.querySelector('[data-go]').onclick = () => { const c = el.querySelector('[data-code]').value.trim(); if (c) handle(c); };
      el.querySelector('[data-code]').addEventListener('keydown', (e) => { if (e.key === 'Enter') el.querySelector('[data-go]').click(); });
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera not available here (needs HTTPS).');
        stop = await startScanner(el.querySelector('[data-v]'), handle);
        if (!el.isConnected) { stop?.(); return; }
        st.textContent = 'Point the camera at the barcode.';
      } catch (e) {
        st.textContent = `${e.message || 'Camera unavailable.'} Type the barcode instead.`;
      }
    },
  });
}

// ================================================================== FOOD FORM
export function openFoodForm({ food = null, draft = {}, fromLabel = null, onSaved } = {}) {
  const f = food ? structuredClone(food) : { name: '', brand: '', barcode: '', per100: zero(), servings: [], favourite: false, source: 'custom', ...draft };
  let basis = 'g100';
  let servings = [...(f.servings || [])];
  const isRecipe = f.source === 'recipe';

  openSheet({
    title: food ? 'Edit food' : 'New food',
    body: isRecipe ? `<p class="muted">This food is generated from a recipe. Edit it in Foods → Meals & recipes.</p>` : `
      <div data-labelinfo>${fromLabel ? labelInfoHTML(fromLabel) : ''}</div>
      <label class="field"><span>Name</span><input class="input" data-k="name" value="${esc(f.name)}" placeholder="e.g. Frango grelhado" autofocus></label>
      <div class="grid2" style="margin-top:10px">
        <label class="field"><span>Brand</span><input class="input" data-k="brand" value="${esc(f.brand || '')}"></label>
        <label class="field"><span>Barcode</span><input class="input" data-k="barcode" inputmode="numeric" value="${esc(f.barcode || '')}"></label>
      </div>
      <label class="field" style="margin-top:10px"><span>Measured in</span><select class="input" data-unit>
        <option value="g" ${U(f) === 'g' ? 'selected' : ''}>Grams (g)</option><option value="ml" ${U(f) === 'ml' ? 'selected' : ''}>Millilitres (ml) — drinks</option></select></label>
      <button class="btn gold block" style="margin-top:14px" data-readlabel>${iconInline(ICON.camera)} ${fromLabel ? 'Read another photo' : 'Read label from photo'}</button>
      <div class="row between" style="margin:16px 0 8px"><span class="eyebrow" style="margin:0">Nutrition</span>
        <div class="seg" data-basis><button class="on" data-b="g100" data-per100>Per 100 ${U(f)}</button><button data-b="serv">Per serving</button></div></div>
      <label class="field hidden" data-servwrap><span data-servlbl>Serving size (${U(f)}) — as printed on the label</span><input class="input" inputmode="decimal" data-servg placeholder="e.g. 30"></label>
      <div class="grid5" style="margin-top:8px">
        ${[['kcal', 'kcal'], ['p', 'Prot'], ['c', 'Carb'], ['f', 'Fat'], ['fib', 'Fiber']].map(([k, l]) => `<label class="field"><span>${l}</span><input class="input" inputmode="decimal" data-n="${k}" value="${f.per100[k] ?? ''}"></label>`).join('')}
      </div>
      <p class="small muted" data-chk></p>
      <div class="row between" style="margin:14px 0 6px"><span class="eyebrow" style="margin:0">Servings</span><button class="btn sm ghost" data-addsv>${iconInline(ICON.plus)} Add</button></div>
      <div data-svs></div>
      <label class="row" style="margin-top:12px"><input type="checkbox" data-fav ${f.favourite ? 'checked' : ''}> Favourite</label>`,
    footer: isRecipe ? '' : `${food ? '<button class="btn danger" data-del>Delete</button>' : ''}<button class="btn primary" data-ok>Save food</button>`,
    onMount: (el, close) => {
      if (isRecipe) return;
      const svs = el.querySelector('[data-svs]');
      const drawSv = () => {
        svs.innerHTML = servings.length ? servings.map((s, i) => `<div class="row" style="margin-bottom:6px">
          <input class="input grow" data-svl="${i}" value="${esc(s.label)}" placeholder="Label (e.g. 1 egg)">
          <input class="input" style="width:84px" inputmode="decimal" data-svg="${i}" value="${s.grams || ''}" placeholder="g">
          <button class="icon-btn" data-svx="${i}" aria-label="Remove">${ICON.close}</button></div>`).join('')
          : '<p class="small muted" style="margin:0">Optional — e.g. “1 egg = 55 g”, “1 scoop = 30 g”.</p>';
        svs.querySelectorAll('[data-svl]').forEach((i) => i.oninput = () => { servings[+i.dataset.svl].label = i.value; });
        svs.querySelectorAll('[data-svg]').forEach((i) => i.oninput = () => { servings[+i.dataset.svg].grams = num(i.value); });
        svs.querySelectorAll('[data-svx]').forEach((b) => b.onclick = () => { servings.splice(+b.dataset.svx, 1); drawSv(); });
      };
      drawSv();
      el.querySelector('[data-addsv]').onclick = () => { servings.push({ label: '', grams: 0 }); drawSv(); svs.querySelector(`[data-svl="${servings.length - 1}"]`)?.focus(); };
      el.querySelector('[data-unit]').onchange = (e) => {
        const u = e.target.value;
        el.querySelector('[data-per100]').textContent = `Per 100 ${u}`;
        el.querySelector('[data-servlbl]').textContent = `Serving size (${u}) — as printed on the label`;
      };
      el.querySelector('[data-basis]').onclick = (e) => {
        const b = e.target.closest('[data-b]'); if (!b) return;
        basis = b.dataset.b;
        el.querySelectorAll('[data-b]').forEach((x) => x.classList.toggle('on', x === b));
        el.querySelector('[data-servwrap]').classList.toggle('hidden', basis !== 'serv');
      };
      const chk = el.querySelector('[data-chk]');
      const check = () => {
        const o = {}; el.querySelectorAll('[data-n]').forEach((x) => { o[x.dataset.n] = num(x.value); });
        const calc = kcalFromMacros(o);
        chk.textContent = o.kcal && Math.abs(calc - o.kcal) > Math.max(25, o.kcal * 0.15) ? `Heads up: macros add up to ~${fmt(calc)} kcal.` : '';
      };
      el.querySelectorAll('[data-n]').forEach((i) => i.addEventListener('input', check));
      el.querySelector('[data-readlabel]').onclick = () => openLabelReader({
        onResult: (r) => {
          const d = draftFromLabel(r);
          // switch to "per 100" basis and the unit the label uses, then fill the numbers
          el.querySelector('[data-b="g100"]').click();
          const us = el.querySelector('[data-unit]'); us.value = d.unit; us.dispatchEvent(new Event('change'));
          for (const k of MACROS) el.querySelector(`[data-n="${k}"]`).value = round(d.per100[k], 1);
          if (d.servings.length && !servings.some((x) => x.grams === d.servings[0].grams)) { servings.unshift(d.servings[0]); drawSv(); }
          el.querySelector('[data-labelinfo]').innerHTML = labelInfoHTML(r);
          el.querySelector('[data-readlabel]').innerHTML = `${iconInline(ICON.camera)} Read another photo`;
          check();
          el.querySelector('.sheet-b').scrollTop = 0;
          toast('Values filled in — check them');
        },
      });
      check();
      el.querySelector('[data-ok]').onclick = async () => {
        const v = (k) => el.querySelector(`[data-k="${k}"]`).value.trim();
        if (!v('name')) { toast('Give the food a name.'); return; }
        const n = {}; el.querySelectorAll('[data-n]').forEach((x) => { n[x.dataset.n] = num(x.value); });
        if (!n.kcal) n.kcal = kcalFromMacros(n);
        let per100 = n;
        if (basis === 'serv') {
          const sg = num(el.querySelector('[data-servg]').value);
          if (!(sg > 0)) { toast('Enter the serving size in grams.'); return; }
          per100 = {}; for (const k of MACROS) per100[k] = round((n[k] * 100) / sg, 2);
          if (!servings.some((s) => s.grams === sg)) servings.unshift({ label: '1 serving', grams: sg });
        }
        const unit = el.querySelector('[data-unit]').value;
        Object.assign(f, {
          unit,
          name: v('name'), brand: v('brand'), barcode: v('barcode').replace(/\D/g, ''), per100,
          servings: servings.filter((s) => s.grams > 0).map((s) => ({ label: s.label || `${s.grams} ${unit}`, grams: s.grams })),
          favourite: el.querySelector('[data-fav]').checked,
        });
        if (!f.id) { f.id = uid(); f.createdAt = Date.now(); }
        await db.put('foods', f);
        close(); toast('Food saved'); render();
        onSaved?.(f);
      };
      el.querySelector('[data-del]')?.addEventListener('click', async () => {
        if (!(await confirmSheet('Delete food?', `“${f.name}” will be removed from your library. Days you already logged keep their numbers.`, 'Delete', true))) return;
        await db.del('foods', f.id); close(); render(); toast('Food deleted');
      });
    },
  });
}

// ================================================================== MEAL / RECIPE BUILDER
export async function openMealBuilder({ meal = null, draftItems = null } = {}) {
  const m = meal ? structuredClone(meal) : { id: uid(), name: '', type: 'meal', items: draftItems || [], favourite: false, cookedWeight: null, portions: 1, createdAt: Date.now() };
  const fm = new Map((await db.all('foods')).map((f) => [f.id, f]));

  openSheet({
    title: meal ? `Edit ${m.type}` : 'New meal or recipe',
    body: `
      <div class="seg" data-type style="margin-bottom:10px"><button data-t="meal">Meal</button><button data-t="recipe">Recipe</button></div>
      <p class="small muted" data-explain style="margin:0 0 10px"></p>
      <label class="field"><span>Name</span><input class="input" data-name value="${esc(m.name)}" placeholder="e.g. Pre-treino, Bolonhesa"></label>
      <div class="row between" style="margin:14px 0 4px"><span class="eyebrow" style="margin:0">Items</span><button class="btn sm ghost" data-add>${iconInline(ICON.plus)} Add item</button></div>
      <div data-items class="list"></div>
      <div data-recipe class="grid2" style="margin-top:12px">
        <label class="field"><span>Cooked total weight (g)</span><input class="input" inputmode="decimal" data-cw value="${m.cookedWeight || ''}"></label>
        <label class="field"><span>Portions</span><input class="input" inputmode="numeric" data-por value="${m.portions || 1}"></label>
      </div>
      <div style="margin-top:12px" data-prev></div>
      <label class="row" style="margin-top:12px"><input type="checkbox" data-fav ${m.favourite ? 'checked' : ''}> Favourite</label>`,
    footer: `${meal ? '<button class="btn danger" data-del>Delete</button>' : ''}<button class="btn primary" data-ok>Save</button>`,
    onMount: (el, close) => {
      const items = el.querySelector('[data-items]');
      const draw = () => {
        el.querySelectorAll('[data-t]').forEach((b) => b.classList.toggle('on', b.dataset.t === m.type));
        el.querySelector('[data-recipe]').classList.toggle('hidden', m.type !== 'recipe');
        el.querySelector('[data-explain]').textContent = m.type === 'recipe'
          ? 'A recipe is cooked as a batch. Weigh the finished pot; Makros turns it into a food you log by grams.'
          : 'A meal is a set of foods you eat together. Logging it adds every item in one tap.';
        items.innerHTML = m.items.length ? m.items.map((it, i) => {
          const f = fm.get(it.foodId);
          const mm = f ? scale(f.per100, it.grams) : it.macros || zero();
          return `<div class="item"><div class="main"><div class="n">${esc(f ? f.name : it.name || 'Item')}</div>
            <div class="d">${fmt(mm.kcal)} kcal · P ${fmt(mm.p, 1)} · C ${fmt(mm.c, 1)} · F ${fmt(mm.f, 1)}</div></div>
            ${it.foodId ? `<input class="input" style="width:78px;height:36px;text-align:center" inputmode="decimal" data-ig="${i}" value="${round(it.grams, 1)}" aria-label="grams"><span class="small muted">g</span>` : ''}
            <button class="icon-btn" data-ix="${i}" aria-label="Remove">${ICON.close}</button></div>`;
        }).join('') : '<p class="small muted">No items yet.</p>';
        items.querySelectorAll('[data-ig]').forEach((inp) => inp.onchange = () => { m.items[+inp.dataset.ig].grams = num(inp.value); draw(); });
        items.querySelectorAll('[data-ix]').forEach((b) => b.onclick = () => { m.items.splice(+b.dataset.ix, 1); draw(); });
        const t = mealTotals(m, fm);
        const raw = m.items.reduce((a, it) => a + (it.grams || 0), 0);
        el.querySelector('[data-cw]').placeholder = raw ? `${fmt(raw)} (raw sum)` : '';
        let extra = '';
        if (m.type === 'recipe') {
          const w = m.cookedWeight || raw || 0;
          if (w) {
            const p = {}; for (const k of MACROS) p[k] = (t[k] * 100) / w;
            extra = `<p class="small muted" style="margin:8px 0 0">Per 100 g cooked: ${per100Line(p)}${m.portions > 1 ? ` · per portion (${fmt(w / m.portions)} g): ${fmt(t.kcal / m.portions)} kcal, P ${fmt(t.p / m.portions)}` : ''}</p>`;
          }
        }
        el.querySelector('[data-prev]').innerHTML = `<span class="small muted">Total</span>${previewHTML(t)}${extra}`;
      };
      el.querySelector('[data-type]').onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) { m.type = b.dataset.t; draw(); } };
      el.querySelector('[data-cw]').oninput = (e) => { m.cookedWeight = num(e.target.value) || null; draw(); };
      el.querySelector('[data-por]').oninput = (e) => { m.portions = Math.max(1, Math.round(num(e.target.value)) || 1); draw(); };
      el.querySelector('[data-add]').onclick = () => openAdd({
        pick: true,
        onPick: (food, grams) => { fm.set(food.id, food); m.items.push({ foodId: food.id, grams }); draw(); },
      });
      el.querySelector('[data-ok]').onclick = async () => {
        m.name = el.querySelector('[data-name]').value.trim();
        if (!m.name) { toast('Give it a name.'); return; }
        if (!m.items.length) { toast('Add at least one item.'); return; }
        m.favourite = el.querySelector('[data-fav]').checked;
        await db.put('meals', m);
        await syncRecipeFood(m);
        close(); render(); toast(m.type === 'recipe' ? 'Recipe saved — log it from your foods' : 'Meal saved');
      };
      el.querySelector('[data-del]')?.addEventListener('click', async () => {
        if (!(await confirmSheet(`Delete ${m.type}?`, `“${m.name}” will be removed. Logged days keep their numbers.`, 'Delete', true))) return;
        await db.del('meals', m.id); await db.del('foods', m.id); close(); render(); toast('Deleted');
      });
      draw();
    },
  });
}

// ================================================================== CHECK-IN
export async function openCheckIn() {
  const s = settings();
  const weights = await db.all('weights');
  const intake = await intakeMap();
  const st = currentState(weights, intake, s.coach);
  const rec = recommend(st, s.coach);
  const cur = targetFor(today());
  const goalWord = { lose: 'lose', maintain: 'maintain', gain: 'gain' }[s.coach.goal];
  const fmtDelta = (a, b, d = 0) => { const x = round(a - b, d); return x === 0 ? '' : ` <span class="small ${x > 0 ? 'gold' : 'muted'}">${x > 0 ? '+' : ''}${fmt(x, d)}</span>`; };

  openSheet({
    title: 'Weekly check-in',
    body: `
      ${!weights.length ? `<p class="muted">Log your weight (ideally every morning) so the coach can track your trend. Until then it uses your starting maintenance of ${fmt(s.coach.initialTdee)} kcal.</p>` : ''}
      <div class="tiles" style="grid-template-columns:repeat(2,1fr)">
        <div class="tile"><div class="l">Trend weight</div><div class="v">${st.trendWeight ? fmt(st.trendWeight, 1) : '—'}<small class="small muted"> kg</small></div>
          <div class="s">${st.ratePerWeek != null ? `${st.ratePerWeek > 0 ? '+' : ''}${fmt(st.ratePerWeek, 2)} kg/week lately` : 'Needs ~8 days of weigh-ins'}</div></div>
        <div class="tile"><div class="l">Maintenance</div><div class="v">${fmt(st.tdee)}<small class="small muted"> kcal</small></div>
          <div class="s">${st.dataBacked ? 'Estimated from your log + trend' : 'Starting estimate (not enough data yet)'}</div></div>
      </div>
      <p class="small muted">Goal: ${goalWord}${s.coach.goal !== 'maintain' ? ` ${fmt(s.coach.ratePct, 2)}% of body weight per week (~${fmt(Math.abs(rec.weeklyKg), 2)} kg/week)` : ''}${rec.eta ? ` · goal weight around ${rec.eta}` : ''}.</p>
      <div class="card flat" style="padding:10px 12px">
        <table class="t"><thead><tr><th></th><th>Current</th><th>New</th></tr></thead><tbody>
          <tr><td>Calories</td><td>${fmt(cur.kcal)}</td><td><b>${fmt(rec.kcal)}</b>${fmtDelta(rec.kcal, cur.kcal)}</td></tr>
          <tr><td>Protein</td><td>${fmt(cur.p)} g</td><td><b>${fmt(rec.p)} g</b>${fmtDelta(rec.p, cur.p)}</td></tr>
          <tr><td>Carbs</td><td>${fmt(cur.c)} g</td><td><b>${fmt(rec.c)} g</b>${fmtDelta(rec.c, cur.c)}</td></tr>
          <tr><td>Fat</td><td>${fmt(cur.f)} g</td><td><b>${fmt(rec.f)} g</b>${fmtDelta(rec.f, cur.f)}</td></tr>
          <tr><td>Fiber</td><td>${fmt(cur.fib)} g</td><td><b>${fmt(rec.fib)} g</b></td></tr>
        </tbody></table>
      </div>
      <p class="small muted">How it works: the line through your weigh-ins vs. what you logged back-calculates your real maintenance (1 kg ≈ ${fmt(KCAL_PER_KG)} kcal). Protein and fat stay fixed; carbs absorb the change. Days you didn't log are ignored, so log complete days.</p>`,
    footer: `<button class="btn ghost" data-keep>Keep current</button><button class="btn primary" data-apply>Apply new targets</button>`,
    onMount: (el, close) => {
      el.querySelector('[data-keep]').onclick = async () => { await markCheckIn(); close(); render(); };
      el.querySelector('[data-apply]').onclick = async () => {
        await setTargetsFrom(today(), rec);
        await markCheckIn();
        close(); render(); toast('Targets updated from today');
      };
    },
  });
}

// ================================================================== WELCOME
export function openWelcome() {
  const s = settings();
  const t = targetFor(today());
  openSheet({
    title: 'Welcome to Makros',
    body: `
      <p class="muted" style="margin-top:0">Pre-filled with your current cut targets. Adjust anything now or later in Settings.</p>
      <label class="field"><span>Weight today (kg)</span><input class="input" inputmode="decimal" data-w placeholder="e.g. 106.0"></label>
      <span class="eyebrow" style="display:block;margin:16px 0 6px">Daily targets</span>
      <div class="grid5">
        ${[['kcal', 'kcal'], ['p', 'Prot'], ['c', 'Carb'], ['f', 'Fat'], ['fib', 'Fiber']].map(([k, l]) => `<label class="field"><span>${l}</span><input class="input" inputmode="decimal" data-t="${k}" value="${t[k]}"></label>`).join('')}
      </div>
      <div class="grid2" style="margin-top:12px">
        <label class="field"><span>Starting maintenance (kcal)</span><input class="input" inputmode="decimal" data-tdee value="${s.coach.initialTdee}"></label>
        <label class="field"><span>Pace (% body weight/week)</span><input class="input" inputmode="decimal" data-rate value="${s.coach.ratePct}"></label>
      </div>
      <p class="small muted">Weigh in each morning and log full days — after ~2–3 weeks the coach replaces the starting maintenance with your real number.</p>`,
    footer: `<button class="btn primary" data-go>Begin</button>`,
    onMount: (el, close) => {
      el.querySelector('[data-go]').onclick = async () => {
        const nt = {}; el.querySelectorAll('[data-t]').forEach((i) => { nt[i.dataset.t] = num(i.value); });
        await setSetting('targets', [{ from: '2000-01-01', ...nt }]);
        await setSetting('coach', { ...s.coach, initialTdee: num(el.querySelector('[data-tdee]').value) || 3000, ratePct: num(el.querySelector('[data-rate]').value) || 0.75, proteinG: nt.p, fatG: nt.f, fiberG: nt.fib, lastCheckIn: today() });
        const w = num(el.querySelector('[data-w]').value);
        if (w) await saveWeight(today(), w);
        await setSetting('onboarded', true);
        close(); render();
      };
    },
    onClose: () => { if (!settings().onboarded) setSetting('onboarded', true); },
  });
}

export { sum, closeSheet };
