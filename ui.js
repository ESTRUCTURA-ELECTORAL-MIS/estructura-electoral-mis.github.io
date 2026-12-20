// Utilidades de interfaz
export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
// Plantillas seguras: todo valor interpolado se escapa salvo que venga marcado con raw()
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(s);
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < vals.length) {
      const v = vals[i];
      if (v instanceof Raw) out += v.s;
      else if (Array.isArray(v)) out += v.map((x) => (x instanceof Raw ? x.s : esc(x))).join('');
      else out += esc(v);
    }
  });
  return new Raw(out);
}

export function render(el, contenido) { el.innerHTML = String(contenido); }

let toastT;
export function toast(msg, tipo = '') {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  // Encima de cualquier ventana abierta: se muestra en la capa superior (popover) si el navegador la tiene
  if (t.showPopover) {
    if (!t.hasAttribute('popover')) t.setAttribute('popover', 'manual');
    try { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } catch { /* navegador viejo */ }
  }
  t.textContent = msg;
  t.className = 'ver ' + tipo;
  clearTimeout(toastT);
  toastT = setTimeout(() => {
    t.className = '';
    toastT = setTimeout(() => { try { if (t.matches(':popover-open')) t.hidePopover(); } catch { /* sin popover */ } }, 300);
  }, tipo === 'mal' ? 5000 : 3000);
}

export const num = (n) => Number(n || 0).toLocaleString('es-MX');
export const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
export const sec4 = (s) => String(s ?? '').padStart(4, '0');
// Roles de captura (no hay representantes de partido: la estructura es del candidato independiente)
export const ROL_TXT = { firma: 'Firma', RC: 'RC', RG: 'RG', apoyo: 'Apoyo' };
// Por ahora no se dan RC ni RG: solo se capturan ciudadanos (firma / apoyo). Para volver a mostrarlos, cambie a true.
export const MOSTRAR_RC = false;
// Apartado de referentes de firmas: oculto por ahora (no se ocupa). Para volver a mostrarlo, cambie a true.
export const MOSTRAR_FIRMAS = false;
export const ROLES_VISIBLES = Object.keys(ROL_TXT).filter((k) => MOSTRAR_RC || !['RC', 'RG'].includes(k));
// Para mostrar registros viejos que hubieran quedado con otro rol
export const rolTxt = (r) => ROL_TXT[r] || String(r || '');
export const fecha = (s) => {
  if (!s) return '';
  const d = new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
  return d.toLocaleString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};
export const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

export function dialogo(contenido, { onOpen } = {}) {
  const d = document.createElement('dialog');
  d.innerHTML = `<div class="dlg-c">${contenido}</div>`;
  document.body.appendChild(d);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', (e) => { if (e.target.closest('[data-cerrar]')) d.close(); });
  d.showModal();
  if (onOpen) onOpen(d);
  return d;
}

export function barra(v, total) {
  const p = pct(v, total);
  return raw(`<div class="barra" role="img" aria-label="${p}%"><i style="width:${p}%"></i></div>`);
}
