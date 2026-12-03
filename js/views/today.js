import { db, settings, targetFor } from '../db.js';
import { esc, fmt, num, prettyDate, addDays, today } from '../util.js';
import { ICON, openSheet, toast } from '../ui.js';
import { state, render, totals, slots, copyEntries, copyToDay, saveWeight, intakeMap } from '../logic.js';
import { openAdd, openEntry, openQuick, openScanner, openCheckIn, openMealBuilder, pickSlot } from '../sheets.js';
import { checkInDue, weightTrend } from '../coach.js';

function meterPct(v, t) { return t > 0 ? Math.min(100, (v / t) * 100) : 0; }

export async function renderToday(view, top) {
  const d = state.date;
  top.innerHTML = `<div class="datenav">
      <button class="arrow" data-prev aria-label="Previous day">${ICON.left}</button>
      <label class="datebtn">${prettyDate(d)}<input type="date" value="${d}" data-pick aria-label="Pick a date"></label>
      <button class="arrow" data-next aria-label="Next day">${ICON.right}</button></div>`;
  top.querySelector('[data-prev]').onclick = () => { state.date = addDays(d, -1); render(); };
  top.querySelector('[data-next]').onclick = () => { state.date = addDays(d, 1); render(); };
  top.querySelector('[data-pick]').onchange = (e) => { if (e.target.value) { state.date = e.target.value; render(); } };

  const [entries, weightRow, allWeights, yEntries] = await Promise.all([
    db.entriesFor(d), db.get('weights', d), db.all('weights'), db.entriesFor(addDays(d, -1)),
  ]);
  entries.sort((a, b) => a.createdAt - b.createdAt);
  const t = targetFor(d);
  const tot = totals(entries);
  const left = t.kcal - tot.kcal;
  const s = settings();

  // weight trend for the hint
  const trend = weightTrend(allWeights, d).find((x) => x.date === d);

  let html = '';

  if (d === today() && checkInDue(s.coach)) {
    html += `<button class="card banner row" data-checkin style="width:100%;text-align:left;color:inherit">
      <div class="grow"><div class="t">Weekly check-in ready</div><div class="small muted">Review your trend and update targets</div></div>${ICON.right.replace('<svg', '<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"')}</button>`;
  }

  html += `<section class="card" aria-label="Daily summary">
    <div class="hero">
      <div><div class="big ${left < 0 ? 'over' : ''}">${fmt(Math.abs(left))}</div>
        <div class="lbl">${left < 0 ? 'kcal over target' : 'kcal left'}</div></div>
      <div class="side"><b>${fmt(tot.kcal)}</b> / ${fmt(t.kcal)} kcal</div>
    </div>
    <div class="meter kcal ${tot.kcal > t.kcal * 1.02 ? 'over' : ''}"><i style="width:${meterPct(tot.kcal, t.kcal)}%"></i></div>
    <div class="macros">
      ${[['p', 'Protein'], ['c', 'Carbs'], ['f', 'Fat'], ['fib', 'Fiber']].map(([k, l]) => {
        const v = tot[k], tg = t[k], rem = tg - v;
        return `<div class="macro"><div class="name">${l}</div>
          <div class="val">${fmt(v)}<small> / ${fmt(tg)} g</small></div>
          <div class="meter ${k === 'p' ? 'p' : ''} ${k !== 'p' && k !== 'fib' && v > tg * 1.05 ? 'over' : ''}"><i style="width:${meterPct(v, tg)}%"></i></div>
          <div class="left">${rem >= 0 ? `${fmt(rem)} g left` : `${fmt(-rem)} g over`}</div></div>`;
      }).join('')}
    </div>
    <hr class="sep">
    <div class="weightrow">
      <span class="small muted">Weight</span>
      <input class="input" inputmode="decimal" data-weight placeholder="kg" value="${weightRow ? weightRow.kg : ''}" aria-label="Weight in kg">
      <span class="small muted">kg</span>
      <span class="trend grow" style="text-align:right">${trend ? `Trend ${fmt(trend.trend, 1)} kg` : 'Weigh in each morning'}</span>
    </div>
  </section>`;

  for (const sl of slots()) {
    const es = entries.filter((e) => e.slot === sl);
    const st = totals(es);
    html += `<section class="slot" aria-label="${esc(sl)}">
      <div class="slot-h"><div class="grow"><div class="t">${esc(sl)}</div>
        <div class="s">${es.length ? `${fmt(st.kcal)} kcal · P ${fmt(st.p)} · C ${fmt(st.c)} · F ${fmt(st.f)}` : 'Empty'}</div></div>
        <button class="icon-btn" data-slotmenu="${esc(sl)}" aria-label="${esc(sl)} options">${ICON.more}</button></div>
      ${es.map((e) => `<button class="entry" data-entry="${e.id}">
        <div style="min-width:0"><div class="n">${esc(e.name)}</div>
        <div class="d">${e.grams ? `${fmt(e.grams)} ${e.unit || 'g'}` : 'Quick add'}${e.brand ? ' · ' + esc(e.brand) : ''}</div></div>
        <div class="k">${fmt(e.macros.kcal)}<small>P ${fmt(e.macros.p)} · C ${fmt(e.macros.c)} · F ${fmt(e.macros.f)}</small></div></button>`).join('')}
      <div class="slot-add"><button class="btn sm" data-add="${esc(sl)}">${ICON.plus.replace('<svg', '<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"')} Add food</button></div>
    </section>`;
  }

  if (!entries.length && yEntries.length) {
    html += `<button class="btn gold block" data-copyday>${ICON.copy.replace('<svg', '<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"')} Copy ${prettyDate(addDays(d, -1)).toLowerCase()} (${yEntries.length} items)</button>`;
  }

  view.innerHTML = html;

  view.querySelector('[data-checkin]')?.addEventListener('click', openCheckIn);
  view.querySelectorAll('[data-add]').forEach((b) => b.onclick = () => openAdd({ date: d, slot: b.dataset.add }));
  view.querySelectorAll('[data-entry]').forEach((b) => b.onclick = () => openEntry(entries.find((e) => e.id === b.dataset.entry)));
  view.querySelector('[data-copyday]')?.addEventListener('click', async () => {
    const c = await copyEntries(addDays(d, -1), d);
    render();
    toast(`Copied ${c.length} items`, { label: 'Undo', run: async () => { for (const e of c) await db.del('entries', e.id); render(); } });
  });
  const wi = view.querySelector('[data-weight]');
  wi.addEventListener('change', async () => {
    await saveWeight(d, num(wi.value));
    toast(num(wi.value) ? 'Weight saved' : 'Weight cleared');
    render();
  });
  view.querySelectorAll('[data-slotmenu]').forEach((b) => b.onclick = () => slotMenu(b.dataset.slotmenu, d, entries.filter((e) => e.slot === b.dataset.slotmenu)));
}

