/* Offline copy. Change VERSION whenever any published file changes. */
const VERSION = 'v2';
const PREFIX = 'duelchess-';
const CACHE = PREFIX + VERSION;
/* asked from the network first, so an update shows on the next open */
const FRESH = ['./', './index.html', './chess.js', './coach.js', './store.js', './cloud.js', './pieces.js', './wizard.js', './manifest.webmanifest'];
/* large or unchanging: the cached copy wins */
const KEPT = ['./stockfish.js', './three.min.js', './fonts/lilita-one-latin-400-normal.woff2', './fonts/nunito-latin-600-normal.woff2', './fonts/nunito-latin-800-normal.woff2',
  './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png', './icons/maskable-512.png'];
const url = path => new URL(path, self.location).href;
const freshSet = new Set(FRESH.map(url)), keptSet = new Set(KEPT.map(url));

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(FRESH.concat(KEPT).map(p => new Request(p, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  /* only our own caches: other apps share this origin */
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function networkFirst(key) {
  const cache = await caches.open(CACHE);
  const network = fetch(key, { cache: 'no-cache' }).then(res => {
    if (res.ok) cache.put(key, res.clone());
    return res;
  });
  const slow = new Promise(resolve => setTimeout(resolve, 3000));
  try {
    const first = await Promise.race([network, slow]);
    if (first && first.ok) return first;
  } catch (err) { /* offline */ }
  return (await cache.match(key)) || network;
}
async function cacheFirst(key) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(key);
  if (hit) return hit;
  const res = await fetch(key);
  if (res.ok) cache.put(key, res.clone());
  return res;
}
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const at = new URL(e.request.url);
  if (at.origin !== self.location.origin) return;       /* the game server is never cached */
  const key = at.origin + at.pathname;
  if (e.request.mode === 'navigate' && freshSet.has(key)) e.respondWith(networkFirst(url('./index.html')));
  else if (freshSet.has(key)) e.respondWith(networkFirst(key));
  else if (keptSet.has(key)) e.respondWith(cacheFirst(key));
});
