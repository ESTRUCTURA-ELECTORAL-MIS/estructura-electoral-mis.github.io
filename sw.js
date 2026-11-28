// Service worker: permite abrir la app y capturar sin internet.
// Los datos nunca pasan por aquí: van directo a Google (otro dominio) y no se guardan en caché.
const VERSION = 'g1';
const SHELL = `shell-${VERSION}`;
const VENDOR = 'vendor-v1';
const ARCHIVOS = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png',
  'js/app.js', 'js/api.js', 'js/config.js', 'js/google.js', 'js/store.js', 'js/ui.js', 'js/sync.js', 'js/ocr.js', 'js/ine.js',
  'js/captura.js', 'js/admin.js', 'js/compromiso.js', 'js/catalogo.js',
];
const LECTOR = [
  'vendor/tesseract/tesseract.min.js', 'vendor/tesseract/worker.min.js',
  'vendor/tesseract/tesseract-core-simd-lstm.wasm.js', 'vendor/tesseract/tesseract-core-lstm.wasm.js',
  'vendor/tesseract/spa.traineddata.gz',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await c.addAll(ARCHIVOS);
    // El lector de INE (~10 MB) se descarga en segundo plano; si falla, se reintenta al usarlo.
    caches.open(VENDOR).then((v) => Promise.all(LECTOR.map((u) => { const abs = new URL(u, self.registration.scope).href; return v.match(abs).then((m) => m || v.add(abs).catch(() => {})); })));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== SHELL && k !== VENDOR) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;

  if (url.pathname.includes('/vendor/')) {
    const clave = url.origin + url.pathname;
    e.respondWith(caches.open(VENDOR).then(async (c) => {
      const m = await c.match(clave);
      if (m) return m;
      const r = await fetch(e.request);
      if (r.ok) c.put(clave, r.clone());
      return r;
    }));
    return;
  }
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match(new URL('index.html', self.registration.scope).href)));
    return;
  }
  // Primero la red (para recibir actualizaciones), si no hay señal, la copia guardada
  e.respondWith((async () => {
    const c = await caches.open(SHELL);
    try {
      const r = await fetch(e.request);
      if (r.ok) c.put(e.request, r.clone());
      return r;
    } catch {
      const m = await c.match(e.request, { ignoreSearch: true });
      if (m) return m;
      throw new Error('sin conexión');
    }
  })());
});
