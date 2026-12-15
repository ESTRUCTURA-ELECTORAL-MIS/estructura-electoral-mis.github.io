// Gestiones del MIS — registro de todos los apoyos y gestiones (salud, asesorías jurídicas, mesitas de atención, cenas,
// siniestros, despensas, etc.) con fecha, lugar, beneficiarios, avances, fotos y documentos. Funciona sin internet.
// Celular: barra inferior flotante con botón central. PC: barra superior.
import { html, raw, render, $, toast, num, dialogo, uuid } from '../ui.js';
import { COMPROMISO } from '../compromiso.js';
import { llamar, cargarToken, setToken, kvGet, kvSet, cola, colaDel, borrarTodo, encolar, enviar, reintentar, iniciarEnvio, alCambiar, sesionDeEstructura } from './datos.js';
import { prepararArchivo, tamTxt } from './fotos.js';

const app = document.getElementById('app');
const ctx = { user: null, municipios: [], personas: [], filtro: { estado: '', tipo: '', q: '', gestor_id: '', gestor: '' } };

// [emoji, nombre, color, conceptos sugeridos]
const TIPOS = {
  salud: ['🩺', 'Salud', '#e11d48', ['Aparato auditivo', 'Silla de ruedas', 'Lentes', 'Medicamentos', 'Consulta médica', 'Estudios / análisis', 'Cirugía', 'Andadera', 'Muletas o bastón', 'Prótesis', 'Pañales', 'Traslado / ambulancia', 'Terapia']],
  juridica: ['⚖️', 'Asesoría jurídica', '#7c3aed', ['Familiar (divorcio, pensión)', 'Penal / acompañamiento al MP', 'Propiedad / escrituras', 'Laboral', 'Civil / contratos', 'Trámite legal']],
  mesa: ['🪑', 'Mesitas de atención', '#0891b2', ['Mesita de atención ciudadana', 'Jornada en colonia', 'Audiencia pública']],
  cena: ['🍽️', 'Cenas y comidas', '#ea580c', ['Cena a ciudadanos', 'Comida comunitaria', 'Desayuno', 'Posada']],
  siniestro: ['🔥', 'Emergencias y siniestros', '#dc2626', ['Incendio de casa', 'Inundación', 'Derrumbe', 'Accidente', 'Robo']],
  despensa: ['🧺', 'Despensas y víveres', '#65a30d', ['Despensa', 'Cobijas', 'Ropa', 'Agua', 'Juguetes']],
  vivienda: ['🏠', 'Vivienda y materiales', '#b45309', ['Láminas', 'Cemento', 'Tinaco', 'Pintura', 'Materiales de construcción', 'Mejora de vivienda']],
  educacion: ['🎒', 'Educación', '#2563eb', ['Útiles escolares', 'Mochilas', 'Uniformes', 'Beca', 'Apoyo a escuela']],
  economico: ['💵', 'Apoyo económico', '#059669', ['Apoyo en efectivo', 'Pago de servicio', 'Pasajes']],
  funerario: ['🕊️', 'Gastos funerarios', '#64748b', ['Servicio funerario', 'Ataúd', 'Traslado']],
  obra: ['🚧', 'Obra y servicios públicos', '#ca8a04', ['Alumbrado', 'Bacheo', 'Agua potable', 'Drenaje', 'Recolección de basura', 'Limpieza']],
  tramite: ['📄', 'Trámites y documentos', '#4f46e5', ['Acta de nacimiento', 'CURP', 'INE', 'Programa social', 'Licencia o permiso']],
  evento: ['🎉', 'Eventos comunitarios', '#db2777', ['Día del niño', 'Día de las madres', 'Posada', 'Festejo', 'Torneo']],
  empleo: ['💼', 'Empleo y emprendimiento', '#0d9488', ['Bolsa de trabajo', 'Apoyo a emprendedor', 'Capacitación']],
  campo: ['🌽', 'Campo', '#16a34a', ['Fertilizante', 'Semilla', 'Herramienta', 'Apoyo a productores']],
  deporte: ['⚽', 'Deporte y cultura', '#0284c7', ['Uniformes deportivos', 'Balones', 'Torneo', 'Evento cultural']],
  otro: ['✨', 'Otro', '#6b7280', []],
};
// Tipos de la primera versión (se siguen mostrando)
const VIEJOS = { servicios: ['💡', 'Servicios', '#ca8a04', []], apoyo: ['🤝', 'Apoyo social', '#059669', []], seguridad: ['🛡️', 'Seguridad', '#475569', []] };
const tipo = (t) => TIPOS[t] || VIEJOS[t] || TIPOS.otro;
const ESTADOS = { resuelta: ['Entregada / resuelta', 'ok'], proceso: ['En proceso', 'amb'], recibida: ['Solicitada', ''], noprocede: ['No procede', 'mal'] };
const estadoEtq = (e) => { const x = ESTADOS[e] || ESTADOS.recibida; return html`<span class="etq ${x[1]}">${x[0]}</span>`; };
const bola = (t, tam = '') => { const x = tipo(t); return html`<span class="bola ${tam}" style="background:${x[2]}1f;color:${x[2]}">${x[0]}</span>`; };
const hoy = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const fechaTxt = (f) => { if (!f) return ''; const d = new Date(f.length === 10 ? f + 'T12:00:00' : f); return isNaN(d) ? f : d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }); };
const JEFES = ['admin', 'estatal', 'distrito', 'federal', 'municipal'];
const ADMIN_G = ['admin', 'estatal', 'municipal']; // pueden dar de alta gestores
const puedeElegir = () => JEFES.includes(ctx.user.rol);
const miNombre = () => ctx.user.nombre || ctx.user.username;
const quienTxt = (g) => g.gestor || g.capturador || '';
const concepto = (g) => (g.subtipo ? `${g.cantidad > 1 ? g.cantidad + ' × ' : ''}${g.subtipo}` : tipo(g.tipo)[1]);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {});
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

window.addEventListener('sesion-vencida', async () => {
  await setToken(null); ctx.user = null;
  toast('Su sesión venció. Entre de nuevo; lo guardado en el celular no se pierde.', 'mal');
  pantallaLogin();
});

// Íconos de trazo para la navegación
const svg = (d) => raw(`<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`);
const ICO = {
  inicio: svg('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/><path d="M10 20v-6h4v6"/>'),
  resumen: svg('<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/>'),
  gestores: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.3-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.8a3.3 3.3 0 0 1 0 6.4"/><path d="M18.5 14.8c1.6.8 2.6 2.5 3 5.2"/>'),
  ayuda: svg('<circle cx="12" cy="12" r="9.5"/><path d="M9.3 9.2a2.8 2.8 0 0 1 5.4 1c0 1.9-2.7 2.4-2.7 4"/><path d="M12 17.6h.01"/>'),
  mas: svg('<path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h10"/>'),
};

