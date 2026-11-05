// Adaptive coach — MacroFactor-style idea, simplified and transparent.
//
// 1. Weight trend: exponentially smoothed daily weight (alpha 0.1, "Hacker's Diet" style),
//    with missing days interpolated, so water swings don't drive decisions.
// 2. Expenditure: over the last WINDOW days,
//      TDEE ≈ average logged intake − (weight slope per day × KCAL_PER_KG)
//    (slope = least-squares line through your actual weigh-ins, so no smoothing lag)
//    blended with your starting estimate until there is enough data, then smoothed.
// 3. Check-in: target = expenditure ± what your chosen weekly rate requires.
//    Protein and fat stay fixed in grams; carbs absorb the change.

import { addDays, daysBetween, ymd, today, round, mean } from './util.js';

export const KCAL_PER_KG = 7700;
const ALPHA = 0.1;
const WINDOW = 21;
const MIN_LOGGED = 7;

// weights: [{date, kg}] any order. Returns [{date, raw|null, trend}] for every day first→to.
export function weightTrend(weights, to = today()) {
  const w = [...weights].filter((x) => x.kg > 0).sort((a, b) => a.date.localeCompare(b.date));
  if (!w.length) return [];
  const byDate = new Map(w.map((x) => [x.date, x.kg]));
  const out = [];
  let trend = w[0].kg;
  let prev = { date: w[0].date, kg: w[0].kg };
  let nextIdx = 1;
  const end = to > w[w.length - 1].date ? to : w[w.length - 1].date;
  for (let d = w[0].date; d <= end; d = addDays(d, 1)) {
    let raw = byDate.has(d) ? byDate.get(d) : null;
    let val = raw;
    if (val == null) {
      // interpolate between previous and next real weigh-in; hold flat after the last one
      while (nextIdx < w.length && w[nextIdx].date <= d) nextIdx++;
      const nxt = w[nextIdx];
      if (nxt) {
        const span = daysBetween(prev.date, nxt.date);
        val = prev.kg + ((nxt.kg - prev.kg) * daysBetween(prev.date, d)) / span;
      } else val = trend;
    } else {
      prev = { date: d, kg: raw };
    }
    trend = trend + ALPHA * (val - trend);
    out.push({ date: d, raw, trend });
  }
  return out;
}

// Least-squares slope (kg/day) of real weigh-ins between two dates. Unlike the smoothed
// trend it has no lag, so it is what the expenditure maths uses.
export function weightSlope(weights, from, to) {
  const pts = weights.filter((w) => w.date >= from && w.date <= to && w.kg > 0);
  if (pts.length < 5 || daysBetween(pts[0].date, pts[pts.length - 1].date) < 10) return null;
  const xs = pts.map((p) => daysBetween(from, p.date)), ys = pts.map((p) => p.kg);
  const mx = mean(xs), my = mean(ys);
  let num = 0, den = 0;
  for (let i = 0; i < xs.length; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; }
  return den ? num / den : null;
}

// intakeByDate: Map date -> kcal for days that have at least one entry (logged days)
export function expenditureSeries(trend, intakeByDate, initialTdee, weights = []) {
  if (!trend.length) return [];
  const sorted = [...weights].sort((a, b) => a.date.localeCompare(b.date));
  const tByDate = new Map(trend.map((t) => [t.date, t.trend]));
  const out = [];
  let est = initialTdee;
  for (const t of trend) {
    const d = t.date;
    const start = addDays(d, -WINDOW + 1);
    const startDate = tByDate.has(start) ? start : trend[0].date;
    const span = Math.max(1, daysBetween(startDate, d));
    const intakes = [];
    for (let x = startDate; x <= d; x = addDays(x, 1)) if (intakeByDate.has(x)) intakes.push(intakeByDate.get(x));
    let raw = null;
    const slope = weightSlope(sorted, startDate, d);
    if (intakes.length >= MIN_LOGGED && span >= 7 && slope != null) {
      raw = mean(intakes) - slope * KCAL_PER_KG;
      raw = Math.min(initialTdee * 1.6, Math.max(initialTdee * 0.6, raw));
      const conf = Math.min(1, intakes.length / 14) * Math.min(1, span / 14);
      const blended = initialTdee * (1 - conf) + raw * conf;
      est = est + 0.15 * (blended - est);
    }
    out.push({ date: d, tdee: est, raw, logged: intakes.length });
  }
  return out;
}

export function currentState(weights, intakeByDate, coach) {
  const trend = weightTrend(weights);
  const exp = expenditureSeries(trend, intakeByDate, coach.initialTdee, weights);
  const last = trend[trend.length - 1];
  const lastExp = exp[exp.length - 1];
  const tdee = lastExp ? lastExp.tdee : coach.initialTdee;
  const dataBacked = !!(lastExp && lastExp.raw != null);

  // actual rate: slope of the last 3 weeks of weigh-ins (kg/week)
  let ratePerWeek = null;
  if (last) {
    const sl = weightSlope([...weights].sort((a, b) => a.date.localeCompare(b.date)), addDays(last.date, -20), last.date);
    if (sl != null) ratePerWeek = sl * 7;
  }
  return { trend, exp, trendWeight: last ? last.trend : null, tdee, dataBacked, ratePerWeek };
}

export function recommend(state, coach) {
  const tw = state.trendWeight;
  const sign = coach.goal === 'lose' ? -1 : coach.goal === 'gain' ? 1 : 0;
  const weekly = tw ? (coach.ratePct / 100) * tw * sign : 0; // kg/week
  const dailyDelta = (weekly * KCAL_PER_KG) / 7;
  let kcal = state.tdee + dailyDelta;
  kcal = Math.max(1500, Math.round(kcal / 10) * 10);
  const p = coach.proteinG;
  let f = coach.fatG;
  let c = (kcal - p * 4 - f * 9) / 4;
  if (c < 80) { // squeeze fat (min 50 g) before carbs go silly-low
    f = Math.max(50, f - Math.ceil((80 - c) * 4 / 9));
    c = (kcal - p * 4 - f * 9) / 4;
  }
  c = Math.max(0, c);
  let eta = null;
  if (coach.goalWeight && tw && weekly) {
    const weeks = (coach.goalWeight - tw) / weekly;
    if (weeks > 0) eta = ymd(new Date(Date.now() + weeks * 7 * 86400000));
  }
  return { kcal, p: round(p), c: round(c), f: round(f), fib: coach.fiberG, weeklyKg: weekly, eta };
}

export function checkInDue(coach) {
  if (!coach.lastCheckIn) return true;
  return daysBetween(coach.lastCheckIn, today()) >= 7;
}
