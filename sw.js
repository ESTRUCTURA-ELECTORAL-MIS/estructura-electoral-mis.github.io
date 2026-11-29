// Service worker: permite abrir la app y capturar sin internet.
// Los datos nunca pasan por aquí: van directo a Google (otro dominio) y no se guardan en caché.
const VERSION = 'g4';
const SHELL = `shell-${VERSION}`;
const VENDOR = 'vendor-v2';
const ARCHIVOS = [
  './', 'index.html', 'app.css', 'manifest.webmanifest', 'icon-192.png', 'logo-mis.png', 'sombrero.png',
  'app.js', 'api.js', 'config.js', 'google.js', 'store.js', 'ui.js', 'sync.js', 'ocr.js', 'ine.js',
  'captura.js', 'admin.js', 'compromiso.js', 'catalogo.js',
];
const LECTOR = [
  'tesseract.min.js', 'worker.min.js',
  'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-lstm.wasm.js',
  'spa.traineddata.gz',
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

  if (/(tesseract|worker)\.min\.js$|\.wasm\.js$|traineddata\.gz$|exceljs\.min\.js$/.test(url.pathname)) {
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
