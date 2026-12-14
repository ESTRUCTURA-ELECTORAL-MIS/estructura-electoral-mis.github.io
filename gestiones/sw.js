// Service worker de Gestiones: permite abrir la app y registrar sin internet.
// Los datos no se guardan aquí (van al servidor o a la memoria del celular).
const VERSION = 'g4';
const SHELL = `gestiones-${VERSION}`;
const ARCHIVOS = [
  './', 'index.html', 'gestiones.css', 'fuente.woff2', 'app.js', 'datos.js', 'fotos.js', 'manifest.webmanifest',
  '../ui.js', '../compromiso.js', '../logo-mis.png', '../sombrero.png', '../icon-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('gestiones-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  const esPagina = e.request.mode === 'navigate';
  const clave = esPagina ? new URL('index.html', self.registration.scope).href : e.request;
  // Red primero con límite de tiempo; sin señal, la copia guardada
  e.respondWith((async () => {
    const c = await caches.open(SHELL);
    const guardada = await c.match(clave, { ignoreSearch: true });
    const red = fetch(e.request).then((r) => { if (r.ok && (esPagina || guardada)) c.put(clave, r.clone()); return r; });
    if (!guardada) return red;
    e.waitUntil(red.catch(() => {}));
    try { return (await Promise.race([red, new Promise((res) => setTimeout(() => res(null), 3500))])) || guardada; }
    catch { return guardada; }
  })());
});