// ---------- Armazón: menú lateral (PC), cabecera y barra inferior (celular) ----------
function marco(activo, titulo, contenido, { atras } = {}) {
  const u = ctx.user;
  const enLinea = navigator.onLine;
  const iniciales = String(u.nombre || u.username).split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
  const liga = (ruta, clave, ico, txt) => html`<a href="${ruta}" class="${activo === clave ? 'sel' : ''}"><span class="ico">${ico}</span><span>${txt}</span></a>`;
  render(app, html`<div class="shell v-${activo}">
    <header class="barra-pc">
      <a class="marca-pc" href="#/"><img src="../sombrero.png" alt=""><span>Gestiones<small>Movimiento del Sombrero</small></span></a>
      <nav class="ligas-pc">
        ${liga('#/', 'inicio', ICO.inicio, 'Inicio')}
        ${liga('#/resumen', 'resumen', ICO.resumen, 'Resumen')}
        ${ADMIN_G.includes(u.rol) ? liga('#/gestores', 'gestores', ICO.gestores, 'Gestores') : ''}
      </nav>
      <a class="btn primario nueva-pc" href="#/nueva">＋ Registrar apoyo</a>
      <button class="yo" data-accion="menu" aria-label="Menú"><span class="avatar chico">${iniciales}</span>
        <span class="yo-t"><b>${u.nombre || u.username}</b><span class="red ${enLinea ? '' : 'off'}" data-red>${enLinea ? 'En línea' : 'Sin internet'}</span></span></button>
    </header>
    <div class="contenido">
      <header class="cabeza">
        ${atras ? html`<button class="icono-btn" id="atras" aria-label="Regresar">←</button>` : html`<img class="logo" src="../sombrero.png" alt="MIS">`}
        <div class="tit"><small>Gestiones del MIS</small><b>${titulo}</b></div>
        <span class="red ${enLinea ? '' : 'off'}" data-red>${enLinea ? 'En línea' : 'Sin internet'}</span>
        <button class="icono-btn avatar-btn" id="menu" aria-label="Menú">${iniciales}</button>
      </header>
      <main id="vista">${contenido}</main>
    </div>
    <nav class="tabs">
      ${liga('#/', 'inicio', ICO.inicio, 'Inicio')}
      ${liga('#/resumen', 'resumen', ICO.resumen, 'Resumen')}
      <a href="#/nueva" class="fab" aria-label="Registrar apoyo">＋</a>
      ${ADMIN_G.includes(u.rol) ? liga('#/gestores', 'gestores', ICO.gestores, 'Gestores') : html`<button data-accion="ayuda"><span class="ico">${ICO.ayuda}</span><span>Ayuda</span></button>`}
      <button data-accion="menu"><span class="ico">${ICO.mas}</span><span>Más</span></button>
    </nav>
  </div>`);
  app.querySelectorAll('[data-accion]').forEach((b) => (b.onclick = () => accion(b.dataset.accion)));
  $('#menu').onclick = menu;
  const a = $('#atras'); if (a) a.onclick = typeof atras === 'function' ? atras : () => { location.hash = '#/'; };
  return $('#vista');
}
const actualizarRed = () => app.querySelectorAll('[data-red]').forEach((r) => { r.textContent = navigator.onLine ? 'En línea' : 'Sin internet'; r.className = 'red ' + (navigator.onLine ? '' : 'off'); });
window.addEventListener('online', actualizarRed); window.addEventListener('offline', actualizarRed);

async function accion(a) {
  if (a === 'menu') return menu();
  if (a === 'ayuda') return ayuda();
  if (a === 'salir') return cerrarSesion();
  if (a === 'enviar') { const n = await enviar(); toast(navigator.onLine ? `Enviados: ${n || 0}` : 'Sin internet: se enviará cuando haya señal'); }
}
function menu() {
  const d = dialogo(String(html`<h2>Menú</h2>
    <p class="muted small">${ctx.user.nombre || ''} · ${ctx.user.username}</p>
    <div class="menu-lista">
      <a class="btn bloque" href="#/nueva">＋ Registrar apoyo o gestión</a>
      <a class="btn bloque" href="#/resumen">📊 Resumen y Excel</a>
      ${ADMIN_G.includes(ctx.user.rol) ? html`<a class="btn bloque" href="#/gestores">🙋 Gestores: dar usuarios</a>` : ''}
      <button class="btn bloque" data-a="enviar">🔄 Enviar lo guardado ahora</button>
      ${ctx.user.rol === 'gestor' || ctx.solo ? '' : html`<a class="btn bloque" href="../">🗳️ Ir a la app de Estructura</a>`}
      <button class="btn bloque" data-a="ayuda">❓ ¿Cómo se usa?</button>
      <button class="btn bloque peligro" data-a="salir">Cerrar sesión</button>
      <button class="btn bloque fantasma" data-cerrar>Cerrar</button>
    </div>`));
  d.addEventListener('click', (e) => {
    if (e.target.closest('a')) return d.close();
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a) { d.close(); accion(a); }
  });
}
function ayuda() {
  dialogo(String(html`<h2>¿Cómo registro un apoyo?</h2>
    <ol style="padding-left:20px">
      <li>Toque el botón <b>＋</b>.</li>
      <li>Elija el <b>tipo</b> (Salud, Asesoría jurídica, Mesitas, Cenas, Siniestros…) y toque <b>qué se dio o se hizo</b> (silla de ruedas, aparato auditivo…).</li>
      <li>Anote <b>a quién</b> y <b>dónde</b>, y la <b>fecha</b>.</li>
      <li>Agregue <b>fotos</b> (cámara o galería) y <b>documentos PDF</b>.</li>
      <li>Toque <b>Guardar</b>.</li>
    </ol>
    <p>Si el apoyo sigue en trámite, márquelo <b>En proceso</b> y después use <b>“Agregar avance”</b> hasta que quede <b>Entregado</b>.</p>
    <div class="aviso">Funciona <b>sin internet</b>: lo guardado se envía solo cuando haya señal. No cierre sesión si tiene cosas “por enviar”.</div>
    <button class="btn bloque primario" data-cerrar>Entendido</button>`));
}
async function cerrarSesion() {
  const p = await cola();
  if (p.length && !confirm(`Tiene ${p.length} cosa(s) sin enviar (apoyos, fotos o avances). Si cierra sesión SE PERDERÁN. ¿Cerrar de todos modos?`)) return;
  await borrarTodo(); await setToken(null); ctx.user = null;
  pantallaLogin();
}

// ---------- Entrada ----------
function pantallaLogin() {
  render(app, html`<div class="entrada">
    <div class="marca">
      <img class="logo-grande" src="../logo-mis.png" alt="Movimiento Independiente del Sombrero">
      <h1>Cada apoyo, <em>con nombre</em> y fecha.</h1>
      <p>El registro de gestiones y apoyos del Movimiento del Sombrero.</p>
      <div class="puntos"><span>🩺 Salud</span><span>⚖️ Asesoría jurídica</span><span>🪑 Mesitas</span><span>🍽️ Cenas</span><span>🔥 Siniestros</span><span>📷 Con fotos</span></div>
    </div>
    <div class="der">
      <form id="f">
        <h2>Entrar</h2>
        <p class="muted small" style="margin-top:-4px">Use su mismo usuario de la app de Estructura.</p>
        <label class="campo"><span>Usuario</span><input type="text" name="u" autocomplete="username" autocapitalize="none" required></label>
        <label class="campo"><span>Contraseña</span><input type="password" name="p" autocomplete="current-password" required></label>
        <button class="btn grande primario bloque">Entrar →</button>
        <p class="ayuda mal" id="err"></p>
      </form>
      <p class="pie">¿No tiene usuario? Pídalo al administrador.</p>
    </div>
  </div>`);
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target; f.querySelector('button').disabled = true;
    try {
      const r = await llamar('login', { username: f.u.value.trim(), password: f.p.value });
      await setToken(r.token); ctx.user = r.user; await kvSet('user', r.user);
      siguiente();
    } catch (err) { $('#err').textContent = err.message; f.querySelector('button').disabled = false; }
  };
  // App separada recién publicada: si todavía no hay usuarios, se crea el administrador
  llamar('gPrimero', {}).then((r) => { if (r && r.sin_usuarios) pantallaPrimerAdmin(); }).catch(() => {});
}
function pantallaPrimerAdmin() {
  const f = $('#f'); if (!f) return;
  render(f, html`<h2>Crear administrador</h2>
    <div class="aviso">Esta app es nueva y todavía no tiene usuarios. Cree aquí <b>su usuario de administrador</b>. Después, desde <b>Gestores</b>, dé usuario a cada persona.</div>
    <label class="campo"><span>Su nombre</span><input type="text" name="nombre" maxlength="100" required></label>
    <label class="campo"><span>Usuario</span><input type="text" name="u" autocomplete="username" autocapitalize="none" placeholder="Ej. josue.admin" required></label>
    <label class="campo"><span>Contraseña (mínimo 10 caracteres)</span><input type="password" name="p" autocomplete="new-password" minlength="10" required></label>
    <label class="campo"><span>Repita la contraseña</span><input type="password" name="p2" autocomplete="new-password" minlength="10" required></label>
    <button class="btn grande primario bloque">Crear y entrar →</button>
    <p class="ayuda mal" id="err"></p>`);
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (f.p.value !== f.p2.value) { $('#err').textContent = 'Las contraseñas no coinciden'; return; }
    f.querySelector('button').disabled = true;
    try {
      const r = await llamar('gPrimero', { nombre: f.nombre.value.trim(), username: f.u.value.trim(), password: f.p.value });
      await setToken(r.token); ctx.user = r.user; await kvSet('user', r.user);
      siguiente();
    } catch (err) { $('#err').textContent = err.message; f.querySelector('button').disabled = false; }
  };
}
function pantallaCompromiso() {
  render(app, html`<main class="pantalla-simple">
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
  render(app, html`<main class="pantalla-simple">
    <h1>Cree su contraseña</h1>
    <p class="muted">Por seguridad, cambie la contraseña que le dieron por una propia (mínimo ${ctx.user.rol === 'capturador' || ctx.user.rol === 'gestor' ? 8 : 10} caracteres). No la comparta.</p>
    <form class="card" id="f">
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
      ctx.user = r.user; ctx.municipios = r.municipios || []; ctx.solo = !!r.solo; kvSet('solo', ctx.solo);
      await kvSet('user', r.user); await kvSet('municipios', ctx.municipios);
      cargarPersonas();
    } catch (e) {
      if (e.code === 'COMPROMISO') { ctx.user.acepto_compromiso = false; return siguiente(); }
      if (e.code === 'PASSWORD') { ctx.user.debe_cambiar_pass = true; return siguiente(); }
      if (e.status === 401) return;
    }
  }
  iniciarEnvio();
  cargarPersonas();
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
  if (ruta === 'gestores' && ADMIN_G.includes(ctx.user.rol)) return gestores();
  return inicio();
}
window.addEventListener('hashchange', rutear);

