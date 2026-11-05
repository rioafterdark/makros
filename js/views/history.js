import { db, settings, targetFor } from '../db.js';
import { fmt, round, addDays, today, shortDate, weekday, mean, parseYmd, ymd, daysBetween } from '../util.js';
import { state, render, dailyTotals, intakeMap } from '../logic.js';
import { currentState } from '../coach.js';
import { renderChart } from '../charts.js';
import { openCheckIn } from '../sheets.js';

const C_SERIES = '#E0484D';   // crimson on dark
const C_GOLD = '#CDAB58';
const C_NEUTRAL = '#6E666B';

export async function renderHistory(view, top) {
  top.innerHTML = '';
  const s = settings();
  const end = today();
  const [allEntriesDates, weights] = await Promise.all([intakeMap(), db.all('weights')]);
  const firstLogged = [...allEntriesDates.keys(), ...weights.map((w) => w.date)].sort()[0] || end;
  const span = state.historyRange === 0 ? Math.max(7, daysBetween(firstLogged, end) + 1) : state.historyRange;
  const start = addDays(end, -(span - 1));

  const days = [];
  for (let d = start; d <= end; d = addDays(d, 1)) days.push(d);
  const totalsMap = await dailyTotals(start, end);
  const logged = days.filter((d) => totalsMap.has(d));
  const st = currentState(weights, allEntriesDates, s.coach);
  const trendMap = new Map(st.trend.map((t) => [t.date, t]));
  const expMap = new Map(st.exp.map((e) => [e.date, e]));

  // ---- stats (logged days only) ----
  const avg = (k) => mean(logged.map((d) => totalsMap.get(d)[k]));
  const avgT = (k) => mean(logged.map((d) => targetFor(d)[k]));
  const within = logged.filter((d) => Math.abs(totalsMap.get(d).kcal - targetFor(d).kcal) <= targetFor(d).kcal * 0.1).length;
  const protHit = logged.filter((d) => totalsMap.get(d).p >= targetFor(d).p * 0.9).length;
  const tw0 = trendMap.get(start)?.trend ?? st.trend.find((t) => t.date >= start)?.trend;
  const tw1 = trendMap.get(end)?.trend;
  const twChange = tw0 != null && tw1 != null ? tw1 - tw0 : null;

  const ranges = [[7, '7D'], [30, '30D'], [90, '90D'], [0, 'All']];
  let html = `<div class="chips" style="margin-bottom:12px">${ranges.map(([v, l]) => `<button class="chip ${state.historyRange === v ? 'on' : ''}" data-r="${v}">${l}</button>`).join('')}</div>`;

  if (!logged.length && !weights.length) {
    view.innerHTML = html + `<div class="card empty"><span class="glyph">M</span>No history yet.<br>Log a few days and weigh in each morning — trends and analysis appear here.</div>`;
    bindRanges(view);
    return;
  }

  const kc = avg('kcal');
  html += `<div class="tiles">
    <div class="tile"><div class="l">Avg calories</div><div class="v">${Number.isFinite(kc) ? fmt(kc) : '—'}</div><div class="s">target ${Number.isFinite(avgT('kcal')) ? fmt(avgT('kcal')) : '—'}</div></div>
    <div class="tile"><div class="l">Avg protein</div><div class="v">${Number.isFinite(avg('p')) ? fmt(avg('p')) + '<small class="small muted"> g</small>' : '—'}</div><div class="s">hit ≥90% on ${protHit}/${logged.length} days</div></div>
    <div class="tile"><div class="l">On target</div><div class="v">${logged.length ? Math.round((within / logged.length) * 100) + '%' : '—'}</div><div class="s">days within ±10% kcal</div></div>
    <div class="tile"><div class="l">Logged</div><div class="v">${logged.length}<small class="small muted">/${days.length}</small></div><div class="s">${streak(allEntriesDates)} day streak</div></div>
  </div>`;

  // ---- coach summary ----
  html += `<section class="card"><div class="row between"><div><p class="eyebrow">Coach</p>
      <div class="h2">${fmt(st.tdee)} <span class="small muted">kcal maintenance</span></div>
      <div class="small muted">${st.dataBacked ? 'Estimated from your intake and weight trend' : 'Starting estimate — needs more logged days + weigh-ins'}</div></div>
      <button class="btn sm gold" data-checkin>Check-in</button></div></section>`;

  // ---- weight ----
  const wRaw = days.map((d) => trendMap.get(d)?.raw ?? null);
  const wTrend = days.map((d) => (trendMap.has(d) ? round(trendMap.get(d).trend, 2) : null));
  html += `<section class="card"><p class="eyebrow">Weight</p>
    <div class="row between"><div class="h2">${tw1 != null ? fmt(tw1, 1) + ' kg' : '—'}</div>
      <div class="small muted" style="text-align:right">${twChange != null ? `${twChange > 0 ? '+' : ''}${fmt(twChange, 1)} kg this range` : ''}<br>${st.ratePerWeek != null ? `${st.ratePerWeek > 0 ? '+' : ''}${fmt(st.ratePerWeek, 2)} kg/week (last 3 weeks)` : ''}</div></div>
    <div class="legend"><span><i style="background:${C_SERIES}"></i>Trend</span><span><i class="dot" style="background:${C_NEUTRAL}"></i>Weigh-ins</span></div>
    <div data-chart="weight"></div></section>`;

  // ---- expenditure ----
  html += `<section class="card"><p class="eyebrow">Intake vs maintenance</p>
    <div class="legend"><span><i style="background:${C_NEUTRAL};height:8px;width:8px;border-radius:2px"></i>Calories eaten</span><span><i style="background:${C_GOLD}"></i>Estimated maintenance</span></div>
    <div data-chart="exp"></div></section>`;

  // ---- calories + protein ----
  html += `<section class="card"><p class="eyebrow">Calories</p>
    <div class="legend"><span><i style="background:${C_SERIES};height:8px;width:8px;border-radius:2px"></i>Eaten</span><span><i class="dash"></i>Target</span></div>
    <div data-chart="kcal"></div></section>
    <section class="card"><p class="eyebrow">Protein</p>
    <div class="legend"><span><i style="background:${C_GOLD};height:8px;width:8px;border-radius:2px"></i>Eaten</span><span><i class="dash"></i>Target</span></div>
    <div data-chart="p"></div></section>`;

  // ---- macro split ----
  if (logged.length) {
    const P = avg('p') * 4, Cc = avg('c') * 4, F = avg('f') * 9, T = P + Cc + F || 1;
    html += `<section class="card"><p class="eyebrow">Average split</p>
      <div class="split" role="img" aria-label="Protein ${Math.round(P / T * 100)}%, carbs ${Math.round(Cc / T * 100)}%, fat ${Math.round(F / T * 100)}%">
        <i style="width:${P / T * 100}%;background:${C_GOLD}"></i><i style="width:${Cc / T * 100}%;background:#B9B0B3"></i><i style="width:${F / T * 100}%;background:${C_SERIES}"></i></div>
      <div class="legend"><span><i class="dot" style="background:${C_GOLD}"></i>Protein ${Math.round(P / T * 100)}% · ${fmt(avg('p'))} g</span>
        <span><i class="dot" style="background:#B9B0B3"></i>Carbs ${Math.round(Cc / T * 100)}% · ${fmt(avg('c'))} g</span>
        <span><i class="dot" style="background:${C_SERIES}"></i>Fat ${Math.round(F / T * 100)}% · ${fmt(avg('f'))} g</span>
        <span>Fiber ${fmt(avg('fib'))} g</span></div></section>`;
  }

  // ---- weekly table ----
  const weeks = weekRows(days, totalsMap, trendMap);
  if (weeks.length) {
    html += `<section class="card"><p class="eyebrow">Weekly averages</p><div class="tablewrap"><table class="t">
      <thead><tr><th>Week of</th><th>kcal</th><th>P</th><th>C</th><th>F</th><th>Trend</th><th>Δ</th></tr></thead><tbody>
      ${weeks.map((w) => `<tr><td>${shortDate(w.start)}</td><td>${w.n ? fmt(w.kcal) : '—'}</td><td>${w.n ? fmt(w.p) : '—'}</td><td>${w.n ? fmt(w.c) : '—'}</td><td>${w.n ? fmt(w.f) : '—'}</td>
        <td>${w.trend != null ? fmt(w.trend, 1) : '—'}</td><td>${w.delta != null ? (w.delta > 0 ? '+' : '') + fmt(w.delta, 2) : '—'}</td></tr>`).join('')}
      </tbody></table></div><p class="small muted" style="margin:8px 0 0">Averages use logged days only.</p></section>`;
  }

  // ---- day list ----
  const recent = [...days].reverse().filter((d) => totalsMap.has(d) || trendMap.get(d)?.raw != null).slice(0, 60);
  html += `<section class="card"><p class="eyebrow">Days</p><div class="tablewrap"><table class="t">
    <thead><tr><th>Day</th><th>kcal</th><th>P</th><th>C</th><th>F</th><th>kg</th></tr></thead><tbody>
    ${recent.map((d) => {
      const t = totalsMap.get(d), tg = targetFor(d), w = trendMap.get(d)?.raw;
      const ok = t && Math.abs(t.kcal - tg.kcal) <= tg.kcal * 0.1;
      return `<tr class="click" data-day="${d}"><td>${weekday(d)} ${shortDate(d)}</td>
        <td>${t ? `${fmt(t.kcal)}${ok ? ' <span class="okmark" aria-label="on target">✓</span>' : ''}` : '<span class="muted">—</span>'}</td>
        <td>${t ? fmt(t.p) : ''}</td><td>${t ? fmt(t.c) : ''}</td><td>${t ? fmt(t.f) : ''}</td><td>${w != null ? fmt(w, 1) : ''}</td></tr>`;
    }).join('')}
    </tbody></table></div><p class="small muted" style="margin:8px 0 0">✓ = within ±10% of the calorie target. Tap a day to open it.</p></section>`;

  view.innerHTML = html;
  bindRanges(view);
  view.querySelector('[data-checkin]')?.addEventListener('click', openCheckIn);
  view.querySelectorAll('[data-day]').forEach((r) => r.onclick = () => { state.date = r.dataset.day; state.tab = 'today'; render(); });

  const fx = (d) => shortDate(d);
  const draw = () => {
    renderChart(view.querySelector('[data-chart="weight"]'), {
      labels: days, zero: false, fmtX: fx, fmtY: (v) => fmt(v, 1), aria: 'Weight trend and weigh-ins',
      series: [{ type: 'dots', values: wRaw, color: C_NEUTRAL }, { type: 'line', values: wTrend, color: C_SERIES }],
      tip: (i) => `<b>${weekday(days[i])} ${shortDate(days[i])}</b><br>Trend ${wTrend[i] != null ? fmt(wTrend[i], 1) + ' kg' : '—'}${wRaw[i] != null ? `<br>Weighed ${fmt(wRaw[i], 1)} kg` : ''}`,
    });
    const eaten = days.map((d) => (totalsMap.has(d) ? round(totalsMap.get(d).kcal) : null));
    const exp = days.map((d) => (expMap.has(d) ? round(expMap.get(d).tdee) : null));
    renderChart(view.querySelector('[data-chart="exp"]'), {
      labels: days, fmtX: fx, aria: 'Calories eaten versus estimated maintenance',
      series: [{ type: 'bar', values: eaten, color: C_NEUTRAL }, { type: 'line', values: exp, color: C_GOLD }],
      tip: (i) => `<b>${weekday(days[i])} ${shortDate(days[i])}</b><br>Eaten ${eaten[i] != null ? fmt(eaten[i]) : '—'}<br>Maintenance ${exp[i] != null ? fmt(exp[i]) : '—'}`,
    });
    const kRef = days.map((d) => targetFor(d).kcal);
    renderChart(view.querySelector('[data-chart="kcal"]'), {
      labels: days, fmtX: fx, aria: 'Daily calories versus target',
      series: [{ type: 'bar', values: eaten, color: C_SERIES }], ref: { values: kRef, label: `Target ${fmt(kRef[kRef.length - 1])}` },
      tip: (i) => `<b>${weekday(days[i])} ${shortDate(days[i])}</b><br>${eaten[i] != null ? fmt(eaten[i]) + ' kcal' : 'Not logged'}<br><span class="muted">Target ${fmt(kRef[i])}</span>`,
    });
    const pv = days.map((d) => (totalsMap.has(d) ? round(totalsMap.get(d).p) : null));
    const pRef = days.map((d) => targetFor(d).p);
    renderChart(view.querySelector('[data-chart="p"]'), {
      labels: days, fmtX: fx, aria: 'Daily protein versus target',
      series: [{ type: 'bar', values: pv, color: C_GOLD }], ref: { values: pRef, label: `Target ${fmt(pRef[pRef.length - 1])} g` },
      tip: (i) => `<b>${weekday(days[i])} ${shortDate(days[i])}</b><br>${pv[i] != null ? fmt(pv[i]) + ' g protein' : 'Not logged'}<br><span class="muted">Target ${fmt(pRef[i])} g</span>`,
    });
  };
  draw();
  view._redraw = draw;
}