function slotMenu(slot, date, slotEntries) {
  openSheet({
    title: slot,
    body: `<div class="list">
      <button class="item" data-a="quick"><div class="main"><div class="n">Quick add</div><div class="d">Type calories/macros directly</div></div></button>
      ${date !== today() ? `<button class="item" data-a="totoday" ${slotEntries.length ? '' : 'disabled'}><div class="main"><div class="n ${slotEntries.length ? '' : 'dim'}" style="color:var(--gold)">Add this ${esc(slot.toLowerCase())} to today</div><div class="d">Copy all ${slotEntries.length} items into today — you pick the meal</div></div></button>` : ''}
      <button class="item" data-a="scan"><div class="main"><div class="n">Scan barcode</div><div class="d">Find a packaged product</div></div></button>
      <button class="item" data-a="copyy"><div class="main"><div class="n">Copy from previous day</div><div class="d">Same ${esc(slot.toLowerCase())} as ${prettyDate(addDays(date, -1)).toLowerCase()}</div></div></button>
      <button class="item" data-a="save" ${slotEntries.length ? '' : 'disabled'}><div class="main"><div class="n ${slotEntries.length ? '' : 'dim'}">Save as meal</div><div class="d">Reuse these ${slotEntries.length} items in one tap</div></div></button>
      <button class="item" data-a="clear" ${slotEntries.length ? '' : 'disabled'}><div class="main"><div class="n ${slotEntries.length ? '' : 'dim'}" style="color:var(--crimson-hi)">Clear ${esc(slot.toLowerCase())}</div></div></button>
    </div>`,
    onMount: (el, close) => {
      el.querySelector('[data-a="quick"]').onclick = () => { close(); openQuick({ date, slot }); };
      el.querySelector('[data-a="scan"]').onclick = () => { close(); openScanner({ date, slot }); };
      el.querySelector('[data-a="totoday"]')?.addEventListener('click', async () => {
        if (!slotEntries.length) return;
        close();
        const s = await pickSlot({ title: 'Add to today', cur: slot, note: `${slotEntries.length} items from ${prettyDate(date).toLowerCase()}'s ${slot.toLowerCase()}` });
        if (!s) return;
        const c = await copyToDay(slotEntries, today(), s);
        render();
        toast(`Added ${c.length} items to today · ${s}`, { label: 'View', run: () => { state.date = today(); render(); } });
      });
      el.querySelector('[data-a="copyy"]').onclick = async () => {
        close();
        const c = await copyEntries(addDays(date, -1), date, slot);
        render();
        toast(c.length ? `Copied ${c.length} items` : 'Nothing there to copy', c.length ? { label: 'Undo', run: async () => { for (const e of c) await db.del('entries', e.id); render(); } } : undefined);
      };
      el.querySelector('[data-a="save"]').onclick = () => {
        if (!slotEntries.length) return;
        close();
        openMealBuilder({ draftItems: slotEntries.map((e) => e.foodId && e.grams ? { foodId: e.foodId, grams: e.grams } : { name: e.name, macros: e.macros }) });
      };
      el.querySelector('[data-a="clear"]').onclick = async () => {
        if (!slotEntries.length) return;
        close();
        for (const e of slotEntries) await db.del('entries', e.id);
        render();
        toast(`Cleared ${slot}`, { label: 'Undo', run: async () => { await db.putMany('entries', slotEntries); render(); } });
      };
    },
  });
}

export { intakeMap };