// ---------- Inicio ----------
async function inicio() {
  const nombre = String(ctx.user.nombre || ctx.user.username).split(' ')[0];
  const f = ctx.filtro;
  marco('inicio', 'Inicio', html`
    <section class="hero">
      <div class="saludo"><p>Hola, ${nombre}</p><h1>¿Qué apoyo <em>registramos</em> hoy?</h1></div>
      <div class="stats">
        <div class="stat grande"><span>Apoyos registrados</span><b id="k-total">–</b></div>
        <div class="stat"><span>Este mes</span><b id="k-mes">–</b></div>
        <div class="stat"><span>Personas beneficiadas</span><b id="k-benef">–</b></div>
      </div>
      <a class="btn nueva" href="#/nueva"><span>＋</span> Registrar apoyo o gestión</a>
    </section>
    <div id="locales"></div>
    <form id="buscar" class="buscador"><input type="search" name="q" placeholder="Buscar: nombre, colonia, silla de ruedas, folio…" value="${f.q}" enterkeyhint="search"></form>
    <div class="chips historias" id="tipos">
      <button type="button" class="chip historia ${f.tipo ? '' : 'sel'}" data-t=""><span class="bola" style="background:var(--tinta);color:var(--papel)">✦</span><span>Todos</span></button>
      ${Object.entries(TIPOS).map(([k, x]) => html`<button type="button" class="chip historia ${f.tipo === k ? 'sel' : ''}" data-t="${k}" style="--c:${x[2]}">${bola(k)}<span>${x[1]}</span></button>`)}
    </div>
    <div class="chips" id="estados">
      <button type="button" class="chip ${f.estado ? '' : 'sel'}" data-e="">Todos los estados</button>
      ${Object.entries(ESTADOS).map(([k, x]) => html`<button type="button" class="chip ${f.estado === k ? 'sel' : ''}" data-e="${k}">${x[0]}</button>`)}
    </div>
    ${f.gestor_id ? html`<div class="aviso fila"><span class="crece">🙋 Viendo las gestiones de <b>${f.gestor}</b></span><button type="button" class="btn chico" id="quitar-gestor">✕ Ver todas</button></div>` : ''}
    <div class="titulo-lista"><h2>Últimos registros</h2><span class="small muted" id="cuantos"></span></div>
    <ul class="rejilla" id="lista"><li class="vacio">Cargando…</li></ul>
    <p class="centro"><button class="btn oculto" id="mas">Ver más</button></p>`);
  $('#buscar').onsubmit = (e) => { e.preventDefault(); f.q = e.target.q.value.trim(); e.target.q.blur(); cargarLista(); };
  $('#buscar').q.addEventListener('search', (e) => { if (!e.target.value && f.q) { f.q = ''; cargarLista(); } });
  const chips = (sel, attr, clave) => ($(sel).onclick = (e) => {
    const b = e.target.closest(`[${attr}]`); if (!b) return;
    f[clave] = b.getAttribute(attr);
    $(sel).querySelectorAll('.chip').forEach((x) => x.classList.toggle('sel', x === b));
    cargarLista();
  });
  chips('#tipos', 'data-t', 'tipo'); chips('#estados', 'data-e', 'estado');
  const qg = $('#quitar-gestor'); if (qg) qg.onclick = () => { f.gestor_id = ''; f.gestor = ''; inicio(); };
  let antes = (await cola()).length;
  quitarOyente = alCambiar(async () => {
    pintarLocales();
    const n = (await cola()).length;
    if (n < antes) { cargarLista(); cargarNumeros(); }
    antes = n;
  });
  pintarLocales(); cargarLista(); cargarNumeros();
}

async function cargarNumeros() {
  const poner = (r) => { if (!$('#k-total')) return;
    $('#k-total').textContent = num(r.total); $('#k-mes').textContent = num(r.este_mes); $('#k-benef').textContent = num(r.beneficiados); };
  try { const r = await llamar('gResumen', {}); poner(r); kvSet('numeros', r); }
  catch { const r = await kvGet('numeros'); if (r) poner(r); }
}

function itemLista(g) {
  const t = tipo(g.tipo);
  return html`<li><a class="item" href="#/g/${g.id}" style="--c:${t[2]}">
    <span class="portada-c">
      ${g.mini ? html`<img class="portada" src="data:image/jpeg;base64,${g.mini}" alt="">` : html`<span class="portada sin-foto"><span>${t[0]}</span></span>`}
      <span class="sobre">${estadoEtq(g.estado)}</span>
      ${g.archivos ? html`<span class="clip">📎 ${g.archivos}</span>` : ''}
    </span>
    <span class="cuerpo">
      <span class="cat"><i></i>${t[1]} · #${g.id}</span>
      <b>${g.titulo}</b>
      <span class="meta">${concepto(g)}${g.beneficiados ? ` · 👥 ${num(g.beneficiados)}` : ''}</span>
      <span class="meta">${fechaTxt(g.fecha)}${g.municipio || g.localidad ? ' · ' + [g.localidad, g.municipio].filter(Boolean).join(', ') : ''}</span>
      <span class="meta quien"><span class="avatar mini">${String(quienTxt(g) || '?').split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase()}</span>${quienTxt(g)}</span>
    </span></a></li>`;
}

let sigLista = 0;
async function cargarLista(mas = false) {
  const ul = $('#lista'); if (!ul) return;
  const f = ctx.filtro;
  const filtrado = f.q || f.estado || f.tipo || f.gestor_id;
  if (!mas) render(ul, html`<li class="vacio">Cargando…</li>`);
  try {
    const r = await llamar('gLista', { ...f, tras: mas ? sigLista : 0 });
    if (!$('#lista')) return;
    sigLista = r.sig;
    if (r.total != null) $('#cuantos').textContent = `${num(r.total)} en total`;
    if (mas) ul.insertAdjacentHTML('beforeend', String(html`${r.lista.map(itemLista)}`));
    else render(ul, r.lista.length ? html`${r.lista.map(itemLista)}` : html`<li class="vacio"><span class="grande">${filtrado ? '🔎' : '🤠'}</span>
      ${filtrado ? 'No hay registros con esa búsqueda.' : html`Aún no hay apoyos registrados.<br><a href="#/nueva">Registre el primero</a>`}</li>`);
    const b = $('#mas'); b.classList.toggle('oculto', !r.sig); b.onclick = () => cargarLista(true);
    if (!mas && !filtrado) kvSet('lista', r.lista.slice(0, 25));
  } catch (e) {
    if (mas) return toast(e.message, 'mal');
    const guardada = !filtrado ? await kvGet('lista') : null;
    render(ul, html`<li class="aviso ${e.code === 'OFFLINE' ? 'amb' : 'mal'}" style="list-style:none">${e.code === 'OFFLINE' ? `Sin internet.${guardada ? ' Mostrando la última lista guardada.' : ''}` : e.message}</li>
      ${(guardada || []).map(itemLista)}`);
  }
}

