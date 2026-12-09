// Gestiones del MIS — registro de gestiones con fecha, lugar, avances, fotos y documentos. Funciona sin internet.
import { html, raw, render, $, toast, num, dialogo, uuid } from '../ui.js';
import { COMPROMISO } from '../compromiso.js';
import { llamar, cargarToken, setToken, kvGet, kvSet, cola, colaDel, borrarTodo, encolar, enviar, reintentar, iniciarEnvio, alCambiar, sesionDeEstructura } from './datos.js';
import { prepararArchivo, tamTxt } from './fotos.js';

const app = document.getElementById('app');
const ctx = { user: null, municipios: [], filtro: { estado: '', q: '' } };

export const TIPOS = {
  salud: ['🏥', 'Salud'], educacion: ['🎓', 'Educación'], obra: ['🏗️', 'Obra pública'], servicios: ['💡', 'Servicios (agua, luz, drenaje)'],
  apoyo: ['🤝', 'Apoyo social'], tramite: ['📄', 'Trámite o documento'], seguridad: ['🛡️', 'Seguridad'], empleo: ['💼', 'Empleo'],
  vivienda: ['🏠', 'Vivienda'], campo: ['🌽', 'Campo'], deporte: ['⚽', 'Deporte y cultura'], otro: ['📌', 'Otro'],
};
const ESTADOS = { recibida: ['Recibida', ''], proceso: ['En proceso', 'ambar'], resuelta: ['Resuelta', 'ok'], noprocede: ['No procede', 'mal'] };
const tipoTxt = (t) => (TIPOS[t] || TIPOS.otro).join(' ');
const estadoEtq = (e) => { const x = ESTADOS[e] || ESTADOS.recibida; return html`<span class="etq ${x[1]}">${x[0]}</span>`; };
const hoy = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const fechaTxt = (f) => { if (!f) return ''; const d = new Date(f.length === 10 ? f + 'T12:00:00' : f); return isNaN(d) ? f : d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }); };
const JEFES = ['admin', 'estatal', 'distrito', 'federal', 'municipal'];

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {});
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

window.addEventListener('sesion-vencida', async () => {
  await setToken(null); ctx.user = null;
  toast('Su sesión venció. Entre de nuevo; lo guardado en el celular no se pierde.', 'mal');
  pantallaLogin();
});

// ---------- Barra superior y menú ----------
function barra(titulo, atras) {
  return html`<header class="top">
    ${atras ? html`<button id="atras" aria-label="Regresar">←</button>` : html`<img class="top-logo" src="../sombrero.png" alt="MIS">`}
    <div class="titulo"><b>${titulo || 'Gestiones del MIS'}</b><small>${ctx.user.nombre || ctx.user.username}</small></div>
    <span class="estado-red ${navigator.onLine ? '' : 'off'}" id="red">${navigator.onLine ? 'En línea' : 'Sin internet'}</span>
    <button id="menu" aria-label="Menú">☰</button>
  </header>`;
}
function conectarBarra(atras) {
  const m = $('#menu'); if (m) m.onclick = menu;
  const a = $('#atras'); if (a) a.onclick = atras || (() => { location.hash = '#/'; });
}
const actualizarRed = () => { const r = $('#red'); if (r) { r.textContent = navigator.onLine ? 'En línea' : 'Sin internet'; r.className = 'estado-red ' + (navigator.onLine ? '' : 'off'); } };
window.addEventListener('online', actualizarRed); window.addEventListener('offline', actualizarRed);

function menu() {
  const d = dialogo(String(html`<h2>Menú</h2>
    <p class="muted small">${ctx.user.username} · ${ctx.user.nombre || ''}</p>
    <button class="btn bloque" data-a="nueva">➕ Nueva gestión</button><p></p>
    <button class="btn bloque" data-a="resumen">📊 Resumen y Excel</button><p></p>
    <button class="btn bloque" data-a="enviar">🔄 Enviar lo guardado ahora</button><p></p>
    <a class="btn bloque" href="../">🗳️ Ir a la app de Estructura</a><p></p>
    <button class="btn bloque" data-a="ayuda">❓ ¿Cómo se usa?</button><p></p>
    <button class="btn bloque peligro" data-a="salir">Cerrar sesión</button><p></p>
    <button class="btn bloque" data-cerrar>Cerrar menú</button>`));
  d.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    d.close();
    if (a === 'nueva') location.hash = '#/nueva';
    if (a === 'resumen') location.hash = '#/resumen';
    if (a === 'enviar') { const n = await enviar(); toast(navigator.onLine ? `Enviados: ${n || 0}` : 'Sin internet: se enviará cuando haya señal'); }
    if (a === 'ayuda') ayuda();
    if (a === 'salir') cerrarSesion();
  });
}
function ayuda() {
  dialogo(String(html`<h2>¿Cómo registro una gestión?</h2>
    <ol style="padding-left:20px">
      <li>Toque <b>“Nueva gestión”</b>.</li>
      <li>Escriba <b>de qué se trata</b>, elija el <b>tipo</b> y la <b>fecha</b>.</li>
      <li>Anote el <b>lugar</b> y <b>quién la pidió</b> (si aplica).</li>
      <li>Agregue <b>fotos</b> (con la cámara o de la galería) y <b>documentos PDF</b> (oficios, acuses).</li>
      <li>Toque <b>Guardar</b>.</li>
    </ol>
    <p>Después, abra la gestión y use <b>“Agregar avance”</b> para anotar lo que va pasando (con fecha y fotos) hasta que quede <b>Resuelta</b>.</p>
    <div class="aviso info">Funciona <b>sin internet</b>: lo guardado se envía solo cuando haya señal. No cierre sesión si tiene cosas “por enviar”.</div>
    <button class="btn bloque primario" data-cerrar>Entendido</button>`));
}
async function cerrarSesion() {
  const p = await cola();
  if (p.length && !confirm(`Tiene ${p.length} cosa(s) sin enviar (gestiones, fotos o avances). Si cierra sesión SE PERDERÁN. ¿Cerrar de todos modos?`)) return;
  await borrarTodo(); await setToken(null); ctx.user = null;
  pantallaLogin();
}

