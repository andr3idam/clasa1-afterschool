/*
 * Service worker for clasa1.
 *
 * Two jobs:
 *   1. Make the app installable and keep the shell (CSS/JS/icons) available when the
 *      network hiccups — cached per full URL, so a deploy that bumps ?v=<hash> always
 *      fetches the new file instead of the stale one.
 *   2. Relay Background Sync wake-ups to an open page, so the "Azi" queue flushes when
 *      connectivity returns even if the phone was in a pocket.
 *
 * It deliberately does NOT cache HTML: these pages are per-user and the phone may be
 * shared. Navigations are network-only, with a small offline page if the network is gone.
 */
'use strict';

const CACHE = 'clasa1-shell-v1';

// sw.js is served from <base-path>/sw.js, so its own scope IS the base path.
const BP = new URL(self.registration.scope).pathname.replace(/\/$/, '');

const STATIC_EXT = /\.(css|js|svg|png|webp|ico|webmanifest)$/;

const OFFLINE_HTML =
  '<!doctype html><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>Fără conexiune</title>' +
  '<style>body{font:18px/1.45 -apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:2rem 1.2rem;' +
  'background:#fffaf0;color:#2b2118}h1{font-size:1.25rem}p{max-width:32rem}' +
  '@media (prefers-color-scheme:dark){body{background:#17130d;color:#f5ecdc}}</style>' +
  '<h1>Nu e conexiune</h1>' +
  '<p>Pagina nu poate fi încărcată acum. Notările făcute în „Azi" rămân pe telefon ' +
  'și se trimit singure când revine netul.</p>';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)));
      await self.clients.claim();
    })()
  );
});

/** cache-first, but keyed on the exact URL (so ?v=<new hash> is a miss and goes to network) */
async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && res.type === 'basic') cache.put(request, res.clone());
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(BP + '/') && url.pathname !== BP) return;

  if (STATIC_EXT.test(url.pathname)) {
    event.respondWith(cacheFirst(req));
    return;
  }

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(
        () =>
          new Response(OFFLINE_HTML, {
            status: 503,
            headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
          })
      )
    );
  }
  // everything else (POSTs, /api/, print views): straight to the network
});

/*
 * Background Sync: the browser fires this when connectivity returns. The queue lives in
 * the page's localStorage, which a service worker cannot read — so we wake every open
 * client and let azi.js flush. Registered again on every queued change, so a page that is
 * open but in the background still gets flushed. With no open tab there is nothing to
 * read: that case needs the queue in IndexedDB (not done yet).
 */
self.addEventListener('sync', (event) => {
  if (event.tag !== 'c1-coada') return;
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) client.postMessage({ type: 'c1-flush' });
    })()
  );
});
