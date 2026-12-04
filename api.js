// Conexión con Google Apps Script. Conserva la misma forma de uso que la versión con servidor propio:
// api('/registros?page=2') se traduce a la acción correspondiente en Google.
import { kvGet, kvSet } from './store.js';
import { API_URL } from './config.js';
import { traducir, armarExportacion, importarCatalogoExcel } from './google.js';

let token = null;
export async function cargarToken() { token = (await kvGet('token')) || null; return token; }
export async function setToken(t) { token = t; await kvSet('token', t); }
export const getToken = () => token;
export const configurado = () => /^https:\/\/script\.google\.com\//.test(API_URL) || /\/api\/exec$/.test(API_URL) || /^http:\/\/localhost/.test(API_URL);

export class ApiError extends Error {
  constructor(msg, status, code) { super(msg); this.status = status; this.code = code; }
}

// Llamada directa a una acción de Google
export async function llamar(accion, datos = {}) {
  if (!configurado()) throw new ApiError('La app no está configurada: falta la URL de Google en js/config.js', 0, 'CONFIG');
  let res;
  // Límite de espera: si Google no contesta, avisar en lugar de quedarse "Cargando…" para siempre
  const ctrl = new AbortController();
  const limite = setTimeout(() => ctrl.abort(), accion === 'guardar' || accion === 'catalogoImportar' ? 150000 : 90000);
  try {
    // text/plain evita la "verificación previa" (CORS) que Google no atiende
    res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ accion, token, datos }), redirect: 'follow', signal: ctrl.signal });
  } catch (e) {
    clearTimeout(limite);
    if (ctrl.signal.aborted) throw new ApiError('El servidor tardó demasiado en responder. Intente de nuevo en un momento.', 504, 'LENTO');
    throw new ApiError('Sin conexión a internet', 0, 'OFFLINE');
  }
  let data;
  try { data = await res.json(); } catch { clearTimeout(limite); throw new ApiError(ctrl.signal.aborted ? 'El servidor tardó demasiado en responder. Intente de nuevo en un momento.' : 'El servidor no respondió bien. Intente de nuevo.', 502); }
  clearTimeout(limite);
  if (!data.ok) {
    const e = new ApiError(data.error || 'Error', data.status || 500, data.code);
    if (e.status === 401 && token && accion !== 'login') window.dispatchEvent(new CustomEvent('sesion-vencida'));
    throw e;
  }
  return data;
}

export async function api(path, { method = 'GET', body, form } = {}) {
  const t = await traducir(method, path, body, form);
  if (t.local) return t.local(); // operaciones que se resuelven en el navegador (p. ej. leer Excel)
  const r = await llamar(t.accion, t.datos);
  return t.respuesta ? t.respuesta(r) : r;
}

// Exportar: se piden los datos por partes y se arma el archivo en el celular/computadora
export async function descargar(path, nombre) {
  const q = Object.fromEntries(new URLSearchParams(path.split('?')[1] || ''));
  const formato = q.formato === 'xlsx' ? 'xlsx' : 'csv';
  delete q.formato;
  const filas = [];
  let desde = 0, total = 1, tras = '';
  while (desde < total) {
    const r = await llamar('exportar', { ...q, desde, tras, total: tras ? total : '' });
    total = r.total || total; filas.push(...r.filas); desde += r.filas.length; tras = r.sig || '';
    if (!r.filas.length) break;
  }
  const { blob, archivo } = await armarExportacion(formato, filas);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = archivo || nombre;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export async function imagenAutenticada(path) {
  const m = path.match(/^\/registros\/([^/]+)\/foto\/(frente|reverso)$/);
  const r = await llamar('foto', { id: decodeURIComponent(m[1]), lado: m[2] });
  const bytes = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: r.tipo }));
}

export { importarCatalogoExcel };
