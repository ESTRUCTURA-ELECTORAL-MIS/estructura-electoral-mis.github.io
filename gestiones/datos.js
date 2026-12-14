// Conexión con el servidor, almacenamiento en el celular y envío automático de lo guardado sin internet.
const API = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) || /\.workers\.dev$/.test(location.hostname)
  ? new URL('/api/exec', location.origin).href : 'https://app.estructura-electoral-mis.workers.dev/api/exec';

// ---------- IndexedDB propia ----------
let dbp;
function abrir() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('gestiones', 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('kv'); d.createObjectStore('cola', { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function tx(store, modo, fn) {
  const d = await abrir();
  return new Promise((res, rej) => {
    const t = d.transaction(store, modo); let out;
    Promise.resolve(fn(t.objectStore(store))).then((v) => { out = v; });
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('Sin espacio en el celular'));
  });
}
export const kvGet = (k) => tx('kv', 'readonly', (s) => req(s.get(k)));
export const kvSet = (k, v) => tx('kv', 'readwrite', (s) => { s.put(v, k); });
export const cola = () => tx('cola', 'readonly', (s) => req(s.getAll()));
const colaPut = (x) => tx('cola', 'readwrite', (s) => { s.put(x); });
export const colaDel = (id) => tx('cola', 'readwrite', (s) => { s.delete(id); });
export async function borrarTodo() {
  await tx('kv', 'readwrite', (s) => { s.clear(); });
  await tx('cola', 'readwrite', (s) => { s.clear(); });
}

// Si ya entró en la app de Estructura en este celular, se aprovecha esa sesión (misma cuenta)
export async function sesionDeEstructura() {
  try {
    const d = await new Promise((res, rej) => {
      const r = indexedDB.open('electoral', 1);
      r.onupgradeneeded = () => { const x = r.result; x.createObjectStore('kv'); x.createObjectStore('pendientes', { keyPath: 'uuid' }); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    const t = d.transaction('kv', 'readonly').objectStore('kv');
    const [token, user] = await Promise.all([req(t.get('token')), req(t.get('user'))]);
    d.close();
    return token ? { token, user } : null;
  } catch { return null; }
}

// ---------- Llamadas ----------
let token = null;
export async function cargarToken() { token = (await kvGet('token')) || null; return token; }
export async function setToken(t) { token = t; await kvSet('token', t); }

export class ApiError extends Error { constructor(m, status, code) { super(m); this.status = status; this.code = code; } }

export async function llamar(accion, datos = {}, espera = 60000) {
  const ctrl = new AbortController();
  const lim = setTimeout(() => ctrl.abort(), espera);
  let res, data;
  try {
    res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ accion, token, datos }), signal: ctrl.signal });
    data = await res.json();
  } catch (e) {
    clearTimeout(lim);
    if (ctrl.signal.aborted) throw new ApiError('El servidor tardó demasiado. Intente de nuevo.', 504, 'LENTO');
    if (!res) throw new ApiError('Sin conexión a internet', 0, 'OFFLINE');
    throw new ApiError('El servidor no respondió bien. Intente de nuevo.', 502);
  }
  clearTimeout(lim);
  if (!data.ok) {
    const e = new ApiError(data.error || 'Error', data.status || 500, data.code);
    if (e.status === 401 && token && accion !== 'login') window.dispatchEvent(new CustomEvent('sesion-vencida'));
    throw e;
  }
  return data;
}

export const blobB64 = (blob) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(',')[1] || '');
  r.onerror = () => rej(r.error);
  r.readAsDataURL(blob);
});

// ---------- Cola de envío ----------
// Cada elemento: { id, orden, tipo: 'gestion'|'nota'|'archivo', gestion_uuid, datos, blob?, mini?, estado: 'pendiente'|'error', error }
let orden = Date.now();
export async function encolar(tipo, gestion_uuid, datos, extra = {}) {
  await colaPut({ id: datos.uuid, orden: orden++, tipo, gestion_uuid, datos, estado: 'pendiente', creado: Date.now(), ...extra });
  avisar();
}

const oyentes = new Set();
export const alCambiar = (fn) => { oyentes.add(fn); return () => oyentes.delete(fn); };
const avisar = () => oyentes.forEach((fn) => { try { fn(); } catch { /* */ } });

let corriendo = false;
export async function enviar() {
  if (corriendo || !navigator.onLine || !token) return 0;
  corriendo = true; let n = 0;
  try {
    const lista = (await cola()).filter((x) => x.estado === 'pendiente').sort((a, b) => a.orden - b.orden);
    const detenidas = new Set(); // gestiones cuya alta falló: sus fotos y avances esperan
    for (const x of lista) {
      if (detenidas.has(x.gestion_uuid)) continue;
      try {
        if (x.tipo === 'gestion') await llamar('gGuardar', x.datos);
        else if (x.tipo === 'nota') await llamar('gNota', { ...x.datos, gestion_uuid: x.gestion_uuid });
        else {
          const data = await blobB64(x.blob);
          const mini = x.mini ? await blobB64(x.mini) : '';
          await llamar('gArchivo', { ...x.datos, gestion_uuid: x.gestion_uuid, data, mini }, 180000);
        }
        await colaDel(x.id); n++;
      } catch (e) {
        if (e.code === 'OFFLINE' || e.status === 0 || e.status >= 500 || e.status === 401 || e.status === 429) break; // se reintenta después
        if (e.code === 'ESPERAR') { detenidas.add(x.gestion_uuid); continue; }
        x.estado = 'error'; x.error = e.message; await colaPut(x);
        if (x.tipo === 'gestion') detenidas.add(x.gestion_uuid);
      }
      avisar();
    }
  } finally { corriendo = false; avisar(); }
  return n;
}
export async function reintentar(id) {
  const x = (await cola()).find((c) => c.id === id);
  if (x) { x.estado = 'pendiente'; x.error = ''; await colaPut(x); }
  return enviar();
}

let iniciado = false;
export function iniciarEnvio() {
  if (iniciado) return enviar();
  iniciado = true;
  window.addEventListener('online', () => { avisar(); enviar(); });
  window.addEventListener('offline', avisar);
  setInterval(enviar, 40000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) enviar(); });
  return enviar();
}