// ---------- Entrada ----------
function pantallaLogin() {
  render(app, html`<main style="max-width:420px">
    <img class="login-logo" src="../logo-mis.png" alt="Movimiento Independiente del Sombrero">
    <h1 class="centro">Gestiones del MIS</h1>
    <p class="centro muted">Registro de gestiones · Movimiento Independiente del Sombrero<br><small>Entre con su mismo usuario de la app de Estructura</small></p>
    <form class="tarjeta" id="f">
      <label class="campo"><span>Usuario</span><input type="text" name="u" autocomplete="username" autocapitalize="none" required></label>
      <label class="campo"><span>Contraseña</span><input type="password" name="p" autocomplete="current-password" required></label>
      <button class="btn grande primario bloque">Entrar</button>
      <p class="ayuda mal" id="err"></p>
    </form>
    <p class="centro small muted">¿No tiene usuario? Pídalo al administrador.</p>
  </main>`);
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target; f.querySelector('button').disabled = true;
    try {
      const r = await llamar('login', { username: f.u.value.trim(), password: f.p.value });
      await setToken(r.token); ctx.user = r.user; await kvSet('user', r.user);
      siguiente();
    } catch (err) { $('#err').textContent = err.message; f.querySelector('button').disabled = false; }
  };
}
function pantallaCompromiso() {
  render(app, html`<main>
    <h1>Carta compromiso de confidencialidad</h1>
    <div class="compromiso-texto">${raw(COMPROMISO)}</div><p></p>
    <label class="permiso" id="l"><input type="checkbox" id="ok"><span><b>He leído y acepto</b> la carta compromiso.</span></label>
    <button class="btn grande primario bloque" id="b" disabled>Aceptar y continuar</button>
  </main>`);
  $('#ok').onchange = (e) => { $('#b').disabled = !e.target.checked; $('#l').classList.toggle('sel', e.target.checked); };
  $('#b').onclick = async () => {
    try { const r = await llamar('compromiso', { acepto: true }); ctx.user = r.user; await kvSet('user', r.user); siguiente(); } catch (e) { toast(e.message, 'mal'); }
  };
}
function pantallaPassword() {
  render(app, html`<main style="max-width:460px">
    <h1>Cree su contraseña</h1>
    <p class="muted">Por seguridad, cambie la contraseña que le dieron por una propia (mínimo ${ctx.user.rol === 'capturador' ? 8 : 10} caracteres). No la comparta.</p>
    <form class="tarjeta" id="f">
      <label class="campo"><span>Contraseña actual</span><input type="password" name="a" autocomplete="current-password" required></label>
      <label class="campo"><span>Nueva contraseña</span><input type="password" name="n" autocomplete="new-password" minlength="8" required></label>
      <label class="campo"><span>Repita la nueva contraseña</span><input type="password" name="n2" autocomplete="new-password" minlength="8" required></label>
      <button class="btn grande primario bloque">Guardar</button>
    </form></main>`);
  $('#f').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    if (f.n.value !== f.n2.value) return toast('Las contraseñas no coinciden', 'mal');
    try { const r = await llamar('password', { actual: f.a.value, nueva: f.n.value }); await setToken(r.token); ctx.user = r.user; await kvSet('user', r.user); siguiente(); }
    catch (err) { toast(err.message, 'mal'); }
  };
}

async function siguiente() {
  if (!ctx.user) return pantallaLogin();
  if (!ctx.user.acepto_compromiso) return pantallaCompromiso();
  if (ctx.user.debe_cambiar_pass) return pantallaPassword();
  if (!ctx.municipios.length) {
    try {
      const r = await llamar('gInicio');
      ctx.user = r.user; ctx.municipios = r.municipios || [];
      await kvSet('user', r.user); await kvSet('municipios', ctx.municipios);
    } catch (e) {
      if (e.code === 'COMPROMISO') { ctx.user.acepto_compromiso = false; return siguiente(); }
      if (e.code === 'PASSWORD') { ctx.user.debe_cambiar_pass = true; return siguiente(); }
      if (e.status === 401) return;
    }
  }
  iniciarEnvio();
  rutear();
  if (!(await kvGet('ayuda-vista'))) { ayuda(); kvSet('ayuda-vista', true); }
}

