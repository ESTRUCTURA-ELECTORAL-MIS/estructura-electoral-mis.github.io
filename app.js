import { html, raw, render, $, toast, num, sec4, rolTxt, fecha, dialogo, MOSTRAR_RC, MOSTRAR_FIRMAS } from './ui.js';
import { api, cargarToken, setToken, getToken, configurado } from './api.js';
import { kvGet, kvSet, pendientes, pendienteDel, borrarTodo } from './store.js';
import { iniciarSync, sincronizar, alCambiar } from './sync.js';
import { iniciarCaptura } from './captura.js';
import { precargarLector } from './ocr.js';
import { COMPROMISO } from './compromiso.js';

const app = document.getElementById('app');
// Distintivo sin logotipos: urna con palomita en los colores de siempre
const MARCA = '<svg viewBox="0 0 64 64" width="100%" height="100%"><rect width="64" height="64" rx="14" fill="#d1106f"/><rect x="15" y="25" width="34" height="25" rx="3" fill="#fff"/><rect x="22" y="12" width="20" height="18" rx="2" fill="#fde3f0" transform="rotate(-8 32 21)"/><rect x="20" y="27" width="24" height="3" rx="1.5" fill="#d1106f"/><path d="M25 39l5 5 9-10" fill="none" stroke="#d1106f" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ctx = { user: null, casillas: [] };

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

window.addEventListener('sesion-vencida', async () => {
  const p = await pendientes();
  if (p.length) { toast('Su sesión venció. Entre de nuevo para enviar sus registros guardados.', 'mal'); }
  await setToken(null);
  ctx.user = null;
  pantallaLogin();
});

function zonaTxt(u) {
  if (u.rol === 'admin') return 'Administrador · Todo el estado';
  if (u.rol === 'estatal') return 'Coordinador estatal · Todo Michoacán';
  if (u.rol === 'municipal') return `Responsable · Municipio ${u.municipio}`;
  if (u.rol === 'capturador' && (u.distrito == null || u.distrito === '')) return u.distrito_federal ? `Diputación federal · Distrito federal ${u.distrito_federal}`
    : u.municipio ? `Presidencia municipal · ${u.municipio}` : 'Todo el estado de Michoacán';
  if (u.rol === 'distrito') return `Responsable · Distrito local ${u.distrito}`;
  if (u.rol === 'federal') return `Responsable · Distrito federal ${u.distrito_federal}`;
  if (u.rol === 'asp_federal') return `Aspiración diputación federal · DF ${u.distrito_federal}`;
  if (u.rol === 'asp_local') return `Aspiración diputación local · Distrito ${u.distrito}`;
  if (u.rol === 'asp_municipal') return `Aspiración ayuntamiento · ${u.municipio}`;
  const secs = u.secciones ? ` · Secc. ${u.secciones.split(',').slice(0, 4).join(', ')}${u.secciones.split(',').length > 4 ? '…' : ''}` : '';
  return `Distrito ${u.distrito}${u.municipio ? ' · ' + u.municipio : ''}${secs}`;
}

function barraSuperior(extra = '') {
  return html`<header class="top">
    <span class="top-marca" aria-hidden="true">${raw(MARCA)}</span>
    <div class="titulo"><b>${ctx.user.nombre || ctx.user.username}</b><small>${zonaTxt(ctx.user)}</small></div>
    <span class="estado-red ${navigator.onLine ? '' : 'off'}" id="red">${navigator.onLine ? 'En línea' : 'Sin internet'}</span>
    ${raw(extra)}
    <button id="menu" aria-label="Menú">☰</button>
  </header>`;
}
function conectarBarra() {
  const actualizar = () => { const r = $('#red'); if (r) { r.textContent = navigator.onLine ? 'En línea' : 'Sin internet'; r.className = 'estado-red ' + (navigator.onLine ? '' : 'off'); } };
  window.addEventListener('online', actualizar); window.addEventListener('offline', actualizar);
  const m = $('#menu');
  if (m) m.onclick = menu;
}

