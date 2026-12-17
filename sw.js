// Service worker: permite abrir la app y capturar sin internet.
// Los datos nunca pasan por aquí: van directo a Google (otro dominio) y no se guardan en caché.
const VERSION = 'c24';
const SHELL = `shell-${VERSION}`;
const VENDOR = 'vendor-v2';
const ARCHIVOS = [
  './', 'index.html', 'app.css', 'manifest.webmanifest', 'icon-192.png', 'logo-mis.png', 'sombrero.png',
  'app.js', 'api.js', 'config.js', 'google.js', 'store.js', 'ui.js', 'sync.js', 'ocr.js', 'ine.js',
  'captura.js', 'camara.js', 'admin.js', 'compromiso.js', 'catalogo.js',
];
let redLentaHasta = 0;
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
  // Red primero, pero con límite de tiempo: con señal muy débil no se queda en blanco,
  // abre la copia guardada y la actualiza en segundo plano cuando la red responda.
  const esPagina = e.request.mode === 'navigate';
  if (esPagina && navigator.onLine === false) redLentaHasta = Date.now() + 60000;
  // La página se guarda con la dirección raíz ('./'): Cloudflare redirige index.html a '/', y una copia "redirigida"
  // no se puede usar para abrir la app sin internet (el navegador la rechaza)
  const claveCache = esPagina ? new URL('./', self.registration.scope).href : e.request;
  const limpia = (r) => (r && r.redirected ? new Response(r.body, { status: r.status, statusText: r.statusText, headers: r.headers }) : r);
  e.respondWith((async () => {
    const c = await caches.open(SHELL);
    const guardada = limpia(await c.match(claveCache, { ignoreSearch: true }));
    const red = fetch(e.request).then((r) => { if (r.ok && !esPagina) c.put(e.request, r.clone()); if (r.ok && esPagina) c.put(claveCache, r.clone()); return r; });
    if (!guardada) return red; // primera vez: hay que esperar a la red
    e.waitUntil(red.catch(() => {})); // que termine de actualizar la copia aunque ya se mostró la guardada
    if (Date.now() < redLentaHasta) return guardada; // ya sabemos que la red está lenta: no esperar
    const limite = new Promise((res) => setTimeout(() => res(null), esPagina ? 3500 : 4000));
    try {
      const r = await Promise.race([red, limite]);
      if (!r) redLentaHasta = Date.now() + 60000; // la red no respondió a tiempo: el resto, de la copia
      return r || guardada;
    } catch {
      return guardada;
    }
  })());
});