// ---------- Rutas ----------
let quitarOyente = null;
function rutear() {
  if (!ctx.user || !ctx.user.acepto_compromiso || ctx.user.debe_cambiar_pass) return;
  if (quitarOyente) { quitarOyente(); quitarOyente = null; }
  window.scrollTo(0, 0);
  const [ruta, arg] = location.hash.replace(/^#\/?/, '').split('/');
  if (ruta === 'nueva') return formulario();
  if (ruta === 'editar' && arg) return editar(arg);
  if (ruta === 'g' && arg) return detalle(decodeURIComponent(arg));
  if (ruta === 'resumen') return resumen();
  return inicio();
}
window.addEventListener('hashchange', rutear);

// ---------- Inicio: lista de gestiones ----------
async function inicio() {
  render(app, html`${barra()}
    <main>
      <div class="kpis tres">
        <div class="kpi"><div class="v" id="k-total">–</div><div class="l">Gestiones</div></div>
        <div class="kpi"><div class="v" id="k-proceso">–</div><div class="l">En proceso</div></div>
        <div class="kpi"><div class="v" id="k-resuelta">–</div><div class="l">Resueltas</div></div>
      </div>
      <a class="btn enorme primario bloque" href="#/nueva"><span class="ico">➕</span>Nueva gestión</a>
      <p></p>
      <div id="locales"></div>
      <div class="tarjeta">
        <form id="buscar" class="fila" style="margin-bottom:10px">
          <input type="search" class="crece" name="q" placeholder="Buscar: nombre, colonia, folio…" value="${ctx.filtro.q}" style="flex:1;min-width:0">
          <button class="btn" aria-label="Buscar">🔎</button>
        </form>
        <div class="pestanas" id="estados">
          ${[['', 'Todas'], ...Object.entries(ESTADOS).map(([k, v]) => [k, v[0]])].map(([k, t]) => html`<button type="button" data-e="${k}" class="${ctx.filtro.estado === k ? 'sel' : ''}">${t}</button>`)}
        </div>
        <ul class="g-lista" id="lista"><li class="muted">Cargando…</li></ul>
        <div class="centro"><button class="btn oculto" id="mas">Ver más</button></div>
      </div>
    </main>`);
  conectarBarra();
  $('#buscar').onsubmit = (e) => { e.preventDefault(); ctx.filtro.q = e.target.q.value.trim(); cargarLista(); };
  $('#estados').onclick = (e) => {
    const b = e.target.closest('[data-e]'); if (!b) return;
    ctx.filtro.estado = b.dataset.e;
    $('#estados').querySelectorAll('button').forEach((x) => x.classList.toggle('sel', x === b));
    cargarLista();
  };
  let antes = (await cola()).length;
  quitarOyente = alCambiar(async () => {
    pintarLocales();
    const n = (await cola()).length;
    if (n < antes) { cargarLista(); cargarNumeros(); } // algo se acaba de enviar: actualizar lista y números
    antes = n;
  });
  pintarLocales();
  cargarLista();
  cargarNumeros();
}

async function cargarNumeros() {
  const poner = (r) => { if (!$('#k-total')) return; const e = Object.fromEntries((r.por_estado || []).map((x) => [x.k, x.n]));
    $('#k-total').textContent = num(r.total); $('#k-proceso').textContent = num(e.proceso || 0); $('#k-resuelta').textContent = num(e.resuelta || 0); };
  try { const r = await llamar('gResumen', {}); poner(r); kvSet('numeros', r); }
  catch { const r = await kvGet('numeros'); if (r) poner(r); }
}

function itemLista(g) {
  return html`<li><a href="#/g/${g.id}">
    ${g.mini ? html`<img class="g-mini" src="data:image/jpeg;base64,${g.mini}" alt="">` : html`<span class="g-mini g-ico">${(TIPOS[g.tipo] || TIPOS.otro)[0]}</span>`}
    <span class="crece"><b>${g.titulo}</b><br>
      <span class="small muted">#${g.id} · ${fechaTxt(g.fecha)}${g.municipio ? ' · ' + g.municipio : ''}${g.localidad ? ', ' + g.localidad : ''}</span><br>
      ${estadoEtq(g.estado)} <span class="small muted">${(TIPOS[g.tipo] || TIPOS.otro)[1]}${g.archivos ? ` · 📎 ${g.archivos}` : ''}${g.mia ? '' : ' · ' + g.capturador}</span>
    </span></a></li>`;
}

let sigLista = 0;
async function cargarLista(mas = false) {
  const ul = $('#lista'); if (!ul) return;
  const q = { ...ctx.filtro, tras: mas ? sigLista : 0 };
  if (!mas) render(ul, html`<li class="muted">Cargando…</li>`);
  try {
    const r = await llamar('gLista', q);
    if (!$('#lista')) return;
    sigLista = r.sig;
    const items = r.lista.map(itemLista);
    if (mas) ul.insertAdjacentHTML('beforeend', String(html`${items}`));
    else render(ul, r.lista.length ? html`${items}` : html`<li class="muted">${ctx.filtro.q || ctx.filtro.estado ? 'No hay gestiones con esa búsqueda.' : 'Aún no hay gestiones registradas.'}</li>`);
    const b = $('#mas'); b.classList.toggle('oculto', !r.sig); b.onclick = () => cargarLista(true);
    if (!mas && !ctx.filtro.q && !ctx.filtro.estado) kvSet('lista', r.lista.slice(0, 25));
  } catch (e) {
    if (mas) return toast(e.message, 'mal');
    const guardada = !ctx.filtro.q && !ctx.filtro.estado ? await kvGet('lista') : null;
    render(ul, html`${e.code === 'OFFLINE' ? html`<li class="muted small">Sin internet. ${guardada ? 'Mostrando la última lista guardada.' : ''}</li>` : html`<li class="small" style="color:var(--rojo)">${e.message}</li>`}
      ${(guardada || []).map(itemLista)}`);
  }
}

// Lo que está guardado en el celular y falta enviar
async function pintarLocales() {
  const cont = $('#locales'); if (!cont) return;
  const c = await cola();
  if (!c.length) return render(cont, '');
  const gest = c.filter((x) => x.tipo === 'gestion').sort((a, b) => b.orden - a.orden);
  const otros = c.filter((x) => x.tipo !== 'gestion');
  const errores = c.filter((x) => x.estado === 'error');
  render(cont, html`<div class="tarjeta borde-ambar">
    <h2>📱 Guardado en este celular</h2>
    <p class="small muted">${navigator.onLine ? 'Enviando…' : 'Sin internet: se enviará solo cuando haya señal.'} ${gest.length ? `${gest.length} gestión(es)` : ''}${gest.length && otros.length ? ' y ' : ''}${otros.length ? `${otros.length} foto(s)/avance(s)` : ''} por enviar.</p>
    ${errores.length ? html`<div class="aviso mal">${errores.length} con problema. Revíselos abajo.</div>` : ''}
    <ul class="g-lista">${gest.map((x) => html`<li><a href="#/g/${x.id}"><span class="g-mini g-ico">${(TIPOS[x.datos.tipo] || TIPOS.otro)[0]}</span>
      <span class="crece"><b>${x.datos.titulo}</b><br><span class="small muted">${fechaTxt(x.datos.fecha)}${x.datos.municipio ? ' · ' + x.datos.municipio : ''}</span><br>
      ${x.estado === 'error' ? html`<span class="etq mal">Problema</span> <span class="small" style="color:var(--rojo)">${x.error}</span>` : html`<span class="etq ambar">Por enviar</span>`}
      <span class="small muted"> · 📎 ${c.filter((a) => a.tipo === 'archivo' && a.gestion_uuid === x.id).length}</span></span></a></li>`)}
    ${otros.filter((x) => x.estado === 'error').map((x) => html`<li><span class="g-mini g-ico">${x.tipo === 'nota' ? '📝' : '📎'}</span><span class="crece">
      <b>${x.tipo === 'nota' ? 'Avance' : x.datos.nombre}</b><br><span class="small" style="color:var(--rojo)">${x.error}</span></span>
      <span class="fila" style="gap:6px"><button class="btn chico" data-re="${x.id}">Reintentar</button><button class="btn chico peligro" data-del="${x.id}">Quitar</button></span></li>`)}
    </ul></div>`);
  cont.querySelectorAll('[data-re]').forEach((b) => (b.onclick = () => reintentar(b.dataset.re)));
  cont.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => { if (confirm('¿Quitar esto del celular? No se enviará.')) { await colaDel(b.dataset.del); pintarLocales(); } }));
}

