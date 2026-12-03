// MAKROS service worker — offline app shell.
// Bump VERSION whenever you change any file so phones pick up the update.
const VERSION = 'makros-v1.2.0';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './js/db.js',
  './js/util.js',
  './js/coach.js',
  './js/charts.js',
  './js/off.js',
  './js/seed.js',
  './js/label.js',
  './js/ui.js',
  './js/logic.js',
  './js/sheets.js',
  './js/views/today.js',
  './js/views/history.js',
  './js/views/foods.js',
  './js/views/settings.js',
  './fonts/unifraktur.woff2',
  './fonts/cormorant-500.woff2',
  './fonts/cormorant-700.woff2',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Food database and scanner library: always network (never cache API answers here).
  if (url.origin !== self.location.origin) return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => {
      // The label reader's engine and language files never change for a given version: serve from cache
      if (hit && url.pathname.includes('/js/vendor/')) return hit;
      const net = fetch(e.request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(e.request, copy));
          }
          return res;
        })
        .catch(() => hit);
      return hit || net;
    })
  );
});