// Lo guardado en el celular que falta enviar
async function pintarLocales() {
  const cont = $('#locales'); if (!cont) return;
  const c = await cola();
  if (!c.length) return render(cont, '');
  const gest = c.filter((x) => x.tipo === 'gestion').sort((a, b) => b.orden - a.orden);
  const otros = c.filter((x) => x.tipo !== 'gestion');
  const errores = c.filter((x) => x.estado === 'error');
  render(cont, html`<div class="card" style="border:2px dashed var(--oro)">
    <h2>📱 Guardado en este celular</h2>
    <p class="small muted" style="margin-top:-4px">${navigator.onLine ? 'Enviando…' : 'Sin internet: se enviará solo cuando haya señal.'}
      ${gest.length ? `${gest.length} registro(s)` : ''}${gest.length && otros.length ? ' y ' : ''}${otros.length ? `${otros.length} foto(s)/avance(s)` : ''} por enviar.</p>
    ${errores.length ? html`<div class="aviso mal">${errores.length} con problema. Revíselos abajo.</div>` : ''}
    <ul class="rejilla">${gest.map((x) => { const t = tipo(x.datos.tipo); return html`<li><a class="item local" href="#/g/${x.id}">
      <span class="portada" style="background:${t[2]}1c">${t[0]}</span>
      <span class="cuerpo"><span class="cat" style="color:${t[2]}">${t[1]}</span><b>${x.datos.titulo}</b>
        <span class="meta">📅 ${fechaTxt(x.datos.fecha)}${x.datos.municipio ? ' · ' + x.datos.municipio : ''} · 📎 ${c.filter((a) => a.tipo === 'archivo' && a.gestion_uuid === x.id).length}</span>
        <span class="pie">${x.estado === 'error' ? html`<span class="etq mal">Problema</span><span class="small" style="color:var(--mal)">${x.error}</span>` : html`<span class="etq amb">Por enviar</span>`}</span>
      </span></a></li>`; })}
    ${otros.filter((x) => x.estado === 'error').map((x) => html`<li class="item"><span class="portada" style="width:56px;height:56px;font-size:1.6rem">${x.tipo === 'nota' ? '📝' : '📎'}</span>
      <span class="cuerpo"><b>${x.tipo === 'nota' ? 'Avance' : x.datos.nombre}</b><span class="meta" style="color:var(--mal);white-space:normal">${x.error}</span>
      <span class="pie"><button class="btn chico" data-re="${x.id}">Reintentar</button><button class="btn chico peligro" data-del="${x.id}">Quitar</button></span></span></li>`)}
    </ul></div>`);
  cont.querySelectorAll('[data-re]').forEach((b) => (b.onclick = () => reintentar(b.dataset.re)));
  cont.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => { if (confirm('¿Quitar esto del celular? No se enviará.')) { await colaDel(b.dataset.del); pintarLocales(); } }));
}

// ---------- Formulario (nuevo o editar) ----------
function campos(g = {}) {
  const t = g.tipo || '';
  const est = g.estado || 'resuelta';
  return html`
    <section class="card todo">
      <h2><span class="num-sec">1</span>¿Qué tipo de apoyo o gestión?</h2>
      <div class="cats" id="cats">${Object.entries(TIPOS).map(([k, x]) => html`<button type="button" class="cat-op ${t === k ? 'sel' : ''}" data-t="${k}" style="--c:${x[2]}">${bola(k)}${x[1]}</button>`)}</div>
      <input type="hidden" name="tipo" value="${t}">
    </section>
    <section class="card">
      <h2><span class="num-sec">2</span>¿Qué se dio o se hizo?</h2>
      <label class="campo"><span>Concepto</span><input type="text" name="subtipo" maxlength="120" value="${g.subtipo || ''}" placeholder="Ej. Silla de ruedas, asesoría familiar…"></label>
      <div class="sugeridos" id="sugeridos"></div>
      <div class="dos">
        <label class="campo"><span>Cantidad entregada</span><input type="number" name="cantidad" inputmode="numeric" min="0" value="${g.cantidad || ''}" placeholder="Ej. 1"></label>
        <label class="campo"><span>Personas beneficiadas</span><input type="number" name="beneficiados" inputmode="numeric" min="0" value="${g.beneficiados || ''}" placeholder="Ej. 1"></label>
      </div>
      <span class="etiqueta">Estado</span>
      <div class="segmento" id="estado">${Object.entries(ESTADOS).map(([k, x]) => html`<button type="button" data-v="${k}" class="${est === k ? 'sel' : ''}">${x[0]}</button>`)}</div>
      <input type="hidden" name="estado" value="${est}">
      <label class="campo"><span>Fecha</span><input type="date" name="fecha" value="${g.fecha || hoy()}" max="${hoy()}" required></label>
    </section>
    <section class="card">
      <h2><span class="num-sec">3</span>¿Quién la realizó? y ¿a quién?</h2>
      ${puedeElegir() ? html`<label class="campo"><span>🙋 Gestión realizada por</span><select name="gestor_id">${quienOpciones(g)}</select></label>`
        : html`<div class="quien-fijo">🙋 Realizada por <b>${g.gestor || miNombre()}</b></div><input type="hidden" name="gestor_id" value="${g.gestor_id || ''}">`}
      <label class="campo"><span>Nombre de la persona, familia o grupo</span><input type="text" name="solicitante" maxlength="160" value="${g.solicitante || ''}" placeholder="Ej. Sra. María López / Vecinos de la colonia"></label>
      <label class="campo"><span>Teléfono</span><input type="tel" name="telefono" inputmode="tel" maxlength="15" value="${g.telefono || ''}"></label>
    </section>
    <section class="card">
      <h2><span class="num-sec">4</span>¿Dónde?</h2>
      <div class="dos apila">
        <label class="campo"><span>Municipio</span><input type="text" name="municipio" list="lista-mun" autocomplete="off" value="${g.municipio || ctx.user.municipio || ''}" placeholder="Escriba y elija"></label>
        <label class="campo"><span>Sección (si la sabe)</span><input type="number" name="seccion" inputmode="numeric" min="1" max="9999" value="${g.seccion || ''}"></label>
      </div>
      <datalist id="lista-mun">${ctx.municipios.map((m) => html`<option value="${m}">`)}</datalist>
      <label class="campo"><span>Localidad, colonia o calle</span><input type="text" name="localidad" maxlength="160" value="${g.localidad || ''}"></label>
      <button type="button" class="btn bloque" id="gps">📌 ${g.lat != null ? 'Actualizar ubicación GPS' : 'Agregar ubicación GPS (opcional)'}</button>
      <p class="ayuda" id="gps-txt">${g.lat != null ? `Ubicación guardada: ${g.lat}, ${g.lng}` : ''}</p>
      <input type="hidden" name="lat" value="${g.lat ?? ''}"><input type="hidden" name="lng" value="${g.lng ?? ''}">
    </section>
    <section class="card">
      <h2><span class="num-sec">5</span>Detalles</h2>
      <label class="campo"><span>Título (opcional, se arma solo)</span><input type="text" name="titulo" maxlength="160" value="${g.titulo || ''}" placeholder="Ej. Silla de ruedas para Don José"></label>
      <label class="campo"><span>Dependencia o institución (si se gestionó ante alguien)</span><input type="text" name="dependencia" maxlength="200" placeholder="Ej. DIF, Ayuntamiento, IMSS, Fiscalía" value="${g.dependencia || ''}"></label>
      <label class="campo"><span>Descripción</span><textarea name="descripcion" rows="4" maxlength="5000" placeholder="Qué se pidió, qué se entregó, compromisos…">${g.descripcion || ''}</textarea></label>
    </section>`;
}
function conectarCampos(form) {
  const pintarSugeridos = () => {
    const lista = tipo(form.tipo.value)[3] || [];
    render($('#sugeridos', form), html`${lista.map((s) => html`<button type="button" class="chip ${form.subtipo.value === s ? 'sel' : ''}" data-s="${s}">${s}</button>`)}`);
  };
  $('#cats', form).onclick = (e) => {
    const b = e.target.closest('[data-t]'); if (!b) return;
    form.tipo.value = b.dataset.t;
    form.querySelectorAll('#cats .cat-op').forEach((x) => x.classList.toggle('sel', x === b));
    pintarSugeridos();
  };
  $('#sugeridos', form).onclick = (e) => {
    const b = e.target.closest('[data-s]'); if (!b) return;
    form.subtipo.value = b.dataset.s;
    if (!form.cantidad.value) form.cantidad.value = 1;
    pintarSugeridos();
  };
  form.subtipo.addEventListener('input', pintarSugeridos);
  $('#estado', form).onclick = (e) => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    form.estado.value = b.dataset.v;
    form.querySelectorAll('#estado button').forEach((x) => x.classList.toggle('sel', x === b));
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
  pintarSugeridos();
}
function leerCampos(f) {
  const d = {
    titulo: f.titulo.value.trim(), tipo: f.tipo.value || 'otro', subtipo: f.subtipo.value.trim(), cantidad: f.cantidad.value,
    fecha: f.fecha.value, estado: f.estado.value, municipio: f.municipio.value.trim().toUpperCase(), seccion: f.seccion.value,
    localidad: f.localidad.value.trim(), lat: f.lat.value, lng: f.lng.value, solicitante: f.solicitante.value.trim(), telefono: f.telefono.value.trim(),
    dependencia: f.dependencia.value.trim(), descripcion: f.descripcion.value.trim(), beneficiados: f.beneficiados.value, gestor_id: f.gestor_id.value,
  };
  // Título automático: "Silla de ruedas · María López" o "Cena a ciudadanos · Col. Centro"
  if (!d.titulo) d.titulo = [d.subtipo || tipo(d.tipo)[1], d.solicitante || d.localidad || (d.municipio && d.municipio.charAt(0) + d.municipio.slice(1).toLowerCase())].filter(Boolean).join(' · ').slice(0, 160);
  return d;
}