function menu() {
  const d = dialogo(String(html`
    <h2>Menú</h2>
    <p class="muted small">${ctx.user.username} · ${zonaTxt(ctx.user)}</p>
    <button class="btn bloque" data-a="sync">🔄 Enviar registros pendientes ahora</button><p></p>
    <button class="btn bloque" data-a="pass">🔑 Cambiar contraseña</button><p></p>
    <button class="btn bloque" data-a="ayuda">❓ ¿Cómo se usa?</button><p></p>
    <button class="btn bloque peligro" data-a="salir">Cerrar sesión</button><p></p>
    <button class="btn bloque" data-a="cerrar">Cerrar menú</button>`));
  d.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    d.close();
    if (a === 'sync') { const n = await sincronizar(); toast(navigator.onLine ? `Enviados: ${n || 0}` : 'Sin internet'); }
    if (a === 'pass') pantallaPassword(false);
    if (a === 'ayuda') ayuda();
    if (a === 'salir') cerrarSesion();
  });
}

function ayuda() {
  dialogo(String(html`<h2>¿Cómo registro a una persona?</h2>
    <ol style="padding-left:20px">
      <li><b>Toque “Nuevo registro”.</b></li>
      <li><b>Tome foto del frente</b> de la INE y luego <b>del reverso</b>.</li>
      <li>El sistema llena los datos solo. <b>Revíselos</b> contra la credencial; lo más importante es la <b>clave de elector</b> y la <b>sección</b>.</li>
      <li>Elija cómo ayudará (${MOSTRAR_RC ? 'Firma, RC, RG o Apoyo' : 'Firma o Apoyo'}), anote el teléfono, <b>marque el permiso</b> y toque <b>Guardar</b>.</li>
    </ol>
    <div class="aviso info">Funciona <b>sin internet</b>. Lo que guarde se envía solo cuando haya señal. No cierre sesión si tiene registros “por enviar”.</div>
    <button class="btn bloque primario" data-cerrar>Entendido</button>`));
}

async function cerrarSesion() {
  const p = await pendientes();
  if (p.length && !confirm(`Tiene ${p.length} registro(s) sin enviar. Si cierra sesión SE PERDERÁN. ¿Cerrar de todos modos?`)) return;
  await borrarTodo();
  await setToken(null);
  ctx.user = null; ctx.casillas = [];
  pantallaLogin();
}

// ---------- Inicio de sesión ----------
function pantallaLogin() {
  document.body.classList.remove('con-nav');
  if (!configurado()) {
    return render(app, html`<main style="max-width:460px"><div class="aviso mal" style="margin-top:20vh"><b>Falta configurar la app.</b><br>
      Abra el archivo <b>js/config.js</b> y pegue la URL de su Aplicación web de Google (la que termina en <b>/exec</b>).</div></main>`);
  }
  render(app, html`<main style="max-width:420px">
    <div class="login-marca" aria-hidden="true">${raw(MARCA)}</div>
    <h1 class="centro">Estructura Electoral del MIS</h1>
    <p class="centro muted">Michoacán<br><small>Acceso solo para personal autorizado</small></p>
    <form class="tarjeta" id="f">
      <label class="campo"><span>Usuario</span><input type="text" name="u" autocomplete="username" autocapitalize="none" required></label>
      <label class="campo"><span>Contraseña</span><input type="password" name="p" autocomplete="current-password" required></label>
      <button class="btn grande primario bloque">Entrar</button>
      <p class="ayuda mal" id="err"></p>
    </form>
    <p class="centro small muted">¿Olvidó su contraseña? Pídala a su responsable de distrito.</p>
  </main>`);
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    f.querySelector('button').disabled = true;
    try {
      const r = await api('/login', { method: 'POST', body: { username: f.u.value.trim(), password: f.p.value } });
      await setToken(r.token);
      ctx.user = r.user;
      await kvSet('user', r.user);
      siguiente();
    } catch (err) {
      $('#err').textContent = err.message;
      f.querySelector('button').disabled = false;
    }
  };
}

