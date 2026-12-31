// Maps of Making's service worker: the app shell, so the map still opens without a network.
// Nothing else: the API, SPARQL, the tiles and the other sections pass through untouched.
//
//   The shell (the page, its modules, styles, fonts and icons) is network-first: the server
//   says no-cache so a deployed fix reaches the next visit, and the cache only answers when
//   the network does not. Each copy fetched refreshes the cached one.
//   The pinned MapLibre files never change at their URL: cache-first.
//   The data files (spaces.index.json and spaces.detail.json, or spaces.geojson while the server has
//   only that) are network-first as well. When the network fails, the last copy is served with the
//   header X-MoM-Offline: 1 and the page says "Offline: data from <date>", because silently cached
//   data would make spaces look staler than they are.
//
// Bump CACHE when the precache list changes; activate drops the older caches.
// web/test/sw.test.js checks that every module in web/js is precached.
const CACHE = 'mom-shell-v5';
// The data files, each kept under its own path. The index is what the map needs; the detail file is
// read when a card opens; spaces.geojson is the whole list in one (the fallback).
const INDEX = '/data/spaces.index.json';
const DATA = '/data/spaces.geojson';
const DATA_FILES = [INDEX, '/data/spaces.detail.json', DATA];
const PAGE = '/'; // the page is cached under one key, whatever its query (?space=, ?embed=…)
const VENDOR = [
  'https://unpkg.com/maplibre-gl@5.24.2/dist/maplibre-gl.js',
  'https://unpkg.com/maplibre-gl@5.24.2/dist/maplibre-gl.css',
];
const SHELL = [
  PAGE,
  '/app.js',
  '/js/add-space.js',
  '/js/register-answer.js',
  '/js/capabilities.js',
  '/js/capability-vocab.js',
  '/js/corpus.js',
  '/js/data.js',
  '/js/detail.js',
  '/js/dom.js',
  '/js/drawers.js',
  '/js/embed.js',
  '/js/favourites.js',
  '/js/filter.js',
  '/js/find.js',
  '/js/freshness.js',
  '/js/fuzzy.js',
  '/js/globe.js',
  '/js/icons.js',
  '/js/labels.js',
  '/js/legend.js',
  '/js/near-me.js',
  '/js/map.js',
  '/js/places.js',
  '/js/provenance.js',
  '/js/state.js',
  '/js/tap.js',
  '/fonts/fonts.css',
  '/fonts/inter-tight-latin.woff2',
  '/fonts/jetbrains-mono-latin.woff2',
  '/fonts/caveat-latin.woff2',
  '/fonts/SpecialElite-Regular.woff2',
  '/favicon.svg',
];
// Same-origin paths kept as they are fetched (the other font subsets, the icons).
const isShellPath = (p) => p === '/app.js' || p.startsWith('/js/') || p.startsWith('/fonts/')
  || /^\/(favicon[\w.-]*|apple-touch-icon\.png)$/.test(p);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL.map((u) => new Request(u, { cache: 'no-cache' })));
    await cache.addAll(VENDOR.map((u) => new Request(u, { mode: 'cors' })));
    // The data the page has just loaded (the index, or spaces.geojson while the server has no index):
    // revalidated against the browser's HTTP cache, so this is a 304, not a second download. Not
    // required: a later visit saves it anyway. The detail file is saved when a card first asks for it.
    try { await cache.add(new Request(INDEX, { cache: 'no-cache' })); }
    catch (e) { try { await cache.add(new Request(DATA, { cache: 'no-cache' })); } catch (e2) {} }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

async function networkFirst(req, key) {
  try {
    const res = await fetch(req);
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {});
    }
    return res;
  } catch (err) {
    const hit = await caches.match(key);
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(req) {
  const hit = await caches.match(req.url);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(req.url, copy)).catch(() => {});
  }
  return res;
}

// The data: the network's answer when there is one (a server error falls back too); else the
// last copy, marked so the page can say how old it is.
async function data(req, key) {
  let res = null;
  try {
    res = await fetch(req);
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {});
      return res;
    }
    if (res.status < 500) return res;
  } catch (err) {
    res = null;
  }
  const hit = await caches.match(key);
  if (!hit) {
    if (res) return res;
    throw new TypeError('offline, and no saved copy of the data');
  }
  const headers = new Headers(hit.headers);
  headers.set('X-MoM-Offline', '1');
  return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (VENDOR.includes(req.url)) { event.respondWith(cacheFirst(req)); return; }
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (DATA_FILES.includes(url.pathname)) { event.respondWith(data(req, url.pathname)); return; }
  if (req.mode === 'navigate') {
    if (url.pathname === '/' || url.pathname === '/maps-of-making.html') event.respondWith(networkFirst(req, PAGE));
    return;
  }
  if (isShellPath(url.pathname)) event.respondWith(networkFirst(req, url.pathname));
});
