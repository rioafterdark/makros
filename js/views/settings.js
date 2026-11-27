import { db, settings, setSetting, setTargetsFrom, targetFor, exportAll, importAll } from '../db.js';
import { esc, fmt, num, today, kcalFromMacros, round } from '../util.js';
import { toast, download, confirmSheet } from '../ui.js';
import { render } from '../logic.js';
import { openCheckIn } from '../sheets.js';

export const APP_VERSION = '1.1.1';

export async function renderSettings(view, top) {
  top.innerHTML = '';
  const s = settings();
  const t = targetFor(today());
  const c = s.coach;

  view.innerHTML = `
  <section class="card"><p class="eyebrow">Daily targets</p>
    <div class="grid5">
      ${[['kcal', 'kcal'], ['p', 'Prot g'], ['c', 'Carb g'], ['f', 'Fat g'], ['fib', 'Fiber g']].map(([k, l]) => `<label class="field"><span>${l}</span><input class="input" inputmode="decimal" data-t="${k}" value="${t[k]}"></label>`).join('')}
    </div>
    <p class="small muted" data-tchk></p>
    <div class="row" style="margin-top:8px"><button class="btn sm primary" data-savet>Save from today</button><button class="btn sm ghost" data-fillc>Carbs = rest of kcal</button></div>
    <p class="small muted" style="margin:8px 0 0">Changes apply from today onwards; past days keep the targets they had.</p>
  </section>

  <section class="card"><p class="eyebrow">Coach</p>
    <div class="grid2">
      <label class="field"><span>Goal</span><select class="input" data-c="goal">
        ${['lose', 'maintain', 'gain'].map((g) => `<option value="${g}" ${c.goal === g ? 'selected' : ''}>${g[0].toUpperCase() + g.slice(1)}</option>`).join('')}</select></label>
      <label class="field"><span>Pace (% weight/week)</span><input class="input" inputmode="decimal" data-c="ratePct" value="${c.ratePct}"></label>
      <label class="field"><span>Starting maintenance</span><input class="input" inputmode="decimal" data-c="initialTdee" value="${c.initialTdee}"></label>
      <label class="field"><span>Goal weight (optional)</span><input class="input" inputmode="decimal" data-c="goalWeight" value="${c.goalWeight || ''}" placeholder="kg"></label>
      <label class="field"><span>Protein (g, fixed)</span><input class="input" inputmode="decimal" data-c="proteinG" value="${c.proteinG}"></label>
      <label class="field"><span>Fat (g, fixed)</span><input class="input" inputmode="decimal" data-c="fatG" value="${c.fatG}"></label>
      <label class="field"><span>Fiber (g)</span><input class="input" inputmode="decimal" data-c="fiberG" value="${c.fiberG}"></label>
    </div>
    <p class="small muted">Standard cut ≈ 0.5–1.0%/week. Protein ~2.0–2.4 g/kg of goal weight; fat ≥ ~0.6 g/kg.</p>
    <div class="row"><button class="btn sm primary" data-savec>Save coach settings</button><button class="btn sm gold" data-checkin>Run check-in</button></div>
    <p class="small muted" style="margin:8px 0 0">Last check-in: ${c.lastCheckIn || 'never'}</p>
  </section>

  <section class="card"><p class="eyebrow">Meals of the day</p>
    <div data-slots class="stack"></div>
    <div class="row" style="margin-top:10px"><button class="btn sm ghost" data-addslot>Add slot</button><button class="btn sm primary" data-saveslots>Save</button></div>
  </section>

  <section class="card"><p class="eyebrow">Data</p>
    <p class="small muted" style="margin-top:0">Everything is stored only on this device. Export a backup regularly — and before changing phone or clearing the browser.</p>
    <div class="stack">
      <button class="btn block" data-export>Export backup (.json)</button>
      <label class="btn block">Import backup<input type="file" accept="application/json,.json" data-import hidden></label>
      <div class="grid2"><button class="btn" data-csvd>Daily totals CSV</button><button class="btn" data-csve>All entries CSV</button></div>
      <button class="btn danger block" data-wipe>Erase all data</button>
    </div>
  </section>

  <section class="card flat small muted">
    <p style="margin-top:0"><span style="font:400 20px var(--black);color:var(--crimson-hi)">Makros</span> v${APP_VERSION} — a sibling of SANCTVM.</p>
    <p>Product data from <a href="https://world.openfoodfacts.org" target="_blank" rel="noopener" style="color:var(--gold)">Open Food Facts</a> (Open Database License). Crowd-sourced: check against the label.</p>
    <p style="margin-bottom:0">Coach estimates are a guide, not medical advice.</p>
  </section>`;

  // targets
  const readT = () => { const o = {}; view.querySelectorAll('[data-t]').forEach((i) => { o[i.dataset.t] = num(i.value); }); return o; };
  const tchk = view.querySelector('[data-tchk]');
  const chkT = () => { const o = readT(); const m = kcalFromMacros(o); tchk.textContent = `Macros add up to ${fmt(m)} kcal${Math.abs(m - o.kcal) > 30 ? ` (${m > o.kcal ? '+' : ''}${fmt(m - o.kcal)} vs target)` : ' ✓'}.`; };
  view.querySelectorAll('[data-t]').forEach((i) => i.addEventListener('input', chkT));
  chkT();
  view.querySelector('[data-fillc]').onclick = () => { const o = readT(); view.querySelector('[data-t="c"]').value = Math.max(0, round((o.kcal - o.p * 4 - o.f * 9) / 4)); chkT(); };
  view.querySelector('[data-savet]').onclick = async () => { await setTargetsFrom(today(), readT()); toast('Targets saved'); render(); };

  // coach
  view.querySelector('[data-savec]').onclick = async () => {
    const o = { ...settings().coach };
    view.querySelectorAll('[data-c]').forEach((i) => { o[i.dataset.c] = i.dataset.c === 'goal' ? i.value : num(i.value) || (i.dataset.c === 'goalWeight' ? null : o[i.dataset.c]); });
    await setSetting('coach', o); toast('Coach saved');
  };
  view.querySelector('[data-checkin]').onclick = openCheckIn;

  // slots
  let sl = [...s.slots];
  const slw = view.querySelector('[data-slots]');
  const drawSlots = () => {
    slw.innerHTML = sl.map((x, i) => `<div class="row"><input class="input grow" data-sl="${i}" value="${esc(x)}"><button class="btn sm ghost" data-slx="${i}" ${sl.length <= 1 ? 'disabled' : ''}>Remove</button></div>`).join('');
    slw.querySelectorAll('[data-sl]').forEach((i) => i.oninput = () => { sl[+i.dataset.sl] = i.value; });
    slw.querySelectorAll('[data-slx]').forEach((b) => b.onclick = () => { sl.splice(+b.dataset.slx, 1); drawSlots(); });
  };
  drawSlots();
  view.querySelector('[data-addslot]').onclick = () => { if (sl.length < 8) { sl.push(`Meal ${sl.length + 1}`); drawSlots(); } };
  view.querySelector('[data-saveslots]').onclick = async () => {
    const clean = sl.map((x) => x.trim()).filter(Boolean);
    const renamed = s.slots.map((old, i) => [old, clean[i]]).filter(([a, b]) => b && a !== b);
    if (renamed.length) { // carry existing entries over to renamed slots
      const all = await db.all('entries');
      const map = new Map(renamed);
      const upd = all.filter((e) => map.has(e.slot)).map((e) => ({ ...e, slot: map.get(e.slot) }));
      if (upd.length) await db.putMany('entries', upd);
    }
    await setSetting('slots', clean.length ? clean : ['Meals']);
    toast('Slots saved'); render();
  };

  // data
  view.querySelector('[data-export]').onclick = async () => {
    download(`makros-backup-${today()}.json`, JSON.stringify(await exportAll()));
    toast('Backup exported');
  };
  view.querySelector('[data-import]').onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const n = (data.entries || []).length;
      if (!(await confirmSheet('Import backup?', `This replaces everything on this device with the backup from ${data.exportedAt ? data.exportedAt.slice(0, 10) : 'the file'} (${n} entries).`, 'Replace & import', true))) return;
      await importAll(data);
      toast('Backup imported'); render();
    } catch (err) { toast(err.message || 'Could not read that file.'); }
    e.target.value = '';
  };
  view.querySelector('[data-csvd]').onclick = async () => {
    const entries = await db.all('entries');
    const weights = new Map((await db.all('weights')).map((w) => [w.date, w.kg]));
    const days = new Map();
    for (const e of entries) {
      const d = days.get(e.date) || { kcal: 0, p: 0, c: 0, f: 0, fib: 0 };
      for (const k of Object.keys(d)) d[k] += e.macros?.[k] || 0;
      days.set(e.date, d);
    }
    const dates = [...new Set([...days.keys(), ...weights.keys()])].sort();
    const rows = [['date', 'kcal', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'target_kcal', 'target_protein_g', 'weight_kg']];
    for (const d of dates) {
      const x = days.get(d), tg = targetFor(d);
      rows.push([d, x ? round(x.kcal) : '', x ? round(x.p, 1) : '', x ? round(x.c, 1) : '', x ? round(x.f, 1) : '', x ? round(x.fib, 1) : '', tg.kcal, tg.p, weights.get(d) ?? '']);
    }
    download(`makros-daily-${today()}.csv`, toCSV(rows), 'text/csv');
  };
  view.querySelector('[data-csve]').onclick = async () => {
    const entries = (await db.all('entries')).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
    const rows = [['date', 'slot', 'food', 'brand', 'amount', 'unit', 'kcal', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g']];
    for (const e of entries) rows.push([e.date, e.slot, e.name, e.brand || '', e.grams ?? '', e.grams ? (e.unit || 'g') : '', e.macros.kcal, e.macros.p, e.macros.c, e.macros.f, e.macros.fib]);
    download(`makros-entries-${today()}.csv`, toCSV(rows), 'text/csv');
  };
  view.querySelector('[data-wipe]').onclick = async () => {
    if (!(await confirmSheet('Erase everything?', 'All foods, meals, days, weights and settings on this device will be deleted. Export a backup first if you might want them back.', 'Erase all', true))) return;
    for (const st of ['entries', 'foods', 'meals', 'weights', 'settings']) await db.clear(st);
    location.reload();
  };
}

function toCSV(rows) {
  // semicolon-separated + BOM so Excel (PT locale) opens it cleanly
  return '﻿' + rows.map((r) => r.map((v) => {
    const sv = typeof v === 'number' ? String(v).replace('.', ',') : String(v ?? '');
    return /[;"\n]/.test(sv) ? `"${sv.replace(/"/g, '""')}"` : sv;
  }).join(';')).join('\r\n');
}