// Selector de fotos y documentos (cámara, galería, PDF)
function selectorArchivos(cont) {
  const lista = [];
  render(cont, html`<div class="subir">
      <label><input type="file" accept="image/*" capture="environment" hidden data-in><span class="ico">📷</span>Tomar foto<small>con la cámara</small></label>
      <label><input type="file" accept="image/*,application/pdf" multiple hidden data-in><span class="ico">🖼️</span>Galería o PDF<small>fotos, oficios, acuses</small></label>
    </div>
    <p class="ayuda" data-msg></p>
    <div class="fotos" data-fotos></div>`);
  const pintar = () => {
    render($('[data-fotos]', cont), html`${lista.map((a, i) => html`<div class="foto">
      ${a.mini ? html`<img src="${a.url}" alt="">` : html`<span class="pdf">📄<small>${a.nombre}</small></span>`}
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
  for (const a of lista) await encolar('archivo', gestion_uuid, { uuid: uuid(), nombre: a.nombre, tipo: a.tipo, nota_uuid }, { blob: a.blob, mini: a.mini });
}

function formulario() {
  let sucio = false;
  const v = marco('nueva', 'Registrar apoyo', html`
    <form id="f" class="form-pc" novalidate>
      ${campos()}
      <section class="card todo">
        <h2><span class="num-sec">6</span>Fotos y documentos</h2>
        <div id="archivos"></div>
      </section>
      <div class="guardar-pie todo"><button class="btn grande primario bloque" id="guardar">💾 Guardar</button></div>
    </form>`, { atras: () => { if (!sucio || confirm('¿Salir sin guardar?')) location.hash = '#/'; } });
  const f = $('#f', v);
  f.addEventListener('input', () => { sucio = true; });
  conectarCampos(f);
  const archivos = selectorArchivos($('#archivos'));
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (!f.tipo.value) { toast('Elija el tipo de apoyo', 'mal'); $('#cats').scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
    const d = leerCampos(f);
    $('#guardar').disabled = true;
    try {
      const id = uuid();
      await encolar('gestion', id, { ...d, uuid: id });
      await guardarArchivos(archivos, id);
      toast(navigator.onLine ? 'Guardado. Enviando…' : 'Guardado en el celular. Se enviará cuando haya internet.');
      location.hash = '#/';
      enviar();
    } catch (err) { toast('No se pudo guardar: ' + err.message, 'mal'); $('#guardar').disabled = false; }
  };
}

async function editar(id) {
  const v = marco('', 'Editar registro', html`<p class="muted">Cargando…</p>`, { atras: () => { location.hash = '#/g/' + id; } });
  let r;
  try { r = await llamar('gDetalle', { id }); } catch (e) { return render(v, html`<div class="aviso mal">${e.message}</div>`); }
  const g = r.gestion;
  render(v, html`<form id="f" class="form-pc" novalidate>${campos(g)}
    <div class="guardar-pie todo dos"><a class="btn grande" href="#/g/${g.id}">Cancelar</a><button class="btn grande primario" id="guardar">💾 Guardar cambios</button></div></form>`);
  const f = $('#f');
  conectarCampos(f);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const d = leerCampos(f);
    $('#guardar').disabled = true;
    try { await llamar('gEditar', { ...d, id: g.id }); toast('Cambios guardados'); location.hash = '#/g/' + g.id; }
    catch (err) { toast(err.code === 'OFFLINE' ? 'Para editar necesita internet' : err.message, 'mal'); $('#guardar').disabled = false; }
  };
}

// ---------- Detalle ----------
async function detalle(id) {
  if (quitarOyente) { quitarOyente(); quitarOyente = null; }
  const v = marco('', 'Detalle', html`<p class="muted">Cargando…</p>`, { atras: true });
  const c = await cola();
  const local = c.find((x) => x.id === id && x.tipo === 'gestion');
  if (local) return detalleLocal(v, local, c);
  let r;
  try { r = await llamar('gDetalle', /^\d+$/.test(id) ? { id } : { uuid: id }); }
  catch (e) {
    const guardado = await kvGet('det:' + id);
    if (!guardado) return render(v, html`<div class="aviso mal">${e.message}</div><a class="btn bloque" href="#/">Regresar</a>`);
    r = guardado; toast('Sin internet: mostrando la copia guardada', 'mal');
  }
  if (r.gestion) kvSet('det:' + r.gestion.id, r).catch(() => {});
  pintarDetalle(v, r, c);
  quitarOyente = alCambiar(async () => {
    const ahora = await cola();
    if (c.some((x) => x.gestion_uuid === r.gestion.uuid) && !ahora.some((x) => x.gestion_uuid === r.gestion.uuid)) detalle(id);
  });
}

function pintarDetalle(v, r, c) {
  const g = r.gestion;
  const t = tipo(g.tipo);
  const pend = c.filter((x) => x.gestion_uuid === g.uuid && x.tipo !== 'gestion');
  const archivosDe = (nota) => r.archivos.filter((a) => (a.nota_uuid || '') === nota);
  const galeria = (arr) => (arr.length ? html`<div class="fotos">${arr.map((a) => html`<button type="button" class="foto" data-ver="${a.id}">
      ${a.mini ? html`<img src="data:image/jpeg;base64,${a.mini}" alt="${a.nombre}">` : html`<span class="pdf">📄<small>${a.nombre}</small></span>`}</button>`)}</div>` : '');
  const dato = (ico, et, valor) => (valor ? html`<div><dt>${ico}</dt><dd><small>${et}</small>${valor}</dd></div>` : '');
  render(v, html`
    <section class="det-cab">
      <div class="fila"><span class="bola-grande">${t[0]}</span><span class="crece"><span class="etq folio">#${g.id}</span> ${estadoEtq(g.estado)}<br><span class="sub small">${t[1]}</span></span></div>
      <h1>${g.titulo}</h1>
      <div class="sub">${concepto(g)} · ${fechaTxt(g.fecha)}</div>
    </section>
    <div class="det-pc">
      <div>
        <section class="card">
          <dl class="datos">
            ${dato('📅', 'Fecha', fechaTxt(g.fecha))}
            ${dato('🎁', 'Qué se dio o se hizo', g.subtipo ? concepto(g) : '')}
            ${dato('👥', 'Personas beneficiadas', g.beneficiados ? num(g.beneficiados) : '')}
            ${dato('👤', 'A quién', g.solicitante || g.telefono ? html`${g.solicitante}${g.telefono ? html` · <a href="tel:${g.telefono}">${g.telefono}</a>` : ''}` : '')}
            ${dato('📍', 'Dónde', g.municipio || g.localidad ? html`${[g.localidad, g.municipio].filter(Boolean).join(', ')}${g.seccion ? ` · Secc. ${g.seccion}` : ''}
              ${g.lat != null ? html`<br><a href="https://maps.google.com/?q=${g.lat},${g.lng}" target="_blank" rel="noopener">Ver en el mapa</a>` : ''}` : '')}
            ${dato('🏛️', 'Dependencia o institución', g.dependencia)}
            ${dato('🙋', 'Realizó la gestión', html`<b>${quienTxt(g)}</b>`)}
            ${dato('✍️', 'Registró en la app', `${g.capturador} · ${fechaTxt(g.creado)}`)}
          </dl>
          ${g.descripcion ? html`<p class="desc">${g.descripcion}</p>` : ''}
        </section>
        <section class="card">
          <h2>📷 Fotos y documentos</h2>
          ${archivosDe('').length ? galeria(archivosDe('')) : html`<p class="muted small">Sin fotos todavía.</p>`}
          ${pend.some((x) => x.tipo === 'archivo' && !x.datos.nota_uuid) ? html`<p class="small muted">📱 ${pend.filter((x) => x.tipo === 'archivo' && !x.datos.nota_uuid).length} archivo(s) por enviar desde este celular.</p>` : ''}
          <div class="acciones">
            <button class="btn primario ancho" id="avance">＋ Agregar avance</button>
            <button class="btn" id="fotos">📷 Agregar fotos</button>
            <button class="btn" id="compartir">📤 Compartir</button>
            ${g.editable ? html`<a class="btn" href="#/editar/${g.id}">✏️ Editar</a>` : ''}
            ${g.borrable ? html`<button class="btn peligro" id="borrar">🗑️ Borrar</button>` : ''}
          </div>
        </section>
      </div>
      <section class="card lado">
        <h2>🕒 Seguimiento</h2>
        <ol class="linea">
          <li><span class="punto">✓</span><b>${fechaTxt(g.fecha)}</b> <span class="muted small">· ${g.capturador}</span><div class="burbuja">Se registró: ${concepto(g)}.</div></li>
          ${r.notas.map((n) => html`<li><span class="punto">•</span><b>${fechaTxt(n.fecha)}</b> <span class="muted small">· ${n.usuario}</span> ${n.estado ? estadoEtq(n.estado) : ''}
            ${n.texto || archivosDe(n.uuid).length ? html`<div class="burbuja">${n.texto ? html`<span class="desc">${n.texto}</span>` : ''}${galeria(archivosDe(n.uuid))}</div>` : ''}</li>`)}
          ${pend.filter((x) => x.tipo === 'nota').map((x) => html`<li class="pend"><span class="punto">…</span><b>${fechaTxt(x.datos.fecha)}</b> <span class="etq amb">Por enviar</span><div class="burbuja">${x.datos.texto}</div></li>`)}
        </ol>
      </section>
    </div>`);
  v.querySelectorAll('[data-ver]').forEach((b) => (b.onclick = () => verArchivo(r.archivos.find((a) => String(a.id) === b.dataset.ver), g)));
  $('#avance').onclick = () => dialogoAvance(g);
  $('#fotos').onclick = () => dialogoFotos(g);
  $('#compartir').onclick = () => compartir(g, r.notas);
  const bb = $('#borrar');
  if (bb) bb.onclick = async () => {
    if (!confirm(`¿Borrar el registro #${g.id} "${g.titulo}" con todas sus fotos y avances? No se puede deshacer.`)) return;
    try { await llamar('gBorrar', { id: g.id }); toast('Registro borrado'); location.hash = '#/'; } catch (e) { toast(e.message, 'mal'); }
  };
}

function detalleLocal(v, x, c) {
  const d = x.datos; const t = tipo(d.tipo);
  const arch = c.filter((a) => a.tipo === 'archivo' && a.gestion_uuid === x.id);
  const urls = [];
  render(v, html`<div class="aviso amb">📱 Este registro está guardado en el celular y ${navigator.onLine ? 'se está enviando.' : 'se enviará cuando haya internet.'}</div>
    ${x.estado === 'error' ? html`<div class="aviso mal"><b>No se pudo enviar:</b> ${x.error}</div>` : ''}
    <section class="det-cab">
      <div class="fila"><span class="bola-grande">${t[0]}</span><span class="crece">${estadoEtq(d.estado)}<br><span class="sub small">${t[1]}</span></span></div>
      <h1>${d.titulo}</h1><div class="sub">${concepto(d)} · ${fechaTxt(d.fecha)}</div>
    </section>
    <section class="card">
      ${d.solicitante || d.localidad || d.municipio ? html`<p>${d.solicitante ? html`👤 ${d.solicitante} ${d.telefono}<br>` : ''}${d.localidad || d.municipio ? html`📍 ${[d.localidad, d.municipio].filter(Boolean).join(', ')}` : ''}</p>` : ''}
      ${d.descripcion ? html`<p class="desc">${d.descripcion}</p>` : ''}
      <div class="fotos">${arch.map((a) => { const u = a.mini ? URL.createObjectURL(a.mini) : ''; if (u) urls.push(u);
        return html`<div class="foto">${u ? html`<img src="${u}" alt="">` : html`<span class="pdf">📄<small>${a.datos.nombre}</small></span>`}</div>`; })}</div>
      <div class="acciones">
        <button class="btn primario" id="re">🔄 ${x.estado === 'error' ? 'Reintentar' : 'Enviar ahora'}</button>
        <button class="btn peligro" id="quitar">🗑️ Borrar del celular</button>
      </div>
    </section>`);
  $('#re').onclick = async () => { await reintentar(x.id); detalle(x.id); };
  $('#quitar').onclick = async () => {
    if (!confirm('¿Borrar este registro del celular? No se enviará.')) return;
    for (const a of c.filter((y) => y.id === x.id || y.gestion_uuid === x.id)) await colaDel(a.id);
    location.hash = '#/';
  };
  quitarOyente = alCambiar(async () => { if (!(await cola()).some((y) => y.id === x.id)) { urls.forEach((u) => URL.revokeObjectURL(u)); location.hash = '#/'; toast('Registro enviado ✅'); } });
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
    render(c, html`${r.tipo.startsWith('image/') ? html`<img class="foto-grande" src="${url}" alt="${a.nombre}">` : html`<p class="centro" style="font-size:3rem;margin:0">📄</p><p class="centro"><b>${a.nombre}</b></p>`}
      <p class="small muted">${a.nombre} · ${tamTxt(a.tamano)} · subió ${a.usuario}</p>
      <div class="acciones">
        <a class="btn primario" href="${url}" download="${a.nombre}">⬇️ Descargar</a>
        ${r.tipo === 'application/pdf' ? html`<a class="btn" href="${url}" target="_blank" rel="noopener">👁️ Abrir</a>` : ''}
        ${a.borrable ? html`<button class="btn peligro" id="quitar-a">🗑️ Quitar</button>` : ''}
        <button class="btn" data-cerrar>Cerrar</button>
      </div>`);
    const q = c.querySelector('#quitar-a');
    if (q) q.onclick = async () => {
      if (!confirm('¿Quitar este archivo?')) return;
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
      <label class="campo"><span>¿Qué pasó?</span><textarea name="texto" rows="4" maxlength="3000" placeholder="Ej. Se entregó la silla de ruedas en su domicilio."></textarea></label>
      <span class="etiqueta">Estado</span>
      <div class="segmento" id="est-a">${Object.entries(ESTADOS).map(([k, x]) => html`<button type="button" data-v="${k}" class="${g.estado === k ? 'sel' : ''}">${x[0]}</button>`)}</div>
      <input type="hidden" name="estado" value="${g.estado}">
      <div id="fa-arch"></div><p></p>
      <button class="btn grande primario bloque">Guardar avance</button><p></p>
      <button type="button" class="btn bloque fantasma" data-cerrar>Cancelar</button>
    </form>`));
  const f = d.querySelector('#fa');
  d.querySelector('#est-a').onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; f.estado.value = b.dataset.v; d.querySelectorAll('#est-a button').forEach((x) => x.classList.toggle('sel', x === b)); };
  const archivos = selectorArchivos(d.querySelector('#fa-arch'));
  f.onsubmit = async (e) => {
    e.preventDefault();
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
    <button class="btn grande primario bloque" id="ok">Guardar</button><p></p><button class="btn bloque fantasma" data-cerrar>Cancelar</button>`));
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
  const txt = [`${tipo(g.tipo)[0]} ${g.titulo}`, `${concepto(g)} · ${ESTADOS[g.estado]?.[0] || ''}`, `Fecha: ${fechaTxt(g.fecha)}`,
    g.beneficiados ? `Personas beneficiadas: ${g.beneficiados}` : '',
    g.municipio || g.localidad ? `Lugar: ${[g.localidad, g.municipio].filter(Boolean).join(', ')}` : '',
    g.descripcion || '', ...(notas || []).map((n) => `• ${fechaTxt(n.fecha)}: ${n.texto}${n.estado ? ' (' + (ESTADOS[n.estado]?.[0] || '') + ')' : ''}`),
    '— Movimiento Independiente del Sombrero 🤠'].filter(Boolean).join('\n');
  try {
    if (navigator.share) await navigator.share({ title: g.titulo, text: txt });
    else { await navigator.clipboard.writeText(txt); toast('Copiado: péguelo en WhatsApp'); }
  } catch { /* canceló */ }
}

