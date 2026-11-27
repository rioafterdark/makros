// MAKROS — entry point.
import { loadSettings, settings } from './db.js';
import { state, setRenderer } from './logic.js';
import { closeAllSheets } from './ui.js';
import { renderToday } from './views/today.js';
import { renderHistory } from './views/history.js';
import { renderFoods } from './views/foods.js';
import { renderSettings } from './views/settings.js';
import { openWelcome, openAdd } from './sheets.js';
import { debounce, today } from './util.js';
import { applySeeds } from './seed.js';

const view = document.getElementById('view');
const top = document.getElementById('topSub');
const VIEWS = { today: renderToday, history: renderHistory, foods: renderFoods, settings: renderSettings };

let rendering = Promise.resolve();
async function render() {
  rendering = rendering.then(async () => {
    document.querySelectorAll('.tabs [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === state.tab));
    const y = window.scrollY;
    await VIEWS[state.tab](view, top);
    window.scrollTo(0, y);
  }).catch((e) => {
    console.error(e);
    view.innerHTML = `<div class="card"><p class="eyebrow">Error</p><p class="small">${String(e.message || e)}</p></div>`;
  });
  return rendering;
}
setRenderer(render);

document.querySelector('.tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  if (state.tab === b.dataset.tab && b.dataset.tab === 'today') state.date = today();
  state.tab = b.dataset.tab;
  closeAllSheets();
  window.scrollTo(0, 0);
  render();
});

// re-draw charts on rotation / resize
window.addEventListener('resize', debounce(() => { if (state.tab === 'history') view._redraw?.(); }, 200));

// when the app comes back to the foreground on a new day, jump to today
let lastDay = today();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && today() !== lastDay) {
    if (state.date === lastDay) state.date = today();
    lastDay = today();
    render();
  }
});

// app shortcuts: ?add=1 opens the add sheet
async function boot() {
  await loadSettings();
  try { await applySeeds(); } catch (e) { console.error('seed', e); }
  await render();
  if (!settings().onboarded) openWelcome();
  else if (new URLSearchParams(location.search).get('add')) openAdd({});
}
boot();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