// ---------- Formulario (nueva o editar) ----------
function campos(g = {}) {
  const tipo = g.tipo || '';
  return html`
    <label class="campo"><span>¿De qué se trata la gestión? *</span>
      <input type="text" name="titulo" maxlength="160" required placeholder="Ej. Reparación de lámparas en la calle Morelos" value="${g.titulo || ''}"></label>
    <div class="campo"><span class="etiqueta">Tipo de gestión</span>
      <div class="opciones g-tipos" id="tipos">${Object.entries(TIPOS).map(([k, [i, t]]) => html`<button type="button" class="opcion ${tipo === k ? 'sel' : ''}" data-t="${k}"><span class="g-emo">${i}</span>${t}</button>`)}</div>
      <input type="hidden" name="tipo" value="${tipo}"></div>
    <div class="grid2">
      <label class="campo"><span>Fecha de la gestión</span><input type="date" name="fecha" value="${g.fecha || hoy()}" max="${hoy()}" required></label>
      <label class="campo"><span>Estado</span><select name="estado">${Object.entries(ESTADOS).map(([k, [t]]) => html`<option value="${k}" ${(g.estado || 'recibida') === k ? 'selected' : ''}>${t}</option>`)}</select></label>
    </div>
    <h3>📍 Lugar</h3>
    <div class="grid2">
      <label class="campo"><span>Municipio</span><input type="text" name="municipio" list="lista-mun" autocomplete="off" value="${g.municipio || ctx.user.municipio || ''}" placeholder="Escriba y elija"></label>
      <label class="campo"><span>Sección electoral (si la sabe)</span><input type="number" name="seccion" inputmode="numeric" min="1" max="9999" value="${g.seccion || ''}"></label>
    </div>
    <datalist id="lista-mun">${ctx.municipios.map((m) => html`<option value="${m}">`)}</datalist>
    <label class="campo"><span>Localidad, colonia o calle</span><input type="text" name="localidad" maxlength="160" value="${g.localidad || ''}"></label>
    <div class="campo"><button type="button" class="btn bloque" id="gps">📌 ${g.lat != null ? 'Actualizar ubicación GPS' : 'Agregar ubicación GPS (opcional)'}</button>
      <p class="ayuda" id="gps-txt">${g.lat != null ? `Ubicación guardada: ${g.lat}, ${g.lng}` : ''}</p>
      <input type="hidden" name="lat" value="${g.lat ?? ''}"><input type="hidden" name="lng" value="${g.lng ?? ''}"></div>
    <h3>👤 ¿Quién la pidió?</h3>
    <div class="grid2">
      <label class="campo"><span>Nombre del solicitante</span><input type="text" name="solicitante" maxlength="160" value="${g.solicitante || ''}"></label>
      <label class="campo"><span>Teléfono</span><input type="tel" name="telefono" inputmode="tel" maxlength="15" value="${g.telefono || ''}"></label>
    </div>
    <h3>📝 Detalle</h3>
    <label class="campo"><span>Dependencia o instancia (ante quién se gestiona)</span><input type="text" name="dependencia" maxlength="200" placeholder="Ej. Ayuntamiento, CFE, Secretaría de Salud" value="${g.dependencia || ''}"></label>
    <label class="campo"><span>Descripción</span><textarea name="descripcion" rows="4" maxlength="5000" placeholder="Qué se pidió, qué se hizo, compromisos…">${g.descripcion || ''}</textarea></label>
    <label class="campo"><span>Personas beneficiadas (aprox.)</span><input type="number" name="beneficiados" inputmode="numeric" min="0" value="${g.beneficiados || ''}"></label>`;
}
function conectarCampos(form) {
  $('#tipos', form).onclick = (e) => {
    const b = e.target.closest('[data-t]'); if (!b) return;
    form.tipo.value = b.dataset.t;
    form.querySelectorAll('#tipos .opcion').forEach((x) => x.classList.toggle('sel', x === b));
  };
  $('#gps', form).onclick = () => {
    if (!navigator.geolocation) return toast('Este celular no permite ubicación', 'mal');
    $('#gps-txt').textContent = 'Buscando ubicación…';
    navigator.geolocation.getCurrentPosition((p) => {
      form.lat.value = p.coords.latitude.toFixed(6); form.lng.value = p.coords.longitude.toFixed(6);
      $('#gps-txt').textContent = `✅ Ubicación guardada (precisión ${Math.round(p.coords.accuracy)} m)`;
    }, (err) => { $('#gps-txt').textContent = err.code === 1 ? 'No dio permiso de ubicación. Puede activarlo en los ajustes del navegador.' : 'No se pudo obtener la ubicación. Intente al aire libre.'; },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
  };
}
const leerCampos = (f) => ({
  titulo: f.titulo.value.trim(), tipo: f.tipo.value || 'otro', fecha: f.fecha.value, estado: f.estado.value,
  municipio: f.municipio.value.trim().toUpperCase(), seccion: f.seccion.value, localidad: f.localidad.value.trim(), lat: f.lat.value, lng: f.lng.value,
  solicitante: f.solicitante.value.trim(), telefono: f.telefono.value.trim(), dependencia: f.dependencia.value.trim(),
  descripcion: f.descripcion.value.trim(), beneficiados: f.beneficiados.value,
});

// Selector de fotos y documentos (cámara, galería, PDF). Regresa una lista viva de archivos preparados.
function selectorArchivos(cont) {
  const lista = [];
  render(cont, html`<div class="g-botones">
      <label class="btn"><input type="file" accept="image/*" capture="environment" hidden data-in>📷 Tomar foto</label>
      <label class="btn"><input type="file" accept="image/*,application/pdf" multiple hidden data-in>🖼️ Galería o PDF</label>
    </div>
    <p class="ayuda" data-msg></p>
    <div class="g-fotos" data-fotos></div>`);
  const pintar = () => {
    render($('[data-fotos]', cont), html`${lista.map((a, i) => html`<div class="g-foto">
      ${a.mini ? html`<img src="${a.url}" alt="">` : html`<span class="g-pdf">📄<small>${a.nombre}</small></span>`}
      <button type="button" data-q="${i}" aria-label="Quitar">✕</button></div>`)}`);
    $('[data-fotos]', cont).querySelectorAll('[data-q]').forEach((b) => (b.onclick = () => { const [x] = lista.splice(Number(b.dataset.q), 1); if (x.url) URL.revokeObjectURL(x.url); pintar(); }));
  };
  cont.querySelectorAll('[data-in]').forEach((inp) => (inp.onchange = async () => {
    const files = [...inp.files]; inp.value = '';
    const msg = $('[data-msg]', cont);
    for (const [i, f] of files.entries()) {
      msg.textContent = `Preparando ${i + 1} de ${files.length}…`;
      try { const a = await prepararArchivo(f); if (a.mini) a.url = URL.createObjectURL(a.mini); lista.push(a); pintar(); }
      catch (e) { toast(e.message, 'mal'); }
    }
    msg.textContent = lista.length ? `${lista.length} archivo(s) · ${tamTxt(lista.reduce((s, a) => s + a.blob.size, 0))}` : '';
  }));
  return lista;
}

async function guardarArchivos(lista, gestion_uuid, nota_uuid = '') {
  for (const a of lista) {
    const id = uuid();
    await encolar('archivo', gestion_uuid, { uuid: id, nombre: a.nombre, tipo: a.tipo, nota_uuid }, { blob: a.blob, mini: a.mini });
  }
}

function formulario() {
  render(app, html`${barra('Nueva gestión', true)}
    <main>
      <form id="f" class="tarjeta" novalidate>
        ${campos()}
        <h3>📷 Fotos y documentos</h3>
        <p class="small muted">Fotos del lugar, de la entrega, oficios, acuses de recibo, etc.</p>
        <div id="archivos"></div>
        <p></p>
        <button class="btn grande primario bloque" id="guardar">💾 Guardar gestión</button>
      </form>
    </main>`);
  conectarBarra(() => { if (!formSucio || confirm('¿Salir sin guardar?')) location.hash = '#/'; });
  const f = $('#f');
  let formSucio = false;
  f.addEventListener('input', () => { formSucio = true; });
  conectarCampos(f);
  const archivos = selectorArchivos($('#archivos'));
  f.onsubmit = async (e) => {
    e.preventDefault();
    const d = leerCampos(f);
    if (!d.titulo) { toast('Escriba de qué se trata la gestión', 'mal'); f.titulo.focus(); return; }
    if (!f.tipo.value) { toast('Elija el tipo de gestión', 'mal'); $('#tipos').scrollIntoView({ block: 'center' }); return; }
    $('#guardar').disabled = true;
    try {
      const id = uuid();
      await encolar('gestion', id, { ...d, uuid: id });
      await guardarArchivos(archivos, id);
      toast(navigator.onLine ? 'Gestión guardada. Enviando…' : 'Guardada en el celular. Se enviará cuando haya internet.');
      location.hash = '#/';
      enviar();
    } catch (err) { toast('No se pudo guardar: ' + err.message, 'mal'); $('#guardar').disabled = false; }
  };
}

async function editar(id) {
  render(app, html`${barra('Editar gestión', true)}<main><p class="muted">Cargando…</p></main>`);
  conectarBarra(() => { location.hash = '#/g/' + id; });
  let r;
  try { r = await llamar('gDetalle', { id }); } catch (e) { return render($('main'), html`<div class="aviso mal">${e.message}</div>`); }
  const g = r.gestion;
  render($('main'), html`<form id="f" class="tarjeta" novalidate>${campos(g)}
    <button class="btn grande primario bloque" id="guardar">💾 Guardar cambios</button><p></p>
    <a class="btn bloque" href="#/g/${g.id}">Cancelar</a></form>`);
  const f = $('#f');
  conectarCampos(f);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const d = leerCampos(f);
    if (!d.titulo) return toast('Escriba de qué se trata la gestión', 'mal');
    $('#guardar').disabled = true;
    try { await llamar('gEditar', { ...d, id: g.id }); toast('Cambios guardados'); location.hash = '#/g/' + g.id; }
    catch (err) { toast(err.code === 'OFFLINE' ? 'Para editar necesita internet' : err.message, 'mal'); $('#guardar').disabled = false; }
  };
}

