// El sistema vive en Cloudflare: la app y su servidor (/api/exec) están en la misma dirección.
export const NUEVA_DIRECCION = 'https://app.estructura-electoral-mis.workers.dev';
// La dirección vieja (GitHub Pages) manda a la nueva
if (/github\.io$/.test(location.hostname)) location.replace(NUEVA_DIRECCION + '/');
export const API_URL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) || /\.workers\.dev$/.test(location.hostname)
  ? new URL('/api/exec', location.origin).href : NUEVA_DIRECCION + '/api/exec';
