// Service worker: guarda la app para que funcione sin conexión.
const CACHE = 'teleclip-v20';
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
  'js/capture.js',
  'js/from-subti.js',
  'js/pro.js',
  'subti/js/captions.js',
  'subti/js/plan.js',
  'subti/js/db.js',
  'subti/js/transcribe.js',
  'subti/js/worker.js',
  'subti/js/record.js',
  'subti/js/liverec.js',
  'subti/fonts/dm-sans-latin-600-normal.woff2',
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
  'js/words.js',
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
      .then(() => self.clients.claim())
      .then(refreshOldPages),
  );
});

// Las páginas de antes de la v19 no saben actualizarse: se quedarían con el nombre y el aspecto antiguos hasta
// abrirlas otra vez. Se pregunta a cada una; la que no contesta es antigua y se recarga desde aquí.
const updated = new Set();
self.addEventListener('message', (e) => {
  if (e.data === 'me-actualizo-sola') updated.add(e.source.id);
});
async function refreshOldPages() {
  const pages = await self.clients.matchAll({ type: 'window' });
  for (const p of pages) p.postMessage('version-nueva');
  await new Promise((r) => setTimeout(r, 1500));
  // Sin esperar a que acabe: la recarga necesita que esta versión ya esté activa.
  for (const p of pages) if (!updated.has(p.id)) p.navigate(p.url).catch(() => {});
}

// Respuesta inmediata desde la caché y actualización en segundo plano.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // «Compartir → Takevo» desde la galería del móvil
  if (req.method === 'POST' && url.searchParams.has('share')) {
    e.respondWith((async () => {
      const file = (await req.formData()).get('video');
      if (file) {
        const c = await caches.open('takevo-share');
        await c.put('shared-video', new Response(file, { headers: { 'Content-Type': file.type, 'X-Name': encodeURIComponent(file.name) } }));
      }
      return Response.redirect('./?shared=1', 303);
    })());
    return;
  }
  // IA de voz: versión fija, se guarda la primera vez para poder usarla sin conexión.
  if (req.method === 'GET' && url.hostname === 'cdn.jsdelivr.net') {
    e.respondWith(caches.open('subti-cdn').then(async (cache) => {
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    }));
    return;
  }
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