// ---------- Detalle ----------
async function detalle(id) {
  if (quitarOyente) { quitarOyente(); quitarOyente = null; }
  render(app, html`${barra('Gestión', true)}<main id="det"><p class="muted">Cargando…</p></main>`);
  conectarBarra();
  const c = await cola();
  const local = c.find((x) => x.id === id && x.tipo === 'gestion');
  if (local) return detalleLocal(local, c);
  let r;
  try { r = await llamar('gDetalle', /^\d+$/.test(id) ? { id } : { uuid: id }); }
  catch (e) {
    const guardado = await kvGet('det:' + id);
    if (!guardado) return render($('#det'), html`<div class="aviso mal">${e.message}</div><a class="btn bloque" href="#/">Regresar</a>`);
    r = guardado; toast('Sin internet: mostrando la copia guardada', 'mal');
  }
  if (r.gestion) kvSet('det:' + r.gestion.id, r).catch(() => {});
  pintarDetalle(r, c);
  quitarOyente = alCambiar(async () => {
    const ahora = await cola();
    if (ahora.length < c.length && !ahora.some((x) => x.gestion_uuid === r.gestion.uuid) && c.some((x) => x.gestion_uuid === r.gestion.uuid)) detalle(id);
  });
}

function pintarDetalle(r, c) {
  const g = r.gestion;
  const pend = c.filter((x) => x.gestion_uuid === g.uuid && x.tipo !== 'gestion');
  const archivosDe = (nota) => r.archivos.filter((a) => (a.nota_uuid || '') === nota);
  const galeria = (arr) => (arr.length ? html`<div class="g-fotos">${arr.map((a) => html`<button type="button" class="g-foto" data-ver="${a.id}">
      ${a.mini ? html`<img src="data:image/jpeg;base64,${a.mini}" alt="${a.nombre}">` : html`<span class="g-pdf">📄<small>${a.nombre}</small></span>`}</button>`)}</div>` : '');
  render($('#det'), html`
    <div class="tarjeta">
      <div class="fila"><span class="etq">#${g.id}</span>${estadoEtq(g.estado)}<span class="small muted crece" style="text-align:right">${tipoTxt(g.tipo)}</span></div>
      <h1 style="margin-top:10px">${g.titulo}</h1>
      <dl class="g-datos">
        <dt>📅 Fecha</dt><dd>${fechaTxt(g.fecha)}</dd>
        ${g.municipio || g.localidad ? html`<dt>📍 Lugar</dt><dd>${[g.localidad, g.municipio].filter(Boolean).join(', ')}${g.seccion ? ` · Secc. ${g.seccion}` : ''}
          ${g.lat != null ? html`<br><a href="https://maps.google.com/?q=${g.lat},${g.lng}" target="_blank" rel="noopener">Ver en el mapa</a>` : ''}</dd>` : ''}
        ${g.solicitante || g.telefono ? html`<dt>👤 Solicitante</dt><dd>${g.solicitante}${g.telefono ? html` · <a href="tel:${g.telefono}">${g.telefono}</a>` : ''}</dd>` : ''}
        ${g.dependencia ? html`<dt>🏛️ Dependencia</dt><dd>${g.dependencia}</dd>` : ''}
        ${g.beneficiados ? html`<dt>👥 Beneficiados</dt><dd>${num(g.beneficiados)}</dd>` : ''}
        <dt>✍️ Registró</dt><dd>${g.capturador} · ${fechaTxt(g.creado)}</dd>
      </dl>
      ${g.descripcion ? html`<p class="g-desc">${g.descripcion}</p>` : ''}
      ${galeria(archivosDe(''))}
      ${pend.some((x) => x.tipo === 'archivo' && !x.datos.nota_uuid) ? html`<p class="small muted">📱 ${pend.filter((x) => x.tipo === 'archivo' && !x.datos.nota_uuid).length} archivo(s) por enviar desde este celular.</p>` : ''}
      <div class="g-acciones">
        <button class="btn primario" id="avance">➕ Agregar avance</button>
        <button class="btn" id="fotos">📷 Agregar fotos</button>
        ${g.editable ? html`<a class="btn" href="#/editar/${g.id}">✏️ Editar</a>` : ''}
        <button class="btn" id="compartir">📤 Compartir</button>
        ${g.borrable ? html`<button class="btn peligro" id="borrar">🗑️ Borrar</button>` : ''}
      </div>
    </div>
    <div class="tarjeta">
      <h2>🕒 Seguimiento</h2>
      <ol class="g-linea">
        <li><b>${fechaTxt(g.fecha)}</b> · <span class="muted small">${g.capturador}</span><br>Se registró la gestión.</li>
        ${r.notas.map((n) => html`<li><b>${fechaTxt(n.fecha)}</b> · <span class="muted small">${n.usuario}</span>${n.estado ? html` → ${estadoEtq(n.estado)}` : ''}
          ${n.texto ? html`<br><span class="g-desc">${n.texto}</span>` : ''}${galeria(archivosDe(n.uuid))}</li>`)}
        ${pend.filter((x) => x.tipo === 'nota').map((x) => html`<li class="g-pend"><b>${fechaTxt(x.datos.fecha)}</b> · <span class="etq ambar">Por enviar</span><br>${x.datos.texto}</li>`)}
      </ol>
    </div>`);
  $('#det').querySelectorAll('[data-ver]').forEach((b) => (b.onclick = () => verArchivo(r.archivos.find((a) => String(a.id) === b.dataset.ver), g)));
  $('#avance').onclick = () => dialogoAvance(g);
  $('#fotos').onclick = () => dialogoFotos(g);
  $('#compartir').onclick = () => compartir(g, r.notas);
  const bb = $('#borrar');
  if (bb) bb.onclick = async () => {
    if (!confirm(`¿Borrar la gestión #${g.id} "${g.titulo}" con todas sus fotos y avances? No se puede deshacer.`)) return;
    try { await llamar('gBorrar', { id: g.id }); toast('Gestión borrada'); location.hash = '#/'; } catch (e) { toast(e.message, 'mal'); }
  };
}

