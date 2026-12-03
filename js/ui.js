// UI plumbing: icons, bottom sheets, toast, downloads.
import { esc } from './util.js';

export const ICON = {
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9l-5.25 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg>',
  scan: '<svg viewBox="0 0 24 24"><path d="M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3M7 9v6M10 9v6M13 9v6M16.5 9v6"/></svg>',
  bolt: '<svg viewBox="0 0 24 24"><path d="M13 3L5 13h6l-1 8 8-10h-6z"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>',
  camera: '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  image: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/></svg>',
};

// ---- sheets (stackable bottom panels) ----
const stack = [];

export function openSheet({ title, body, footer = '', onMount, onClose, wide = false }) {
  const root = document.getElementById('sheetRoot');
  const back = document.createElement('div');
  back.className = 'sheet-back';
  const el = document.createElement('section');
  el.className = 'sheet';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', title);
  el.innerHTML = `
    <div class="grab"></div>
    <div class="sheet-h"><h2 class="h2">${esc(title)}</h2>
      <button class="icon-btn" data-close aria-label="Close">${ICON.close}</button></div>
    <div class="sheet-b">${body}</div>
    ${footer ? `<div class="sheet-f">${footer}</div>` : ''}`;
  if (wide) el.style.maxWidth = '720px';
  root.append(back, el);
  const entry = { el, back, onClose };
  stack.push(entry);
  back.addEventListener('click', () => closeSheet(entry));
  el.querySelector('[data-close]').addEventListener('click', () => closeSheet(entry));
  document.body.style.overflow = 'hidden';
  onMount?.(el, () => closeSheet(entry));
  const first = el.querySelector('[autofocus]');
  if (first && matchMedia('(pointer:fine)').matches) setTimeout(() => first.focus(), 60);
  return { el, close: () => closeSheet(entry) };
}

export function closeSheet(entry = stack[stack.length - 1]) {
  if (!entry) return;
  const i = stack.indexOf(entry);
  if (i === -1) return;
  stack.splice(i, 1);
  entry.onClose?.();
  entry.el.remove();
  entry.back.remove();
  if (!stack.length) document.body.style.overflow = '';
}
export function closeAllSheets() { while (stack.length) closeSheet(); }

document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && stack.length) closeSheet(); });

// ---- toast ----
let toastTimer;
export function toast(msg, action) {
  const t = document.getElementById('toast');
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button>${esc(action.label)}</button>` : ''}`;
  t.hidden = false;
  if (action) t.querySelector('button').onclick = () => { t.hidden = true; action.run(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, action ? 5000 : 2200);
}

// ---- confirm (sheet based so it matches the app) ----
export function confirmSheet(title, text, okLabel = 'Confirm', danger = false) {
  return new Promise((resolve) => {
    let done = false;
    openSheet({
      title,
      body: `<p class="muted">${esc(text)}</p>`,
      footer: `<button class="btn ghost" data-no>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${esc(okLabel)}</button>`,
      onMount: (el, close) => {
        el.querySelector('[data-no]').onclick = () => close();
        el.querySelector('[data-yes]').onclick = () => { done = true; close(); resolve(true); };
      },
      onClose: () => { if (!done) resolve(false); },
    });
  });
}

export function download(filename, text, type = 'application/json') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
