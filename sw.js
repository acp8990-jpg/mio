// Service worker: guarda la app para que funcione sin conexión.
const CACHE = 'teleclip-v17';
const ASSETS = [
  './',
  'index.html',
  'css/app.css',
  'css/editor.css',
  'css/safety.css',
  'subti/fonts/manrope-latin-600-normal.woff2',
  'subti/fonts/manrope-latin-800-normal.woff2',
  'subti/fonts/anton-latin-400-normal.woff2',
  'subti/fonts/archivo-black-latin-400-normal.woff2',
  'subti/fonts/bricolage-grotesque-latin-800-normal.woff2',
  'subti/fonts/caveat-latin-700-normal.woff2',
  'subti/fonts/dm-sans-latin-800-normal.woff2',
  'subti/fonts/space-grotesk-latin-700-normal.woff2',
  'subti/fonts/jetbrains-mono-latin-700-normal.woff2',
  'js/app.js',
  'js/storage.js',
  'js/safety.js',
  'js/safety-ui.js',
  'js/export.js',
  'js/audiomix.js',
  'js/camera.js',
  'js/grade.js',
  'js/voice.js',
  'js/segment.js',
  'js/segment-worker.js',
  'js/timeline.js',
  'js/render.js',
  'js/player.js',
  'js/proxies.js',
  'js/proxy-worker.js',
  'js/editor.js',
  'js/model.js',
  'js/tracks.js',
  'js/icons.js',
  'js/sfx.js',
  'vendor/mediabunny.min.mjs',
  'vendor/mediabunny-aac-encoder.min.mjs',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
];

// «reload»: se descarga todo de nuevo. Con la caché del navegador se mezclarían archivos nuevos y antiguos.
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('teleclip-v') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Respuesta inmediata desde la caché y actualización en segundo plano.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req, { cache: 'no-cache' })
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});