function detalleLocal(x, c) {
  const d = x.datos;
  const arch = c.filter((a) => a.tipo === 'archivo' && a.gestion_uuid === x.id);
  const urls = [];
  render($('#det'), html`<div class="aviso ambar">📱 Esta gestión está guardada en el celular y ${navigator.onLine ? 'se está enviando.' : 'se enviará cuando haya internet.'}</div>
    ${x.estado === 'error' ? html`<div class="aviso mal"><b>No se pudo enviar:</b> ${x.error}</div>` : ''}
    <div class="tarjeta">
      <div class="fila">${estadoEtq(d.estado)}<span class="small muted crece" style="text-align:right">${tipoTxt(d.tipo)}</span></div>
      <h1 style="margin-top:10px">${d.titulo}</h1>
      <dl class="g-datos"><dt>📅 Fecha</dt><dd>${fechaTxt(d.fecha)}</dd>
        ${d.municipio || d.localidad ? html`<dt>📍 Lugar</dt><dd>${[d.localidad, d.municipio].filter(Boolean).join(', ')}</dd>` : ''}
        ${d.solicitante ? html`<dt>👤 Solicitante</dt><dd>${d.solicitante} ${d.telefono}</dd>` : ''}</dl>
      ${d.descripcion ? html`<p class="g-desc">${d.descripcion}</p>` : ''}
      <div class="g-fotos">${arch.map((a) => { const u = a.mini ? URL.createObjectURL(a.mini) : ''; if (u) urls.push(u);
        return html`<div class="g-foto">${u ? html`<img src="${u}" alt="">` : html`<span class="g-pdf">📄<small>${a.datos.nombre}</small></span>`}</div>`; })}</div>
      <div class="g-acciones">
        ${x.estado === 'error' ? html`<button class="btn primario" id="re">🔄 Reintentar</button>` : html`<button class="btn primario" id="re">🔄 Enviar ahora</button>`}
        <button class="btn peligro" id="quitar">🗑️ Borrar del celular</button>
      </div>
    </div>`);
  $('#re').onclick = async () => { await reintentar(x.id); detalle(x.id); };
  $('#quitar').onclick = async () => {
    if (!confirm('¿Borrar esta gestión del celular? No se enviará.')) return;
    for (const a of c.filter((y) => y.id === x.id || y.gestion_uuid === x.id)) await colaDel(a.id);
    location.hash = '#/';
  };
  quitarOyente = alCambiar(async () => { if (!(await cola()).some((y) => y.id === x.id)) { urls.forEach((u) => URL.revokeObjectURL(u)); location.hash = '#/'; toast('Gestión enviada ✅'); } });
}

