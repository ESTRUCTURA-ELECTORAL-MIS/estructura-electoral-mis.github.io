// Envía al servidor los registros guardados en el celular cuando hay internet.
import { pendientes, pendientePut, pendienteDel, kvGet, kvSet } from './store.js';
import { api } from './api.js';

let corriendo = false;
const oyentes = new Set();
export const alCambiar = (fn) => { oyentes.add(fn); return () => oyentes.delete(fn); };
const avisar = () => oyentes.forEach((fn) => { try { fn(); } catch { /* */ } });

export async function sincronizar() {
  if (corriendo || !navigator.onLine) return;
  corriendo = true;
  let enviados = 0;
  try {
    const lista = (await pendientes()).filter((p) => p.estado === 'pendiente').sort((a, b) => a.creado - b.creado);
    for (const p of lista) {
      const fd = new FormData();
      fd.append('datos', JSON.stringify(p.datos));
      if (p.frente) fd.append('frente', p.frente, 'frente.jpg');
      if (p.reverso) fd.append('reverso', p.reverso, 'reverso.jpg');
      try {
        await api('/registros', { method: 'POST', form: fd });
        await pendienteDel(p.uuid);
        // Historial en el celular (así no hay que consultar la Hoja completa)
        const d = p.datos;
        const hist = (await kvGet('enviados')) || [];
        hist.unshift({ nombre: d.nombre, paterno: d.paterno, clave: d.clave, seccion: d.seccion, rol: d.rol, calidad: d.calidad,
          casilla: d.casilla_id ? String(d.casilla_id).split('-').pop() : '', fecha: new Date().toISOString() });
        await kvSet('enviados', hist.slice(0, 50));
        enviados++;
      } catch (e) {
        if (e.code === 'OFFLINE' || e.status === 0 || e.status >= 500 || e.status === 401 || e.status === 429) break; // reintentar después
        p.estado = e.code === 'DUPLICADA' ? 'duplicada' : 'error';
        p.error = e.message;
        await pendientePut(p);
      }
      avisar();
    }
  } finally {
    corriendo = false;
    avisar();
  }
  return enviados;
}

let iniciado = false;
export function iniciarSync() {
  if (iniciado) return sincronizar();
  iniciado = true;
  window.addEventListener('online', () => { avisar(); sincronizar(); });
  window.addEventListener('offline', avisar);
  setInterval(sincronizar, 45000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sincronizar(); });
  sincronizar();
}
