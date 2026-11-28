// Almacenamiento en el celular (IndexedDB): sesión, catálogo de casillas y registros por enviar.
const DB = 'electoral';
let dbp;
function abrir() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('kv');
      d.createObjectStore('pendientes', { keyPath: 'uuid' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(store, modo, fn) {
  const d = await abrir();
  return new Promise((res, rej) => {
    const t = d.transaction(store, modo);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then((v) => { out = v; });
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('Sin espacio en el celular'));
  });
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const kvGet = (k) => tx('kv', 'readonly', (s) => req(s.get(k)));
export const kvSet = (k, v) => tx('kv', 'readwrite', (s) => { s.put(v, k); });
export const kvDel = (k) => tx('kv', 'readwrite', (s) => { s.delete(k); });

export const pendientes = () => tx('pendientes', 'readonly', (s) => req(s.getAll()));
export const pendienteGet = (uuid) => tx('pendientes', 'readonly', (s) => req(s.get(uuid)));
export const pendientePut = (p) => tx('pendientes', 'readwrite', (s) => { s.put(p); });
export const pendienteDel = (uuid) => tx('pendientes', 'readwrite', (s) => { s.delete(uuid); });

export async function borrarTodo() {
  await tx('kv', 'readwrite', (s) => { s.clear(); });
  await tx('pendientes', 'readwrite', (s) => { s.clear(); });
}