async function verArchivo(a, g) {
  if (!a) return;
  const d = dialogo(String(html`<p class="muted centro">Abriendo ${a.nombre}…</p>`));
  try {
    const r = await llamar('gVerArchivo', { id: a.id }, 120000);
    const bytes = Uint8Array.from(atob(r.data), (ch) => ch.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: r.tipo }));
    d.addEventListener('close', () => setTimeout(() => URL.revokeObjectURL(url), 60000));
    const c = d.querySelector('.dlg-c');
    render(c, html`${r.tipo.startsWith('image/') ? html`<img class="g-grande" src="${url}" alt="${a.nombre}">` : html`<p class="centro" style="font-size:3rem;margin:0">📄</p><p class="centro"><b>${a.nombre}</b></p>`}
      <p class="small muted">${a.nombre} · ${tamTxt(a.tamano)} · subió ${a.usuario}</p>
      <div class="g-acciones">
        <a class="btn primario" href="${url}" download="${a.nombre}">⬇️ Descargar</a>
        ${r.tipo === 'application/pdf' ? html`<a class="btn" href="${url}" target="_blank" rel="noopener">👁️ Abrir</a>` : ''}
        ${a.borrable ? html`<button class="btn peligro" id="quitar-a">🗑️ Quitar</button>` : ''}
        <button class="btn" data-cerrar>Cerrar</button>
      </div>`);
    const q = c.querySelector('#quitar-a');
    if (q) q.onclick = async () => {
      if (!confirm('¿Quitar este archivo de la gestión?')) return;
      try { await llamar('gBorrarArchivo', { id: a.id }); d.close(); toast('Archivo quitado'); detalle(String(g.id)); } catch (e) { toast(e.message, 'mal'); }
    };
  } catch (e) {
    render(d.querySelector('.dlg-c'), html`<div class="aviso mal">${e.code === 'OFFLINE' ? 'Para ver la foto completa necesita internet.' : e.message}</div><button class="btn bloque" data-cerrar>Cerrar</button>`);
  }
}

function dialogoAvance(g) {
  const d = dialogo(String(html`<h2>Agregar avance</h2>
    <form id="fa">
      <label class="campo"><span>Fecha</span><input type="date" name="fecha" value="${hoy()}" max="${hoy()}" required></label>
      <label class="campo"><span>¿Qué pasó?</span><textarea name="texto" rows="4" maxlength="3000" placeholder="Ej. Se entregó el oficio en el Ayuntamiento; quedaron de venir el lunes."></textarea></label>
      <label class="campo"><span>Estado de la gestión</span><select name="estado">${Object.entries(ESTADOS).map(([k, [t]]) => html`<option value="${k}" ${g.estado === k ? 'selected' : ''}>${t}</option>`)}</select></label>
      <div id="fa-arch"></div><p></p>
      <button class="btn grande primario bloque">Guardar avance</button><p></p>
      <button type="button" class="btn bloque" data-cerrar>Cancelar</button>
    </form>`));
  const archivos = selectorArchivos(d.querySelector('#fa-arch'));
  d.querySelector('#fa').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const texto = f.texto.value.trim();
    if (!texto && f.estado.value === g.estado && !archivos.length) return toast('Escriba qué pasó, cambie el estado o agregue fotos', 'mal');
    const id = uuid();
    await encolar('nota', g.uuid, { uuid: id, fecha: f.fecha.value, texto, estado: f.estado.value, con_archivos: archivos.length > 0 });
    await guardarArchivos(archivos, g.uuid, id);
    d.close();
    toast(navigator.onLine ? 'Avance guardado. Enviando…' : 'Avance guardado en el celular. Se enviará con internet.');
    await enviar();
    detalle(String(g.id));
  };
}
function dialogoFotos(g) {
  const d = dialogo(String(html`<h2>Agregar fotos o documentos</h2><div id="fx"></div><p></p>
    <button class="btn grande primario bloque" id="ok">Guardar</button><p></p><button class="btn bloque" data-cerrar>Cancelar</button>`));
  const archivos = selectorArchivos(d.querySelector('#fx'));
  d.querySelector('#ok').onclick = async () => {
    if (!archivos.length) return toast('Elija al menos una foto o documento', 'mal');
    await guardarArchivos(archivos, g.uuid);
    d.close();
    toast(navigator.onLine ? 'Enviando archivos…' : 'Guardados en el celular. Se enviarán con internet.');
    await enviar();
    detalle(String(g.id));
  };
}

async function compartir(g, notas) {
  const txt = [`Gestión #${g.id}: ${g.titulo}`, `${tipoTxt(g.tipo)} · ${ESTADOS[g.estado]?.[0] || ''}`, `Fecha: ${fechaTxt(g.fecha)}`,
    g.municipio || g.localidad ? `Lugar: ${[g.localidad, g.municipio].filter(Boolean).join(', ')}` : '',
    g.dependencia ? `Dependencia: ${g.dependencia}` : '', g.descripcion || '',
    ...(notas || []).map((n) => `• ${fechaTxt(n.fecha)}: ${n.texto}${n.estado ? ' (' + (ESTADOS[n.estado]?.[0] || '') + ')' : ''}`),
    g.lat != null ? `Mapa: https://maps.google.com/?q=${g.lat},${g.lng}` : '', '— Movimiento Independiente del Sombrero'].filter(Boolean).join('\n');
  try {
    if (navigator.share) await navigator.share({ title: g.titulo, text: txt });
    else { await navigator.clipboard.writeText(txt); toast('Copiado: péguelo en WhatsApp'); }
  } catch { /* canceló */ }
}