// ---------- Quién realizó ----------
async function cargarPersonas() {
  if (!puedeElegir()) return;
  try { const r = await llamar('gPersonas'); ctx.personas = r.lista || []; kvSet('personas', ctx.personas); }
  catch { ctx.personas = (await kvGet('personas')) || []; }
}
function quienOpciones(g = {}) {
  const sel = String(g.gestor_id || ctx.user.id);
  const lista = ctx.personas.length ? ctx.personas.slice() : [{ id: ctx.user.id, nombre: miNombre(), rol: ctx.user.rol }];
  if (!lista.some((p) => String(p.id) === sel) && g.gestor_id) lista.unshift({ id: g.gestor_id, nombre: g.gestor, rol: '' });
  const yo = lista.filter((p) => p.id === ctx.user.id), ges = lista.filter((p) => p.id !== ctx.user.id && p.rol === 'gestor'), otros = lista.filter((p) => p.id !== ctx.user.id && p.rol !== 'gestor');
  const op = (p, extra = '') => html`<option value="${p.id}" ${String(p.id) === sel ? 'selected' : ''}>${p.nombre}${extra}</option>`;
  return html`${yo.map((p) => op(p, ' (yo)'))}${ges.length ? html`<optgroup label="Gestores">${ges.map((p) => op(p))}</optgroup>` : ''}${otros.length ? html`<optgroup label="Responsables">${otros.map((p) => op(p))}</optgroup>` : ''}`;
}