function pantallaCompromiso() {
  render(app, html`<main>
    <h1>Carta compromiso de confidencialidad</h1>
    <p class="muted">Léala con atención antes de empezar.</p>
    <div class="compromiso-texto">${raw(COMPROMISO)}</div>
    <p></p>
    <label class="permiso" id="l"><input type="checkbox" id="ok"><span><b>He leído y acepto</b> la carta compromiso. Usaré los datos solo para lo autorizado.</span></label>
    <button class="btn grande primario bloque" id="b" disabled>Aceptar y continuar</button>
    <p class="centro"><button class="btn chico" id="salir">Salir</button></p>
  </main>`);
  $('#ok').onchange = (e) => { $('#b').disabled = !e.target.checked; $('#l').classList.toggle('sel', e.target.checked); };
  $('#salir').onclick = cerrarSesion;
  $('#b').onclick = async () => {
    try {
      const r = await api('/compromiso', { method: 'POST', body: { acepto: true } });
      ctx.user = r.user; await kvSet('user', r.user); siguiente();
    } catch (e) { toast(e.message, 'mal'); }
  };
}

function pantallaPassword(obligatorio) {
  render(app, html`<main style="max-width:460px">
    <h1>${obligatorio ? 'Cree su contraseña' : 'Cambiar contraseña'}</h1>
    ${obligatorio ? html`<p class="muted">Por seguridad, cambie la contraseña que le dieron por una propia: mínimo ${ctx.user.rol === 'capturador' ? 8 : 10} caracteres, que no sea su usuario ni algo fácil como 12345678. No la comparta.</p>` : ''}
    <form class="tarjeta" id="f">
      <label class="campo"><span>Contraseña actual</span><input type="password" name="a" autocomplete="current-password" required></label>
      <label class="campo"><span>Nueva contraseña</span><input type="password" name="n" autocomplete="new-password" minlength="8" required></label>
      <label class="campo"><span>Repita la nueva contraseña</span><input type="password" name="n2" autocomplete="new-password" minlength="8" required></label>
      <button class="btn grande primario bloque">Guardar</button>
      ${obligatorio ? '' : html`<p></p><button type="button" class="btn bloque" id="cancelar">Cancelar</button>`}
    </form></main>`);
  const c = $('#cancelar'); if (c) c.onclick = siguiente;
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.n.value !== f.n2.value) return toast('Las contraseñas no coinciden', 'mal');
    try {
      const r = await api('/password', { method: 'POST', body: { actual: f.a.value, nueva: f.n.value } });
      await setToken(r.token); ctx.user = r.user; await kvSet('user', r.user);
      toast('Contraseña guardada'); siguiente();
    } catch (err) { toast(err.message, 'mal'); }
  };
}

// Descarga casillas de la zona del usuario (para trabajar sin internet)
async function bootstrap() {
  try {
    // Si el celular ya tiene las casillas al día, el servidor no las vuelve a mandar
    const guardadas = (await kvGet('casillas')) || [];
    const ver = guardadas.length ? (await kvGet('casillas_ver')) || '' : '';
    const r = await api('/bootstrap' + (ver ? '?ver=' + encodeURIComponent(ver) : ''));
    ctx.user = r.user; await kvSet('user', r.user);
    if (r.sin_cambios) ctx.casillas = guardadas;
    else { ctx.casillas = r.casillas; await kvSet('casillas', r.casillas); await kvSet('casillas_ver', r.ver || ''); }
    return true;
  } catch (e) {
    if (e.code === 'COMPROMISO' || e.code === 'PASSWORD') { ctx.user.acepto_compromiso = e.code !== 'COMPROMISO'; ctx.user.debe_cambiar_pass = e.code === 'PASSWORD'; return true; }
    if (e.status === 401) return false;
    ctx.casillas = (await kvGet('casillas')) || [];
    return true;
  }
}

async function siguiente() {
  if (!ctx.user) return pantallaLogin();
  if (!ctx.user.acepto_compromiso) return pantallaCompromiso();
  if (ctx.user.debe_cambiar_pass) return pantallaPassword(true);
  if (!ctx.casillas.length) await bootstrap();
  if (!ctx.user.acepto_compromiso || ctx.user.debe_cambiar_pass) return siguiente();
  iniciarSync();
  precargarLector();
  if (ctx.user.rol === 'capturador') { location.hash = ''; inicioCapturador(); }
  else rutear();
}

