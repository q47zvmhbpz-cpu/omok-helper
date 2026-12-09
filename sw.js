// Offline cache. Bump VERSION whenever any cached file changes.
const VERSION = 'omok-v3';
const FILES = [
  './', 'index.html', 'style.css', 'app.js', 'engine.js', 'engine-worker.js', 'recognize.js',
  'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
  'engine/rapfi-single-simd128.js', 'engine/rapfi-single-simd128.wasm', 'engine/rapfi-single-simd128.data',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)),
  );
});