// ---------- Gestores (usuarios que solo entran a esta app) ----------
const sugerirUsuario = (nombre) => {
  const p = nombre.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z\s]/g, '').trim().split(/\s+/).filter(Boolean);
  return p.length ? (p[0] + (p[1] ? '.' + p[1] : '')).slice(0, 30) : '';
};
function credenciales(r, nombre, titulo) {
  const enlace = new URL('./', location.href).href.split('#')[0];
  const txt = `Hola ${nombre || ''} 👋\nYa tienes acceso a la app de Gestiones del MIS 🤠\n\nEntra aquí: ${enlace}\nUsuario: ${r.username}\nContraseña temporal: ${r.password}\n\nAl entrar te pedirá crear tu propia contraseña. Agrégala a tu pantalla de inicio para usarla como app.`;
  const d = dialogo(String(html`<h2>${titulo}</h2>
    <div class="credencial"><div><small>Usuario</small><b>${r.username}</b></div><div><small>Contraseña temporal</small><b>${r.password}</b></div></div>
    <p class="small muted">Mándeselos al gestor. Al entrar, la app le pedirá crear su propia contraseña. Esta contraseña no se vuelve a mostrar.</p>
    <div class="menu-lista">
      <a class="btn primario bloque" href="https://wa.me/?text=${encodeURIComponent(txt)}" target="_blank" rel="noopener">💬 Mandar por WhatsApp</a>
      <button class="btn bloque" id="copiar">📋 Copiar datos</button>
      <button class="btn bloque fantasma" data-cerrar>Listo</button>
    </div>`));
  d.querySelector('#copiar').onclick = async () => { try { await navigator.clipboard.writeText(txt); toast('Copiado'); } catch { toast('No se pudo copiar', 'mal'); } };
}
function dialogoGestor(x, alGuardar) {
  const nuevo = !x;
  x = x || {};
  const d = dialogo(String(html`<h2>${nuevo ? 'Nuevo gestor' : 'Editar gestor'}</h2>
    <form id="fg">
      <label class="campo"><span>Nombre completo *</span><input type="text" name="nombre" maxlength="100" required value="${x.nombre || ''}" placeholder="Ej. Pedro Sánchez Ruiz"></label>
      ${nuevo ? html`<label class="campo"><span>Usuario para entrar *</span><input type="text" name="username" maxlength="40" autocapitalize="none" required placeholder="Ej. pedro.sanchez">
        <span class="ayuda">Solo letras minúsculas, números y punto. Se sugiere solo con el nombre.</span></label>` : html`<p class="small muted">Usuario: <b>${x.usuario}</b></p>`}
      <label class="campo"><span>Teléfono</span><input type="tel" name="telefono" inputmode="tel" maxlength="15" value="${x.telefono || ''}"></label>
      ${ctx.user.rol === 'municipal' ? html`<p class="small muted">Municipio: <b>${ctx.user.municipio}</b></p><input type="hidden" name="municipio" value="">`
        : html`<label class="campo"><span>Municipio donde trabaja (opcional)</span><input type="text" name="municipio" list="lista-mun3" autocomplete="off" value="${x.municipio || ''}"></label>
        <datalist id="lista-mun3">${ctx.municipios.map((m) => html`<option value="${m}">`)}</datalist>`}
      <button class="btn grande primario bloque">${nuevo ? '＋ Crear y dar usuario' : '💾 Guardar'}</button><p></p>
      <button type="button" class="btn bloque fantasma" data-cerrar>Cancelar</button>
    </form>`));
  const f = d.querySelector('#fg');
  let tocado = false;
  if (nuevo) {
    f.username.addEventListener('input', () => { tocado = true; });
    f.nombre.addEventListener('input', () => { if (!tocado) f.username.value = sugerirUsuario(f.nombre.value); });
  }
  f.onsubmit = async (e) => {
    e.preventDefault();
    const b = f.querySelector('button'); b.disabled = true;
    const datos = { nombre: f.nombre.value.trim(), telefono: f.telefono.value.trim(), municipio: f.municipio.value.trim().toUpperCase() };
    try {
      if (nuevo) {
        const r = await llamar('gCrearGestor', { ...datos, username: f.username.value.trim().toLowerCase() });
        d.close(); credenciales(r, datos.nombre, '✅ Gestor creado');
      } else { await llamar('gEditarGestor', { ...datos, id: x.id }); d.close(); toast('Guardado'); }
      cargarPersonas(); alGuardar();
    } catch (err) { toast(err.code === 'OFFLINE' ? 'Para dar usuarios necesita internet' : err.message, 'mal'); b.disabled = false; }
  };
}
async function gestores() {
  const v = marco('gestores', 'Gestores', html`
    <section class="hero hero-chico">
      <div><h1>🙋 Gestores</h1><p>Dé usuario a cada persona que hace gestiones. Así queda registrado exactamente quién hizo cada una. Los gestores solo entran a esta app.</p></div>
      <button class="btn nueva" id="nuevo-g">＋ Dar usuario a un gestor</button>
    </section>
    <div class="titulo-lista"><h2>Usuarios gestores</h2><span class="small muted" id="cuantos-g"></span></div>
    <ul class="rejilla lista-gestores" id="lista-g"><li class="vacio">Cargando…</li></ul>`);
  const cargar = async () => {
    const ul = $('#lista-g'); if (!ul) return;
    try {
      const r = await llamar('gGestores');
      $('#cuantos-g').textContent = `${r.lista.filter((x) => x.activo).length} activos`;
      render(ul, r.lista.length ? html`${r.lista.map((x) => html`<li class="item gestor ${x.activo ? '' : 'inactivo'}">
        <span class="avatar">${(x.nombre || x.usuario).split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase()}</span>
        <span class="cuerpo">
          <b>${x.nombre || x.usuario}</b>
          <span class="meta">@${x.usuario}${x.municipio ? ' · 📍 ' + x.municipio : ''}${x.telefono ? ' · 📞 ' + x.telefono : ''}</span>
          <span class="meta">📋 ${num(x.gestiones)} gestión(es)${x.ultima ? ' · última ' + fechaTxt(x.ultima) : ''} · ${x.ultimo_acceso ? 'entró ' + fechaTxt(x.ultimo_acceso) : 'aún no entra'}</span>
          <span class="pie">${x.activo ? html`<span class="etq ok">Activo</span>` : html`<span class="etq mal">Desactivado</span>`}</span>
          <span class="acciones-g">
            <button class="btn chico" data-ver="${x.id}">📋 Sus gestiones</button>
            <button class="btn chico" data-ed="${x.id}">✏️ Editar</button>
            <button class="btn chico" data-pass="${x.id}">🔑 Nueva contraseña</button>
            <button class="btn chico ${x.activo ? 'peligro' : ''}" data-act="${x.id}">${x.activo ? '⛔ Desactivar' : '✅ Activar'}</button>
          </span>
        </span></li>`)}`
        : html`<li class="vacio"><span class="grande">🙋</span>Aún no hay gestores. Toque <b>“Dar usuario a un gestor”</b>.</li>`);
      const de = (id) => r.lista.find((x) => String(x.id) === String(id));
      ul.querySelectorAll('[data-ver]').forEach((b) => (b.onclick = () => { const x = de(b.dataset.ver); Object.assign(ctx.filtro, { gestor_id: String(x.id), gestor: x.nombre || x.usuario, q: '', estado: '', tipo: '' }); location.hash = '#/'; }));
      ul.querySelectorAll('[data-ed]').forEach((b) => (b.onclick = () => dialogoGestor(de(b.dataset.ed), cargar)));
      ul.querySelectorAll('[data-pass]').forEach((b) => (b.onclick = async () => {
        const x = de(b.dataset.pass);
        if (!confirm(`¿Dar una contraseña nueva a ${x.nombre}? La anterior dejará de servir.`)) return;
        try { const res = await llamar('gResetGestor', { id: x.id }); credenciales(res, x.nombre, '🔑 Contraseña nueva'); cargar(); } catch (e) { toast(e.message, 'mal'); }
      }));
      ul.querySelectorAll('[data-act]').forEach((b) => (b.onclick = async () => {
        const x = de(b.dataset.act);
        if (x.activo && !confirm(`¿Desactivar a ${x.nombre}? Ya no podrá entrar. Sus gestiones se conservan.`)) return;
        try { await llamar('gEditarGestor', { id: x.id, activo: !x.activo }); toast(x.activo ? 'Desactivado' : 'Activado'); cargar(); cargarPersonas(); } catch (e) { toast(e.message, 'mal'); }
      }));
    } catch (e) { render(ul, html`<li class="aviso mal" style="list-style:none">${e.code === 'OFFLINE' ? 'Para ver los gestores necesita internet.' : e.message}</li>`); }
  };
  $('#nuevo-g', v).onclick = () => dialogoGestor(null, cargar);
  cargar();
}