// ---------- Capturador ----------
let quitarOyente = null;
async function inicioCapturador() {
  document.body.classList.remove('con-nav');
  if (quitarOyente) quitarOyente();
  render(app, html`${barraSuperior()}
    <main>
      ${ctx.casillas.length ? '' : html`<div class="aviso mal">No tiene secciones asignadas o no se ha descargado su zona. Conéctese a internet o avise a su responsable.</div>`}
      <div class="kpis tres" id="numeros">
        <div class="kpi"><div class="v" id="n-hoy">–</div><div class="l">Registros hoy</div></div>
        <div class="kpi"><div class="v" id="n-total">–</div><div class="l">Total enviados</div></div>
        <div class="kpi"><div class="v" id="n-pend">–</div><div class="l">Por enviar</div></div>
      </div>
      <button class="btn enorme primario bloque" id="nuevo" ${ctx.casillas.length ? '' : 'disabled'}><span class="ico">➕</span>Nuevo registro</button>
      <p></p>
      <div id="pendientes"></div>
      <div class="tarjeta">
        <div class="fila"><h2 class="crece" style="margin:0">Mis últimos registros</h2><button class="btn chico" id="recargar">Actualizar</button></div>
        <ul class="lista-reg" id="mios"><li class="muted">Cargando…</li></ul>
      </div>
      <p class="centro"><button class="btn chico" id="ayuda">❓ ¿Cómo se usa?</button></p>
    </main>`);
  conectarBarra();
  $('#nuevo').onclick = () => abrirCaptura();
  $('#ayuda').onclick = ayuda;
  $('#recargar').onclick = () => cargarMios();
  quitarOyente = alCambiar(() => { pintarPendientes(); cargarMiosLocal(); });
  pintarPendientes();
  cargarMios();
  if (!(await kvGet('ayuda-vista'))) { ayuda(); kvSet('ayuda-vista', true); }
}

function abrirCaptura(previo) {
  if (quitarOyente) { quitarOyente(); quitarOyente = null; }
  render(app, html`${barraSuperior()}<main id="cap"></main>`);
  conectarBarra();
  iniciarCaptura($('#cap'), ctx, () => (ctx.user.rol === 'capturador' ? inicioCapturador() : (location.hash = '#/panel', rutear())), previo, { abrir: !previo });
}

async function pintarPendientes() {
  const cont = $('#pendientes');
  if (!cont) return;
  const lista = (await pendientes()).sort((a, b) => b.creado - a.creado);
  const n = $('#n-pend'); if (n) n.textContent = lista.length;
  if (!lista.length) { render(cont, ''); return; }
  const problemas = lista.filter((p) => p.estado !== 'pendiente');
  render(cont, html`<div class="tarjeta">
    <h2>Guardados en este celular</h2>
    ${problemas.length ? html`<div class="aviso mal">${problemas.length} registro(s) con problema. Corríjalos o bórrelos.</div>` : html`<p class="muted small">Se enviarán solos cuando haya internet.</p>`}
    <ul class="lista-reg">${lista.map((p) => html`<li>
      <div class="crece"><b>${p.nombre || p.datos.clave}</b><br><span class="small muted">${p.datos.clave} · Secc. ${sec4(p.datos.seccion)} · ${rolTxt(p.datos.rol)}</span>
      ${p.error ? html`<br><span class="small" style="color:var(--rojo)">${p.error}</span>` : ''}</div>
      ${p.estado === 'pendiente' ? html`<span class="etq ambar">Por enviar</span>`
        : html`<span class="fila" style="gap:6px">${p.estado === 'error' ? html`<button class="btn chico" data-corregir="${p.uuid}">Corregir</button>` : html`<span class="etq mal">Repetida</span>`}
          <button class="btn chico peligro" data-borrar="${p.uuid}">Borrar</button></span>`}
    </li>`)}</ul></div>`);
  cont.querySelectorAll('[data-borrar]').forEach((b) => (b.onclick = async () => {
    if (!confirm('¿Borrar este registro del celular?')) return;
    await pendienteDel(b.dataset.borrar); pintarPendientes();
  }));
  cont.querySelectorAll('[data-corregir]').forEach((b) => (b.onclick = () => {
    const p = lista.find((x) => x.uuid === b.dataset.corregir);
    abrirCaptura(p);
  }));
}