function bindRanges(view) {
  view.querySelectorAll('[data-r]').forEach((b) => b.onclick = () => { state.historyRange = +b.dataset.r; render(); });
}

function streak(intake) {
  let n = 0;
  let d = intake.has(today()) ? today() : addDays(today(), -1);
  while (intake.has(d)) { n++; d = addDays(d, -1); }
  return n;
}

function weekRows(days, totalsMap, trendMap) {
  // weeks start Monday
  const out = new Map();
  for (const d of days) {
    const dt = parseYmd(d);
    const mon = new Date(dt); mon.setDate(dt.getDate() - ((dt.getDay() + 6) % 7));
    const k = ymd(mon);
    if (!out.has(k)) out.set(k, { start: k, ds: [] });
    out.get(k).ds.push(d);
  }
  const rows = [...out.values()].map((w) => {
    const l = w.ds.filter((d) => totalsMap.has(d));
    const a = (k) => mean(l.map((d) => totalsMap.get(d)[k]));
    const lastT = [...w.ds].reverse().map((d) => trendMap.get(d)?.trend).find((x) => x != null);
    return { start: w.start, n: l.length, kcal: a('kcal'), p: a('p'), c: a('c'), f: a('f'), trend: lastT ?? null };
  });
  for (let i = 0; i < rows.length; i++) rows[i].delta = i && rows[i].trend != null && rows[i - 1].trend != null ? rows[i].trend - rows[i - 1].trend : null;
  return rows.reverse().filter((r) => r.n || r.trend != null);
}