// ---------- Resumen y Excel ----------
async function resumen() {
  const v = marco('resumen', 'Resumen', html`
    <form class="card" id="fr">
      <div class="filtros-pc">
        <label class="campo"><span>Desde</span><input type="date" name="desde"></label>
        <label class="campo"><span>Hasta</span><input type="date" name="hasta"></label>
        <label class="campo"><span>Tipo</span><select name="tipo"><option value="">Todos</option>${Object.entries(TIPOS).map(([k, x]) => html`<option value="${k}">${x[0]} ${x[1]}</option>`)}</select></label>
        <label class="campo"><span>Municipio</span><input type="text" name="municipio" list="lista-mun2" autocomplete="off" placeholder="Todos"></label>
        <div class="campo dos" style="gap:8px"><button class="btn primario">Ver</button><button type="button" class="btn oro" id="excel">⬇️ Excel</button></div>
      </div>
      <datalist id="lista-mun2">${ctx.municipios.map((m) => html`<option value="${m}">`)}</datalist>
      ${puedeElegir() ? html`<label class="campo"><span>🙋 Persona que realizó</span><select name="gestor_id"><option value="">Todas las personas</option>${ctx.personas.map((p) => html`<option value="${p.id}">${p.nombre}${p.rol === 'gestor' ? '' : ' (' + p.rol + ')'}</option>`)}</select></label>
        <label class="permiso" style="margin:0"><input type="checkbox" name="mias"><span>Solo las mías</span></label>` : ''}
    </form>
    <div id="res"><p class="muted">Cargando…</p></div>`);
  const f = $('#fr', v);
  const filtro = () => ({ desde: f.desde.value, hasta: f.hasta.value, tipo: f.tipo.value, municipio: f.municipio.value.trim(), mias: f.mias?.checked ? 1 : '', gestor_id: f.gestor_id?.value || '' });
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
  const tabla = (titulo, filas, nombre, extra) => {
    if (!filas || !filas.length) return '';
    const max = Math.max(...filas.map((x) => x.n), 1);
    return html`<section class="card"><h2>${titulo}</h2><ul class="barras">${filas.map((x) => html`<li><span>${nombre(x.k)}</span><b>${num(x.n)}${extra ? extra(x) : ''}</b>
      <div class="barra"><i style="width:${Math.max(3, Math.round((x.n / max) * 100))}%"></i></div></li>`)}</ul></section>`;
  };
  const mesTxt = (k) => { const [a, m] = String(k || '').split('-'); return a && m ? new Date(Number(a), Number(m) - 1, 15).toLocaleDateString('es-MX', { month: 'long', year: 'numeric' }) : 'Sin fecha'; };
  render($('#res'), html`
    <div class="kpis">
      <div class="kpi"><b>${num(r.total)}</b><span>Apoyos y gestiones</span></div>
      <div class="kpi"><b>${num(r.este_mes)}</b><span>Este mes</span></div>
      <div class="kpi"><b>${num(r.beneficiados)}</b><span>Personas beneficiadas</span></div>
      <div class="kpi"><b>${num(r.archivos)}</b><span>Fotos y documentos</span></div>
    </div>
    <div class="resumen-cols">
      ${tabla('Por tipo de apoyo', r.por_tipo, (k) => `${tipo(k)[0]} ${tipo(k)[1]}`)}
      ${tabla('Lo más entregado', r.por_concepto, (k) => k, (x) => (x.c > x.n ? html` <span class="small muted">(${num(x.c)} pzas.)</span>` : ''))}
      ${tabla('Por estado', r.por_estado, (k) => (ESTADOS[k] || [k])[0])}
      ${tabla('Por mes', r.por_mes, mesTxt)}
      ${tabla('Por municipio', r.por_municipio, (k) => k || 'Sin municipio')}
      ${tabla('🙋 Por persona que la realizó', r.por_persona, (k) => k)}
    </div>`);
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
    const ws = wb.addWorksheet('Apoyos y gestiones', { views: [{ state: 'frozen', ySplit: 1 }] });
    const cols = [['Folio', 8], ['Fecha', 12], ['Título', 40], ['Tipo', 24], ['Concepto', 26], ['Cantidad', 10], ['Estado', 18], ['A quién', 26], ['Teléfono', 13], ['Municipio', 20],
      ['Localidad / colonia', 26], ['Sección', 8], ['Distrito local', 8], ['Dependencia', 28], ['Descripción', 50], ['Beneficiados', 12], ['Seguimiento', 60], ['Fotos/documentos', 10],
      ['Mapa', 30], ['Realizó', 24], ['Registró en la app', 16], ['Registrado el', 20]];
    ws.columns = cols.map(([header, width]) => ({ header, width }));
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF6D0C45' } };
    for (const x of filas) {
      x[3] = tipo(x[3])[1]; x[6] = (ESTADOS[x[6]] || [x[6]])[0];
      const row = ws.addRow(x.map((val) => (typeof val === 'string' && /^[=+\-@]/.test(val) ? "'" + val : val)));
      row.alignment = { vertical: 'top', wrapText: true };
    }
    const buf = await wb.xlsx.writeBuffer();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `apoyos-mis-${hoy()}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast(`Excel listo: ${filas.length} registros`);
  } catch (e) { toast(e.code === 'OFFLINE' ? 'Para descargar el Excel necesita internet' : e.message, 'mal'); }
  b.disabled = false; b.textContent = '⬇️ Excel';
}

// ---------- Arranque ----------
(async function arrancar() {
  await cargarToken();
  ctx.user = await kvGet('user');
  ctx.municipios = (await kvGet('municipios')) || [];
  ctx.personas = (await kvGet('personas')) || [];
  ctx.solo = !!(await kvGet('solo'));
  if (!ctx.user || !(await kvGet('token'))) {
    const s = await sesionDeEstructura(); // aprovecha la sesión de la app de Estructura en este celular
    if (s && s.user) { await setToken(s.token); ctx.user = s.user; await kvSet('user', s.user); } else return pantallaLogin();
  }
  if (navigator.onLine) {
    try { const r = await llamar('me'); ctx.user = r.user; await kvSet('user', r.user); }
    catch (e) { if (e.status === 401) return; }
  }
  siguiente();
})();