async function cargarMiosLocal() {
  const ul = $('#mios'); if (!ul) return;
  cargarMios(true);
}
async function cargarMios(soloLista = false) {
  const ul = $('#mios');
  if (!ul) return;
  const hist = (await kvGet('enviados')) || [];
  render(ul, hist.length ? html`${hist.slice(0, 30).map((x) => html`<li><div class="crece"><b>${x.nombre} ${x.paterno || ''}</b><br>
      <span class="small muted">${x.clave} · Secc. ${sec4(x.seccion)}${x.casilla ? ' ' + x.casilla : ''} · ${fecha(x.fecha)}</span></div>
      <span class="etq ok">${rolTxt(x.rol)}${x.calidad ? ' ' + x.calidad[0].toUpperCase() : ''}</span></li>`)}`
    : html`<li class="muted">Aún no ha enviado registros desde este celular.</li>`);
  if (soloLista) return;
  try {
    const n = await api('/mis-numeros');
    $('#n-hoy').textContent = num(n.hoy); $('#n-total').textContent = num(n.total);
    await kvSet('mis-numeros', n);
  } catch {
    const n = await kvGet('mis-numeros');
    if (n && $('#n-hoy')) { $('#n-hoy').textContent = num(n.hoy); $('#n-total').textContent = num(n.total); }
  }
}

// ---------- Administración / Responsable ----------
const SECCIONES_ADMIN = [
  ['panel', '📊', 'Panel'], ['registros', '🗂️', 'Registros'], ['capturar', '➕', 'Capturar'],
  ['usuarios', '👥', 'Usuarios'], ['referentes', '✍️', 'Firmas', ['admin', 'distrito', 'federal', 'asp_federal', 'asp_local', 'asp_municipal']], ['catalogo', '🗳️', 'Casillas', 'admin'], ['bitacora', '🛡️', 'Bitácora', 'admin'],
];
async function rutear() {
  if (!ctx.user) return pantallaLogin();
  if (ctx.user.rol === 'capturador') return inicioCapturador();
  const ruta = (location.hash.replace(/^#\//, '') || 'panel').split('?')[0];
  if (ruta === 'capturar') return abrirCaptura();
  const permitido = (x) => (x[0] !== 'referentes' || MOSTRAR_FIRMAS) && (!x[3] || [].concat(x[3]).includes(ctx.user.rol));
  const items = SECCIONES_ADMIN.filter(permitido);
  document.body.classList.add('con-nav');
  render(app, html`${barraSuperior()}<main class="ancho" id="vista"></main>
    <nav class="nav-inf">${items.map(([k, i, t]) => html`<a href="#/${k}" class="${ruta === k ? 'sel' : ''}"><span class="ico">${i}</span>${t}</a>`)}</nav>`);
  conectarBarra();
  const mod = await import('./admin.js');
  const vista = $('#vista');
  if (ruta === 'referentes' && !items.some((x) => x[0] === 'referentes')) { location.hash = '#/panel'; return; }
  const fn = { panel: mod.vistaPanel, registros: mod.vistaRegistros, usuarios: mod.vistaUsuarios, referentes: mod.vistaReferentes, catalogo: mod.vistaCatalogo, bitacora: mod.vistaBitacora }[ruta] || mod.vistaPanel;
  fn(vista, ctx);
}
window.addEventListener('hashchange', () => { if (ctx.user && ctx.user.rol !== 'capturador' && ctx.user.acepto_compromiso && !ctx.user.debe_cambiar_pass) rutear(); });

// ---------- Arranque ----------
(async function arrancar() {
  await cargarToken();
  if (!getToken()) return pantallaLogin();
  ctx.user = await kvGet('user');
  ctx.casillas = (await kvGet('casillas')) || [];
  if (!ctx.user) return pantallaLogin();
  if (navigator.onLine) {
    try { const r = await api('/me'); ctx.user = r.user; await kvSet('user', r.user); }
    catch (e) { if (e.status === 401) return; /* sin red: seguir con datos guardados */ }
    await bootstrap();
  }
  siguiente();
})();