// ---------- Resumen y Excel ----------
async function resumen() {
  render(app, html`${barra('Resumen', true)}
    <main>
      <form class="tarjeta" id="fr">
        <div class="grid2">
          <label class="campo"><span>Desde</span><input type="date" name="desde"></label>
          <label class="campo"><span>Hasta</span><input type="date" name="hasta"></label>
        </div>
        <div class="grid2">
          <label class="campo"><span>Tipo</span><select name="tipo"><option value="">Todos</option>${Object.entries(TIPOS).map(([k, [i, t]]) => html`<option value="${k}">${i} ${t}</option>`)}</select></label>
          <label class="campo"><span>Municipio</span><input type="text" name="municipio" list="lista-mun2" autocomplete="off" placeholder="Todos"></label>
        </div>
        <datalist id="lista-mun2">${ctx.municipios.map((m) => html`<option value="${m}">`)}</datalist>
        ${JEFES.includes(ctx.user.rol) ? html`<label class="permiso"><input type="checkbox" name="mias"><span>Solo las que yo registré</span></label>` : ''}
        <div class="g-acciones"><button class="btn primario">Ver resumen</button><button type="button" class="btn exito" id="excel">⬇️ Descargar Excel</button></div>
      </form>
      <div id="res"><p class="muted">Cargando…</p></div>
    </main>`);
  conectarBarra();
  const f = $('#fr');
  const filtro = () => ({ desde: f.desde.value, hasta: f.hasta.value, tipo: f.tipo.value, municipio: f.municipio.value.trim(), mias: f.mias?.checked ? 1 : '' });
  const cargar = async () => {
    render($('#res'), html`<p class="muted">Cargando…</p>`);
    try { pintarResumen(await llamar('gResumen', filtro())); }
    catch (e) { render($('#res'), html`<div class="aviso mal">${e.code === 'OFFLINE' ? 'Para ver el resumen necesita internet.' : e.message}</div>`); }
  };
  f.onsubmit = (e) => { e.preventDefault(); cargar(); };
  $('#excel').onclick = () => descargarExcel(filtro());
  cargar();
}
function pintarResumen(r) {
  const tabla = (titulo, filas, nombre) => {
    if (!filas.length) return '';
    const max = Math.max(...filas.map((x) => x.n), 1);
    return html`<div class="tarjeta"><h2>${titulo}</h2><ul class="g-barras">${filas.map((x) => html`<li><span class="crece">${nombre(x.k)}</span><b>${num(x.n)}</b>
      <div class="barra" style="grid-column:1/-1"><i style="width:${Math.round((x.n / max) * 100)}%"></i></div></li>`)}</ul></div>`;
  };
  const mesTxt = (k) => { const [a, m] = String(k || '').split('-'); return a && m ? new Date(Number(a), Number(m) - 1, 15).toLocaleDateString('es-MX', { month: 'long', year: 'numeric' }) : 'Sin fecha'; };
  render($('#res'), html`
    <div class="kpis">
      <div class="kpi"><div class="v">${num(r.total)}</div><div class="l">Gestiones</div></div>
      <div class="kpi"><div class="v">${num(r.este_mes)}</div><div class="l">Este mes</div></div>
      <div class="kpi"><div class="v">${num(r.beneficiados)}</div><div class="l">Personas beneficiadas</div></div>
      <div class="kpi"><div class="v">${num(r.archivos)}</div><div class="l">Fotos y documentos</div></div>
    </div>
    ${tabla('Por estado', r.por_estado, (k) => (ESTADOS[k] || [k])[0])}
    ${tabla('Por tipo', r.por_tipo, (k) => tipoTxt(k))}
    ${tabla('Por mes', r.por_mes, mesTxt)}
    ${tabla('Por municipio', r.por_municipio, (k) => k || 'Sin municipio')}
    ${tabla('Por persona que registró', r.por_persona || [], (k) => k)}`);
}

let excelP = null;
function cargarExcelJS() {
  if (!excelP) excelP = new Promise((res, rej) => {
    if (window.ExcelJS) return res(window.ExcelJS);
    const s = document.createElement('script');
    s.src = new URL('../exceljs.min.js', location.href).href;
    s.onload = () => res(window.ExcelJS); s.onerror = () => { excelP = null; rej(new Error('No se pudo cargar Excel. Revise su internet.')); };
    document.head.appendChild(s);
  });
  return excelP;
}
async function descargarExcel(filtro) {
  const b = $('#excel'); b.disabled = true; b.textContent = 'Preparando…';
  try {
    const filas = []; let tras = 0;
    do { const r = await llamar('gExportar', { ...filtro, tras }, 120000); filas.push(...r.filas); tras = r.sig; } while (tras);
    const ExcelJS = await cargarExcelJS();
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Gestiones', { views: [{ state: 'frozen', ySplit: 1 }] });
    const cols = [['Folio', 8], ['Fecha', 12], ['Gestión', 40], ['Tipo', 22], ['Estado', 12], ['Solicitante', 26], ['Teléfono', 13], ['Municipio', 20], ['Localidad / colonia', 26],
      ['Sección', 8], ['Distrito local', 8], ['Dependencia', 28], ['Descripción', 50], ['Beneficiados', 10], ['Seguimiento', 60], ['Fotos/documentos', 10], ['Mapa', 30], ['Registró', 16], ['Registrado el', 20]];
    ws.columns = cols.map(([header, width]) => ({ header, width }));
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1106F' } };
    for (const x of filas) {
      x[3] = (TIPOS[x[3]] || TIPOS.otro)[1]; x[4] = (ESTADOS[x[4]] || [x[4]])[0];
      const row = ws.addRow(x.map((v) => (typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v)));
      row.alignment = { vertical: 'top', wrapText: true };
    }
    const buf = await wb.xlsx.writeBuffer();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `gestiones-mis-${hoy()}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast(`Excel listo: ${filas.length} gestiones`);
  } catch (e) { toast(e.code === 'OFFLINE' ? 'Para descargar el Excel necesita internet' : e.message, 'mal'); }
  b.disabled = false; b.textContent = '⬇️ Descargar Excel';
}

// ---------- Arranque ----------
(async function arrancar() {
  await cargarToken();
  ctx.user = await kvGet('user');
  ctx.municipios = (await kvGet('municipios')) || [];
  if (!ctx.user || !(await kvGet('token'))) {
    // Aprovecha la sesión de la app de Estructura en este mismo celular
    const s = await sesionDeEstructura();
    if (s && s.user) { await setToken(s.token); ctx.user = s.user; await kvSet('user', s.user); } else return pantallaLogin();
  }
  if (navigator.onLine) {
    try { const r = await llamar('me'); ctx.user = r.user; await kvSet('user', r.user); }
    catch (e) { if (e.status === 401) return; }
  }
  siguiente();
})();
