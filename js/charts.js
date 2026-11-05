// Tiny dependency-free SVG charts with a hover/tap tooltip.
// One y-axis per chart, thin marks, recessive grid, rounded bar ends anchored to the baseline.

const NS = 'http://www.w3.org/2000/svg';

function niceStep(range, ticks = 4) {
  const raw = range / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
}

function barPath(x, y, w, h, r) {
  // rounded top corners, square base (anchored to baseline)
  r = Math.min(r, w / 2, h);
  if (h <= 0) return '';
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/**
 * opts = {
 *   labels: ['2026-11-01', ...]         x categories (dates)
 *   series: [{ type:'bar'|'line'|'dots', values:[n|null], color, name }]
 *   ref:    { values:[n|null], label }   optional dashed target (step line)
 *   zero:   true                         include zero in y domain
 *   height: 190
 *   fmtY:   n => string
 *   fmtX:   label => string
 *   tip:    i => html string
 * }
 */
export function renderChart(el, opts) {
  el.innerHTML = '';
  el.classList.add('chart');
  const W = Math.max(260, el.clientWidth || 340);
  const H = opts.height || 190;
  const m = { l: 40, r: 10, t: 12, b: 24 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const n = opts.labels.length;
  if (!n) { el.innerHTML = '<p class="muted small chart-empty">No data in this range yet.</p>'; return; }

  const all = [];
  for (const s of opts.series) for (const v of s.values) if (v != null && Number.isFinite(v)) all.push(v);
  if (opts.ref) for (const v of opts.ref.values) if (v != null) all.push(v);
  if (!all.length) { el.innerHTML = '<p class="muted small chart-empty">No data in this range yet.</p>'; return; }
  let lo = Math.min(...all), hi = Math.max(...all);
  if (opts.zero !== false) lo = Math.min(0, lo);
  if (hi === lo) { hi += 1; lo -= opts.zero === false ? 1 : 0; }
  const pad = opts.zero === false ? (hi - lo) * 0.12 : 0;
  const step = niceStep(hi - lo + pad * 2);
  const y0 = opts.zero === false ? Math.floor((lo - pad) / step) * step : lo;
  const y1 = Math.ceil((hi + pad) / step) * step;
  const Y = (v) => m.t + ih - ((v - y0) / (y1 - y0)) * ih;
  const band = iw / n;
  const X = (i) => m.l + band * i + band / 2;

  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('width', W);
  svg.setAttribute('height', H);
  svg.setAttribute('role', 'img');
  if (opts.aria) svg.setAttribute('aria-label', opts.aria);
  const fmtY = opts.fmtY || ((v) => Math.round(v).toLocaleString('en-GB'));
  let html = '';

  // grid + y labels
  for (let v = y0; v <= y1 + 1e-9; v += step) {
    const y = Y(v);
    html += `<line x1="${m.l}" x2="${W - m.r}" y1="${y}" y2="${y}" class="grid"/>`;
    html += `<text x="${m.l - 6}" y="${y + 3.5}" class="axis" text-anchor="end">${fmtY(v)}</text>`;
  }
  // x labels: first, middle, last
  const fmtX = opts.fmtX || ((s) => s);
  const xi = n <= 2 ? [...Array(n).keys()] : [0, Math.floor((n - 1) / 2), n - 1];
  for (const i of xi) {
    const anchor = i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle';
    const x = i === 0 ? m.l : i === n - 1 ? W - m.r : X(i);
    html += `<text x="${x}" y="${H - 6}" class="axis" text-anchor="${anchor}">${fmtX(opts.labels[i])}</text>`;
  }

  // series
  for (const s of opts.series) {
    if (s.type === 'bar') {
      const bw = Math.max(2, Math.min(18, band - 2));
      for (let i = 0; i < n; i++) {
        const v = s.values[i];
        if (v == null || v <= 0) continue;
        const y = Y(v), h = Y(y0 < 0 ? 0 : y0) - y;
        html += `<path d="${barPath(X(i) - bw / 2, y, bw, h, 4)}" fill="${s.color}" ${s.opacity ? `opacity="${s.opacity}"` : ''}/>`;
      }
    } else if (s.type === 'line') {
      let d = '', pen = false;
      for (let i = 0; i < n; i++) {
        const v = s.values[i];
        if (v == null) { pen = false; continue; }
        d += `${pen ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`;
        pen = true;
      }
      html += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    } else if (s.type === 'dots') {
      for (let i = 0; i < n; i++) {
        const v = s.values[i];
        if (v == null) continue;
        html += `<circle cx="${X(i)}" cy="${Y(v)}" r="3" fill="${s.color}" stroke="var(--surface)" stroke-width="1.5"/>`;
      }
    }
  }

  // target step line
  if (opts.ref) {
    let d = '';
    let prev = null;
    for (let i = 0; i < n; i++) {
      const v = opts.ref.values[i];
      if (v == null) { prev = null; continue; }
      const xl = m.l + band * i, xr = xl + band;
      d += prev == null ? `M${xl},${Y(v)}` : `L${xl},${Y(v)}`;
      d += `L${xr},${Y(v)}`;
      prev = v;
    }
    html += `<path d="${d}" fill="none" class="ref"/>`;
    const last = opts.ref.values[n - 1];
    if (last != null && opts.ref.label) html += `<text x="${W - m.r}" y="${Y(last) - 5}" class="axis ref-label" text-anchor="end">${opts.ref.label}</text>`;
  }

  html += `<line class="cross" x1="0" x2="0" y1="${m.t}" y2="${m.t + ih}" style="display:none"/>`;
  html += `<rect class="hit" x="${m.l}" y="0" width="${iw}" height="${H}" fill="transparent"/>`;
  svg.innerHTML = html;
  el.appendChild(svg);

  // hover / tap tooltip
  if (!opts.tip) return;
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.hidden = true;
  el.appendChild(tip);
  const cross = svg.querySelector('.cross');
  const move = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.floor((px - m.l) / band)));
    cross.setAttribute('x1', X(i)); cross.setAttribute('x2', X(i)); cross.style.display = '';
    tip.innerHTML = opts.tip(i);
    tip.hidden = false;
    const left = (X(i) / W) * r.width;
    const tw = tip.offsetWidth;
    tip.style.left = `${Math.max(0, Math.min(r.width - tw, left - tw / 2))}px`;
  };
  const leave = () => { tip.hidden = true; cross.style.display = 'none'; };
  const hit = svg.querySelector('.hit');
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', leave);
}
