// Pantallas para administrador y responsable de distrito
import { html, raw, render, $, $$, toast, num, pct, sec4, ROL_TXT, rolTxt, fecha, dialogo, barra, esc, MOSTRAR_RC, ROLES_VISIBLES } from './ui.js';
import { api, descargar, imagenAutenticada } from './api.js';
import { claveValida } from './ine.js';

const NOMBRE_PROCESO = { '2024': 'Local 2023-2024', '2025': 'Judicial 2025', '2027': 'Electoral 2026-2027' };
// Elección que se usa por defecto: 2027 en cuanto esté cargada; mientras, 2023-2024
const PREFERIDOS = ['2027', '2024'];
const procesoPreferido = (lista) => PREFERIDOS.find((p) => lista.includes(p)) || lista[lista.length - 1];
const nombreProceso = (p) => NOMBRE_PROCESO[p] || 'Proceso ' + p;
const procesoDe = (c) => c.proceso || (String(c.id || '').match(/^(\d{4})-\d{4}-/) || [])[1] || '2024';
let opcionesCache = null;
async function opciones() {
  if (!opcionesCache) opcionesCache = await api('/catalogo/opciones');
  return opcionesCache;
}
const esAdmin = (ctx) => ctx.user.rol === 'admin';
const veEstado = (ctx) => ['admin', 'estatal'].includes(ctx.user.rol); // ve todo Michoacán (administrador o coordinador estatal)
const eligeDistrito = (ctx) => ['admin', 'estatal', 'federal', 'asp_federal'].includes(ctx.user.rol); // puede filtrar por distrito local
const ROL_TXT_U = { admin: 'Admin', estatal: 'Coordinador estatal', distrito: 'Resp. distrito local', federal: 'Resp. distrito federal', municipal: 'Resp. municipio',
  asp_federal: 'Aspiración dip. federal', asp_local: 'Aspiración dip. local', asp_municipal: 'Aspiración ayuntamiento', capturador: 'Capturador' };
// Aspiraciones: cada una arma su propia estructura de capturadores y solo ve lo que capturan ellos
const ASP = ['asp_federal', 'asp_local', 'asp_municipal'];
const esAsp = (u) => ASP.includes(u.rol);
const ASP_LARGO = { asp_federal: 'Aspiración a la diputación federal', asp_local: 'Aspiración a la diputación local', asp_municipal: 'Aspiración al ayuntamiento (presidencia municipal)' };
const todoEstado = (u) => u.rol === 'capturador' && (u.distrito == null || u.distrito === '') && !u.municipio && !u.distrito_federal;
// Candidatura del capturador: municipio (presidencia municipal), distrito local o distrito federal
const candidatura = (u) => (u.distrito == null || u.distrito === '') ? (u.distrito_federal ? 'federal' : u.municipio ? 'municipio' : 'estado') : 'local';
const CAND_TXT = { municipio: 'Presidencia municipal', local: 'Diputación local', federal: 'Diputación federal', estado: 'Todo el estado' };
const zonaUsuario = (u) => {
  const secs = u.secciones ? ' · Secc. ' + u.secciones : '';
  if (u.rol === 'admin' || u.rol === 'estatal' || todoEstado(u)) return 'Todo el estado';
  if (u.rol === 'federal') return `Distrito federal ${u.distrito_federal}`;
  if (u.rol === 'municipal') return `Todo el municipio · ${u.municipio}`;
  if (u.rol === 'distrito') return `D${u.distrito}`;
  if (u.rol === 'asp_federal') return `Distrito federal ${u.distrito_federal}`;
  if (u.rol === 'asp_local') return `Distrito local ${u.distrito}`;
  if (u.rol === 'asp_municipal') return `Municipio · ${u.municipio}`;
  const c = candidatura(u);
  if (c === 'federal') return `${CAND_TXT.federal} · DF ${u.distrito_federal}${secs}`;
  if (c === 'municipio') return `${CAND_TXT.municipio} · ${u.municipio}${secs}`;
  return `${CAND_TXT.local} · D${u.distrito}${u.municipio ? ' · ' + u.municipio : ''}${secs}`;
};

function selectDistrito(op, valor, id = 'f-dist', todos = 'Todos los distritos locales') {
  return html`<select id="${id}"><option value="">${todos}</option>${op.distritos.map((d) => html`<option value="${d.distrito}" ${String(valor) === String(d.distrito) ? 'selected' : ''}>Distrito local ${d.distrito} · ${d.nombre}</option>`)}</select>`;
}
function selectMunicipio(op, distrito, valor, id = 'f-mun', todos = 'Todos los municipios') {
  const lista = op.municipios.filter((m) => !distrito || String(m.distrito) === String(distrito));
  const unicos = [...new Set(lista.map((m) => m.municipio))].sort();
  return html`<select id="${id}"><option value="">${todos}</option>${unicos.map((m) => html`<option ${m === valor ? 'selected' : ''}>${m}</option>`)}</select>`;
}
const qs = (o) => Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

// ================= PANEL =================
const estadoPanel = { distrito: '', municipio: '', tab: 'distritos', buscar: '', soloFaltan: false, proceso: '2024', federal: '' };

export async function vistaPanel(el, ctx) {
  const st = estadoPanel;
  if (ctx.user.rol === 'distrito' || ctx.user.rol === 'asp_local') st.distrito = ctx.user.distrito;
  let op;
  try { op = await opciones(); } catch (e) { return render(el, html`<div class="aviso mal">${e.message}</div>`); }
  const procs = (op.resumen.procesos || []).map((p) => p.proceso);
  if (procs.length && (!st.procesoElegido || !procs.includes(st.proceso))) st.proceso = procesoPreferido(procs);
  if (!op.resumen.casillas) {
    return render(el, html`<div class="aviso ambar">El catálogo de casillas está vacío. ${esAdmin(ctx) ? raw('<a href="#/catalogo">Cárguelo aquí</a>.') : 'Pida al administrador que lo cargue.'}</div>`);
  }

  const tabs = [['distritos', 'Distritos locales'], ['federales', 'Distritos federales'], ['municipios', 'Municipios'], ['secciones', 'Secciones'], ['capturadores', 'Capturadores']]
    .filter(([k]) => veEstado(ctx) || (['municipal', 'asp_municipal'].includes(ctx.user.rol) ? ['secciones', 'capturadores'].includes(k)
      : ['federal', 'asp_federal'].includes(ctx.user.rol) ? k !== 'federales' : k !== 'distritos'));
  if (!tabs.some(([k]) => k === st.tab)) st.tab = tabs[0][0];

  render(el, html`
    <div class="fila" style="margin-bottom:12px">
      <h1 class="crece" style="margin:0">Panel</h1>
      <button class="btn chico" id="exp-csv">⬇ CSV</button>
      <button class="btn chico" id="exp-xlsx">⬇ Excel</button>
    </div>
    <div class="fila" style="margin-bottom:12px">
      ${eligeDistrito(ctx) ? html`<div class="crece">${selectDistrito(op, st.distrito)}</div>` : ''}
      <div class="crece">${selectMunicipio(op, st.distrito, st.municipio)}</div>
      ${(op.federales || []).length > 1 ? html`<div class="crece"><select id="f-fed"><option value="">Todos los distritos federales</option>${op.federales.map((x) => html`<option value="${x.distrito_federal}" ${String(st.federal) === String(x.distrito_federal) ? 'selected' : ''}>Federal ${x.distrito_federal} · ${x.nombre}</option>`)}</select></div>` : ''}
      ${MOSTRAR_RC && (op.resumen.procesos || []).length > 1 ? html`<div class="crece"><select id="f-proc">${op.resumen.procesos.map((p) => html`<option value="${p.proceso}" ${st.proceso === p.proceso ? 'selected' : ''}>Casillas: ${p.nombre}</option>`)}</select></div>` : ''}
    </div>
    <div id="kpis" class="kpis"><div class="kpi hero"><div class="l">Cargando…</div></div></div>
    <div class="pestanas" role="tablist">${tabs.map(([k, t]) => html`<button role="tab" class="${st.tab === k ? 'sel' : ''}" data-tab="${k}">${t}</button>`)}</div>
    <div id="tabla"></div>`);

  const fd = $('#f-dist', el);
  if (fd) fd.onchange = () => { st.distrito = fd.value; st.municipio = ''; vistaPanel(el, ctx); };
  $('#f-mun', el).onchange = (e) => { st.municipio = e.target.value; if (st.municipio && st.tab === 'municipios') st.tab = 'secciones'; vistaPanel(el, ctx); };
  $$('[data-tab]', el).forEach((b) => (b.onclick = () => { st.tab = b.dataset.tab; vistaPanel(el, ctx); }));
  const ff = $('#f-fed', el);
  if (ff) ff.onchange = () => { st.federal = ff.value; vistaPanel(el, ctx); };
  const fp = $('#f-proc', el);
  if (fp) fp.onchange = () => { st.proceso = fp.value; st.procesoElegido = true; vistaPanel(el, ctx); };
  const filtrosExp = () => qs({ distrito: eligeDistrito(ctx) ? st.distrito : '', municipio: st.municipio, federal: veEstado(ctx) ? st.federal : '' });
  $('#exp-csv', el).onclick = () => descargar('/exportar?formato=csv&' + filtrosExp(), 'registros.csv').catch((e) => toast(e.message, 'mal'));
  $('#exp-xlsx', el).onclick = () => descargar('/exportar?formato=xlsx&' + filtrosExp(), 'registros.xlsx').catch((e) => toast(e.message, 'mal'));

  const f = qs({ distrito: eligeDistrito(ctx) ? st.distrito : '', municipio: st.municipio, proceso: st.proceso, federal: veEstado(ctx) ? st.federal : '' });
  try {
    const r = await api('/panel/resumen?' + f);
    if (!el.isConnected || !$('#kpis', el)) return; // ya se cambió de pantalla
    const cob = pct(r.con_rc, r.casillas);
    render($('#kpis', el), !MOSTRAR_RC ? html`
      ${esAsp(ctx.user) ? html`<div class="aviso info" style="grid-column:1/-1">Aquí ve solo lo que captura <b>su estructura</b> (los capturadores que usted dio de alta).</div>` : ''}
      <div class="kpi hero"><div class="v">${num(r.registros)}</div><div class="l">Ciudadanos registrados</div></div>
      <div class="kpi"><div class="v">${num(r.hoy)}</div><div class="l">Registros hoy</div></div>
      <div class="kpi"><div class="v">${num(r.firma)}</div><div class="l">Firma</div></div>
      <div class="kpi"><div class="v">${num(r.apoyo)}</div><div class="l">Apoyo</div></div>
      <div class="kpi"><div class="v">${num(r.capturadores)}</div><div class="l">Capturadores activos</div></div>
      ${r.uso ? usoServidor(r) : ''}` : html`
      <div class="kpi hero">
        <div class="fila"><div class="crece"><div class="v">${num(r.con_rc)} <span class="muted" style="font-size:1.1rem;font-weight:500">de ${num(r.casillas)} casillas con RC${(op.resumen.procesos || []).length > 1 ? ' · ' + nombreProceso(st.proceso) : ''}</span></div>
        <div class="l">Faltan <b>${num(r.faltan)}</b> casillas · ${num(r.completas)} con propietario y suplente</div></div>
        <div style="font-size:1.6rem;font-weight:700">${cob}%</div></div>
        <div class="barra" style="height:14px;margin-top:10px"><i style="width:${cob}%"></i></div>
      </div>
      <div class="kpi"><div class="v">${num(r.registros)}</div><div class="l">Personas registradas</div></div>
      <div class="kpi"><div class="v">${num(r.hoy)}</div><div class="l">Registros hoy</div></div>
      <div class="kpi"><div class="v">${num(r.rc)}</div><div class="l">RC</div></div>
      <div class="kpi"><div class="v">${num(r.rg)}</div><div class="l">RG</div></div>
      <div class="kpi"><div class="v">${num(r.firma + r.apoyo)}</div><div class="l">Firma / apoyo</div></div>
      <div class="kpi"><div class="v">${num(r.capturadores)}</div><div class="l">Capturadores activos</div></div>
      ${r.uso ? usoServidor(r) : ''}`);
  } catch (e) { if ($('#kpis', el)) render($('#kpis', el), html`<div class="aviso mal">${e.message}</div>`); }

  const t = $('#tabla', el);
  if (!el.isConnected || !t) return;
  render(t, html`<p class="muted">Cargando…</p>`);
  try {
    if (st.tab === 'capturadores') return tablaCapturadores(t, await api('/panel/capturadores?' + qs({ distrito: eligeDistrito(ctx) ? st.distrito : '', federal: veEstado(ctx) ? st.federal : '' })));
    const datos = await api(`/panel/${st.tab}?` + f);
    if (!t.isConnected) return;
    tablaCobertura(t, datos, st, (fila) => {
      if (st.tab === 'distritos') { st.distrito = fila.distrito; st.tab = 'municipios'; vistaPanel(el, ctx); }
      else if (st.tab === 'federales') { st.federal = fila.distrito_federal || ''; st.tab = 'municipios'; vistaPanel(el, ctx); }
      else if (st.tab === 'municipios') { st.municipio = fila.municipio; st.distrito = eligeDistrito(ctx) ? fila.distrito : st.distrito; st.tab = 'secciones'; vistaPanel(el, ctx); }
      else if (MOSTRAR_RC) dialogoCasillas(fila, st.proceso);
    });
  } catch (e) { render(t, html`<div class="aviso mal">${e.message}</div>`); }
}

// Solo el administrador: cuánto se ha usado hoy del plan gratis de Cloudflare (se reinicia a las 6:00 p. m. de Michoacán)
function usoServidor(r) {
  const u = r.uso, max = Math.max(u.pct_escrituras, u.pct_peticiones, u.pct_lecturas);
  const tono = max >= 85 ? 'mal' : max >= 60 ? 'ambar' : '';
  const linea = (t, p) => html`<div class="small">${t}: <b>${p}%</b></div><div class="barra" style="height:8px;margin:2px 0 6px"><i style="width:${p}%"></i></div>`;
  return html`<div class="kpi" style="grid-column:1/-1">
    <div class="l" style="margin-bottom:6px"><b>Uso de hoy del servidor (plan gratis)</b>${r.pendientes_google ? html` · ${num(r.pendientes_google)} pendientes de pasar a Google` : ''}</div>
    ${linea('Escrituras', u.pct_escrituras)}${linea('Peticiones', u.pct_peticiones)}${linea('Lecturas', u.pct_lecturas)}
    ${tono ? html`<div class="aviso ${tono}" style="margin-top:6px">${max >= 85 ? 'Casi se llega al límite de hoy. Si se pasa, los celulares guardan lo capturado y lo envían solos cuando se reinicie (6:00 p. m.). Conviene contratar el plan de $5 dólares al mes.' : 'Hoy va alto el uso. Si esto se repite seguido, conviene contratar el plan de $5 dólares al mes.'}</div>` : ''}
  </div>`;
}

function tablaCobertura(t, datos, st, onClick) {
  const nivel = st.tab;
  const pintar = () => {
    let filas = datos;
    if (st.buscar) {
      const b = st.buscar.toUpperCase();
      filas = filas.filter((x) => String(x.seccion ?? '').padStart(4, '0').includes(b) || (x.municipio || '').includes(b) || (x.nombre || '').includes(b) || String(x.distrito) === b);
    }
    if (st.soloFaltan && MOSTRAR_RC) filas = filas.filter((x) => x.faltan > 0);
    const tot = filas.reduce((a, x) => ({ c: a.c + x.casillas, r: a.r + x.con_rc, g: a.g + x.registros, f: a.f + (x.firma || 0), a: a.a + (x.apoyo || 0), h: a.h + (x.hoy || 0) }), { c: 0, r: 0, g: 0, f: 0, a: 0, h: 0 });
    render($('#cuerpo', t), html`
      <div class="tabla-wrap"><table>
        <thead><tr>
          ${nivel === 'distritos' ? html`<th>Distrito local</th>` : ''}
          ${nivel === 'federales' ? html`<th>Distrito federal</th>` : ''}
          ${nivel !== 'distritos' && nivel !== 'federales' ? html`<th>Municipio</th>` : ''}
          ${nivel === 'secciones' ? html`<th>Sección</th>` : ''}
          ${MOSTRAR_RC ? html`<th class="num">Casillas</th><th class="num">Con RC</th><th class="num">Faltan</th><th style="min-width:110px">Avance</th>
          <th class="num">Registros</th><th class="num">RC</th><th class="num">RG</th>`
          : html`<th class="num">Ciudadanos</th><th class="num">Firma</th><th class="num">Apoyo</th><th class="num">Hoy</th>`}
        </tr></thead>
        <tbody>${filas.map((x, i) => html`<tr class="click" data-i="${datos.indexOf(x)}">
          ${nivel === 'distritos' ? html`<td><b>${x.distrito}</b> ${x.nombre}</td>` : ''}
          ${nivel === 'federales' ? html`<td>${x.distrito_federal ? html`<b>${x.distrito_federal}</b> ${x.nombre_federal}` : 'Sin dato'}</td>` : ''}
          ${nivel !== 'distritos' && nivel !== 'federales' ? html`<td>${x.municipio}${nivel === 'municipios' ? html` <span class="muted small">D${x.distrito}</span>` : ''}</td>` : ''}
          ${nivel === 'secciones' ? html`<td><b>${sec4(x.seccion)}</b></td>` : ''}
          ${MOSTRAR_RC ? html`<td class="num">${num(x.casillas)}</td><td class="num">${num(x.con_rc)}</td>
          <td class="num">${x.faltan ? html`<b>${num(x.faltan)}</b>` : html`<span class="etq ok">✓ 0</span>`}</td>
          <td><div class="fila" style="gap:6px;flex-wrap:nowrap">${barra(x.con_rc, x.casillas)}<span class="small muted">${pct(x.con_rc, x.casillas)}%</span></div></td>
          <td class="num">${num(x.registros)}</td><td class="num">${num(x.rc)}</td><td class="num">${num(x.rg)}</td>`
          : html`<td class="num"><b>${num(x.registros)}</b></td><td class="num">${num(x.firma)}</td><td class="num">${num(x.apoyo)}</td><td class="num">${num(x.hoy)}</td>`}
        </tr>`)}</tbody>
        <tfoot><tr><td colspan="${nivel === 'secciones' ? 2 : 1}"><b>Total (${num(filas.length)})</b></td>
          ${MOSTRAR_RC ? html`<td class="num"><b>${num(tot.c)}</b></td><td class="num"><b>${num(tot.r)}</b></td><td class="num"><b>${num(tot.c - tot.r)}</b></td>
          <td><span class="small muted">${pct(tot.r, tot.c)}%</span></td><td class="num"><b>${num(tot.g)}</b></td><td colspan="3"></td>`
          : html`<td class="num"><b>${num(tot.g)}</b></td><td class="num"><b>${num(tot.f)}</b></td><td class="num"><b>${num(tot.a)}</b></td><td class="num"><b>${num(tot.h)}</b></td>`}</tr></tfoot>
      </table></div>
      <p class="small muted">${nivel === 'secciones' ? (MOSTRAR_RC ? 'Toque una sección para ver sus casillas.' : '') : 'Toque una fila para ver el detalle.'}</p>`);
    $$('tr[data-i]', t).forEach((tr) => (tr.onclick = () => onClick(datos[tr.dataset.i])));
  };
  render(t, html`<div class="fila" style="margin-bottom:10px">
      <input type="search" class="crece" id="buscar" placeholder="Buscar ${nivel === 'secciones' ? 'sección o municipio' : 'municipio'}…" value="${st.buscar}" style="flex:1">
      ${MOSTRAR_RC ? html`<label class="fila small" style="gap:6px"><input type="checkbox" id="faltan" ${st.soloFaltan ? 'checked' : ''} style="width:22px;height:22px"> Solo con faltantes</label>` : ''}
    </div><div id="cuerpo"></div>`);
  $('#buscar', t).oninput = (e) => { st.buscar = e.target.value.trim(); pintar(); };
  const fl = $('#faltan', t); if (fl) fl.onchange = (e) => { st.soloFaltan = e.target.checked; pintar(); };
  pintar();
}

async function dialogoCasillas(fila, proceso) {
  const d = dialogo(String(html`<h2>Sección ${sec4(fila.seccion)} · ${fila.municipio}</h2><div id="dc">Cargando…</div>
    <p></p><button class="btn bloque" data-cerrar>Cerrar</button>`));
  try {
    const cas = await api('/panel/casillas?' + qs({ seccion: fila.seccion, distrito: fila.distrito, proceso }));
    render($('#dc', d), html`<ul class="lista-reg">${cas.map((c) => html`<li><div class="crece"><b>${c.tipo}</b> <span class="small muted">${c.ubicacion}</span><br><span class="small muted">${c.domicilio}</span></div>
      <span>${c.propietarios ? html`<span class="etq ok">Prop. ${c.propietarios}</span>` : html`<span class="etq mal">Sin RC</span>`} ${c.suplentes ? html`<span class="etq">Supl. ${c.suplentes}</span>` : ''}</span></li>`)}</ul>`);
  } catch (e) { render($('#dc', d), html`<div class="aviso mal">${e.message}</div>`); }
}

function tablaCapturadores(t, rows) {
  render(t, html`<div class="tabla-wrap"><table>
    <thead><tr><th>Nombre</th><th>Usuario</th><th>Zona</th><th class="num">Hoy</th><th class="num">Registros</th>${MOSTRAR_RC ? html`<th class="num">RC</th>` : ''}<th>Último</th></tr></thead>
    <tbody>${rows.map((r) => html`<tr>
      <td>${r.nombre || '—'} ${r.activo ? '' : html`<span class="etq mal">Inactivo</span>`} ${r.rol === 'distrito' || r.rol === 'federal' ? html`<span class="etq">Resp.</span>` : ''}</td>
      <td class="muted">${r.username}</td><td class="small">${zonaUsuario(r)}</td>
      <td class="num">${num(r.hoy)}</td><td class="num"><b>${num(r.registros)}</b></td>${MOSTRAR_RC ? html`<td class="num">${num(r.rc)}</td>` : ''}
      <td class="small muted">${r.ultimo ? fecha(r.ultimo) : 'nunca'}</td></tr>`)}</tbody>
  </table></div>
  <p class="small muted">${num(rows.length)} usuarios · ${num(rows.reduce((a, r) => a + r.registros, 0))} registros en total.</p>`);
}

// ================= REGISTROS =================
const estadoReg = { distrito: '', rol: '', seccion: '', clave: '', page: 1 };

export async function vistaRegistros(el, ctx) {
  const st = estadoReg;
  const op = await opciones().catch(() => ({ distritos: [], municipios: [] }));
  render(el, html`
    <div class="fila" style="margin-bottom:12px"><h1 class="crece" style="margin:0">Registros</h1>
      <button class="btn chico" id="exp-csv">⬇ CSV</button><button class="btn chico" id="exp-xlsx">⬇ Excel</button></div>
    <div class="tarjeta" style="padding:12px">
      <div class="fila">
        ${eligeDistrito(ctx) ? html`<div class="crece" style="min-width:180px">${selectDistrito(op, st.distrito)}</div>` : ''}
        <select id="f-rol" class="crece" style="min-width:120px;flex:1"><option value="">Todos los roles</option>${ROLES_VISIBLES.map((k) => html`<option value="${k}" ${st.rol === k ? 'selected' : ''}>${ROL_TXT[k]}</option>`)}${MOSTRAR_RC ? html`<option value="RCsin" ${st.rol === 'RCsin' ? 'selected' : ''}>RC sin casilla</option>` : ''}</select>
        <input type="tel" inputmode="numeric" id="f-sec" placeholder="Sección" maxlength="4" value="${st.seccion}" style="max-width:120px">
        <input type="search" id="f-clave" class="mono" placeholder="Buscar clave de elector" maxlength="18" value="${st.clave}" style="flex:2;min-width:200px">
        <button class="btn primario" id="buscar">Buscar</button>
      </div>
    </div>
    <div id="lista"><p class="muted">Cargando…</p></div>`);
  const leer = () => {
    const fd = $('#f-dist', el);
    st.distrito = fd ? fd.value : ''; st.rol = $('#f-rol', el).value; st.seccion = $('#f-sec', el).value.replace(/\D/g, '');
    st.clave = $('#f-clave', el).value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  };
  const filtros = () => qs({ distrito: st.distrito, rol: st.rol, seccion: st.seccion, clave: st.clave });
  $('#buscar', el).onclick = () => { leer(); st.page = 1; cargar(); };
  $('#f-clave', el).onkeydown = (e) => { if (e.key === 'Enter') $('#buscar', el).click(); };
  $('#exp-csv', el).onclick = () => { leer(); descargar('/exportar?formato=csv&' + filtros(), 'registros.csv').catch((e) => toast(e.message, 'mal')); };
  $('#exp-xlsx', el).onclick = () => { leer(); descargar('/exportar?formato=xlsx&' + filtros(), 'registros.xlsx').catch((e) => toast(e.message, 'mal')); };

  async function cargar() {
    const L = $('#lista', el);
    try {
      const r = await api(`/registros?limit=50&page=${st.page}&` + filtros());
      const paginas = Math.max(1, Math.ceil(r.total / r.limit));
      render(L, html`
        <p class="muted small">${num(r.total)} registros${r.total ? ` · página ${st.page} de ${paginas}` : ''}</p>
        ${r.registros.length ? html`<div class="tabla-wrap"><table>
          <thead><tr><th>Folio</th><th>Nombre</th><th>Clave de elector</th><th>Secc.</th>${MOSTRAR_RC ? html`<th>Casilla</th>` : ''}<th>Rol</th><th>Capturador</th><th>Fecha</th></tr></thead>
          <tbody>${r.registros.map((x, i) => html`<tr class="click" data-i="${i}">
            <td class="muted">${x.folio}</td><td><b>${x.nombre} ${x.paterno} ${x.materno}</b></td><td class="mono small">${x.clave}</td>
            <td>${sec4(x.seccion)}</td>${MOSTRAR_RC ? html`<td>${x.casilla_tipo || '—'}</td>` : ''}
            <td><span class="etq">${rolTxt(x.rol)}</span> ${x.calidad ? html`<span class="small muted">${x.calidad}</span>` : ''}</td>
            <td class="small">${x.capturador}</td><td class="small muted">${fecha(x.created_at)}</td></tr>`)}</tbody></table></div>
          <div class="fila" style="margin-top:10px;justify-content:center">
            <button class="btn chico" id="ant" ${st.page <= 1 ? 'disabled' : ''}>← Anterior</button>
            <button class="btn chico" id="sig" ${st.page >= paginas ? 'disabled' : ''}>Siguiente →</button></div>`
          : html`<div class="tarjeta centro muted">No hay registros con esos filtros.</div>`}`);
      $$('tr[data-i]', L).forEach((tr) => (tr.onclick = () => detalleRegistro(r.registros[tr.dataset.i], ctx, cargar)));
      const a = $('#ant', L), s = $('#sig', L);
      if (a) a.onclick = () => { st.page--; cargar(); };
      if (s) s.onclick = () => { st.page++; cargar(); };
    } catch (e) { render(L, html`<div class="aviso mal">${e.message}</div>`); }
  }
  cargar();
}

function detalleRegistro(x, ctx, recargar) {
  const cas = ctx.casillas.filter((c) => c.seccion === x.seccion);
  const d = dialogo(String(html`
    <h2>${x.nombre} ${x.paterno} ${x.materno}</h2>
    <p class="mono">${x.clave}</p>
    <p class="small muted">CURP: ${x.curp || '—'}<br>Domicilio: ${x.domicilio || '—'}<br>Sección ${sec4(x.seccion)} · ${x.municipio} · Distrito local ${x.distrito}${x.distrito_federal ? ' · Distrito federal ' + x.distrito_federal + ' ' + x.distrito_federal_nombre : ''}<br>
      Capturó: ${x.capturador} · ${fecha(x.capturado_at)}</p>
    ${x.tiene_fotos ? html`<div class="fotos-dlg" id="fotos"><button class="btn" id="ver-fotos">Ver fotos de la INE</button></div>` : html`<p class="small muted">Sin fotos</p>`}
    ${esAdmin(ctx) && x.carpeta ? html`<p><a class="btn chico" href="${x.carpeta}" target="_blank" rel="noopener">📁 Abrir expediente en Google Drive</a></p>` : ''}
    <hr style="border:0;border-top:1px solid var(--borde);margin:16px 0">
    <label class="campo"><span>Rol</span><select id="e-rol">${Object.entries(ROL_TXT).filter(([k]) => ROLES_VISIBLES.includes(k) || x.rol === k).map(([k, v]) => html`<option value="${k}" ${x.rol === k ? 'selected' : ''}>${v}</option>`)}</select></label>
    <div ${MOSTRAR_RC || ['RC', 'RG'].includes(x.rol) ? '' : 'hidden'}>
    <label class="campo"><span>Propietario / suplente</span><select id="e-cal"><option value="">—</option>
      <option value="propietario" ${x.calidad === 'propietario' ? 'selected' : ''}>Propietario</option><option value="suplente" ${x.calidad === 'suplente' ? 'selected' : ''}>Suplente</option></select></label>
    <label class="campo"><span>Casilla</span><select id="e-cas"><option value="">Sin casilla</option>${cas.map((c) => html`<option value="${c.id}" ${x.casilla_id === c.id ? 'selected' : ''}>${sec4(c.seccion)} ${c.tipo} · ${nombreProceso(procesoDe(c))} · ${c.ubicacion}</option>`)}</select></label>
    </div>
    <label class="campo"><span>Teléfono</span><input type="tel" id="e-tel" value="${x.telefono || ''}"></label>
    <div class="acciones-pie"><button class="btn" id="cerrar">Cerrar</button><button class="btn primario" id="guardar">Guardar cambios</button></div>
    ${esAdmin(ctx) ? html`<p></p><button class="btn bloque peligro" id="borrar">Borrar registro</button>` : ''}`));
  $('#cerrar', d).onclick = () => d.close();
  const vf = $('#ver-fotos', d);
  if (vf) vf.onclick = async () => {
    vf.disabled = true;
    try {
      const urls = await Promise.all(['frente', 'reverso'].map((l) => imagenAutenticada(`/registros/${x.id}/foto/${l}`).catch(() => null)));
      render($('#fotos', d), raw(urls.filter(Boolean).map((u) => `<img src="${esc(u)}" alt="INE">`).join('')));
      d.addEventListener('close', () => urls.forEach((u) => u && URL.revokeObjectURL(u)));
    } catch (e) { toast(e.message, 'mal'); }
  };
  $('#guardar', d).onclick = async () => {
    try {
      await api('/registros/' + x.id, { method: 'PATCH', body: {
        rol: $('#e-rol', d).value, calidad: $('#e-cal', d).value || null,
        casilla_id: $('#e-cas', d).value || null, telefono: $('#e-tel', d).value } });
      toast('Guardado'); d.close(); recargar();
    } catch (e) { toast(e.message, 'mal'); }
  };
  const b = $('#borrar', d);
  if (b) b.onclick = async () => {
    if (!confirm('¿Borrar definitivamente este registro y sus fotos?')) return;
    try { await api('/registros/' + x.id, { method: 'DELETE' }); toast('Registro borrado'); d.close(); recargar(); }
    catch (e) { toast(e.message, 'mal'); }
  };
}

// ================= USUARIOS =================
const estadoUsuarios = { federal: '', rol: '' };
export async function vistaUsuarios(el, ctx) {
  const op = await opciones().catch(() => ({ distritos: [], municipios: [], federales: [] }));
  const st = estadoUsuarios;
  const nomFed = new Map((op.federales || []).map((x) => [x.distrito_federal, x.nombre]));
  render(el, html`
    <div class="fila" style="margin-bottom:12px"><h1 class="crece" style="margin:0;min-width:max-content">Usuarios</h1>
      <button class="btn primario" id="nuevo">+ Nuevo</button><button class="btn" id="importar">⬆ Importar CSV</button></div>
    <div class="fila" style="margin-bottom:12px">
      <input type="search" id="buscar" class="crece" placeholder="Buscar por nombre, usuario, municipio, estructura o clave…" style="flex:2;min-width:220px">
      <select id="f-rol" style="flex:1;min-width:160px"><option value="">Todos los roles</option>${Object.entries(ROL_TXT_U).filter(([k]) => esAdmin(ctx) || k === 'capturador' || (ctx.user.rol === 'federal' && ASP.includes(k))).map(([k, v]) => html`<option value="${k}" ${st.rol === k ? 'selected' : ''}>${v}</option>`)}</select>
    </div>
    ${esAsp(ctx.user) ? html`<div class="aviso info" style="margin-bottom:12px">Aquí da de alta a <b>su estructura</b>: sus capturadores. Todos capturan en ${zonaUsuario(ctx.user)} y usted solo ve lo que ellos registran.</div>` : ''}
    <div id="porfed"></div>
    <div id="lista"><p class="muted">Cargando…</p></div>`);
  let usuarios = [];
  const pintar = () => {
    const b = $('#buscar', el).value.trim().toUpperCase();
    st.rol = $('#f-rol', el).value;
    const base = usuarios.filter((u) => (!b || `${u.nombre} ${u.username} ${u.municipio || ''} D${u.distrito} ${u.clave || ''} ${u.estructura || ''}`.toUpperCase().includes(b)) && (!st.rol || u.rol === st.rol));
    // Conteo de capturadores por distrito federal (botones que filtran)
    const cuenta = new Map();
    base.filter((u) => u.rol === 'capturador').forEach((u) => (u.federales || []).forEach((f) => cuenta.set(f, (cuenta.get(f) || 0) + 1)));
    const feds = [...cuenta.keys()].sort((x, y) => x - y);
    render($('#porfed', el), feds.length ? html`<div class="tarjeta" style="padding:12px">
      <div class="small muted" style="margin-bottom:8px">Capturadores por distrito federal (toque uno para ver solo esos):</div>
      <div class="pestanas" style="margin:0">
        <button class="${!st.federal ? 'sel' : ''}" data-fed="">Todos</button>
        ${feds.map((f) => html`<button class="${String(st.federal) === String(f) ? 'sel' : ''}" data-fed="${f}">DF ${f}${nomFed.get(f) ? ' · ' + nomFed.get(f) : ''} (${cuenta.get(f)})</button>`)}
      </div></div>` : '');
    const filas = base.filter((u) => !st.federal || (u.federales || []).includes(Number(st.federal)))
      .sort((x, y) => ((x.federales || [99])[0] - (y.federales || [99])[0]) || String(x.nombre).localeCompare(String(y.nombre)));
    render($('#lista', el), html`<div class="tabla-wrap"><table>
      <thead><tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th>Distrito federal</th><th>Zona asignada</th><th>Último acceso</th><th></th></tr></thead>
      <tbody>${filas.map((u) => html`<tr>
        <td>${u.nombre || '—'} ${u.activo ? '' : html`<span class="etq mal">Inactivo</span>`}</td><td class="muted">${u.username}</td>
        <td><span class="etq">${ROL_TXT_U[u.rol] || u.rol}</span></td>
        <td class="small">${u.rol === 'admin' || u.rol === 'estatal' || todoEstado(u) ? 'Todos' : (u.federales || []).length ? (u.federales || []).map((f) => 'DF ' + f).join(', ') : '—'}</td>
        <td class="small">${zonaUsuario(u)}${u.estructura ? html`<br><span class="etq">Estructura de ${u.estructura}</span>` : ''}</td>
        <td class="small muted">${u.last_login ? fecha(u.last_login) : 'nunca'}</td>
        <td><button class="btn chico" data-edit="${u.id}">Editar</button></td></tr>`)}</tbody></table></div>
      <p class="small muted">${num(filas.length)} de ${num(usuarios.length)} usuarios${st.federal ? ` · Distrito federal ${st.federal}` : ''}</p>`);
    $$('[data-fed]', el).forEach((x) => (x.onclick = () => { st.federal = x.dataset.fed; pintar(); }));
    $$('[data-edit]', el).forEach((x) => (x.onclick = () => formUsuario(op, ctx, usuarios.find((u) => u.id === Number(x.dataset.edit)), cargar)));
  };
  async function cargar() {
    try { usuarios = await api('/usuarios'); pintar(); }
    catch (e) { render($('#lista', el), html`<div class="aviso mal">${e.message}</div>`); }
  }
  $('#buscar', el).oninput = pintar;
  $('#f-rol', el).onchange = pintar;
  $('#nuevo', el).onclick = () => formUsuario(op, ctx, null, cargar);
  $('#importar', el).onclick = () => importarUsuarios(ctx, cargar);
  cargar();
}

function mostrarCredenciales(lista) {
  const txt = lista.map((c) => `Usuario: ${c.username}\nContraseña: ${c.password}`).join('\n\n');
  const d = dialogo(String(html`<h2>Credenciales</h2>
    <div class="aviso ambar">Copie o descargue estas contraseñas <b>ahora</b>; no se vuelven a mostrar. Entréguelas a cada persona en privado. Al entrar se les pedirá cambiarla.</div>
    <pre style="white-space:pre-wrap;background:var(--fondo);padding:12px;border-radius:10px;max-height:40vh;overflow:auto">${txt}</pre>
    <div class="acciones-pie"><button class="btn" id="copiar">Copiar</button><button class="btn" id="csv">⬇ CSV</button><button class="btn primario" id="ok">Listo</button></div>`));
  $('#copiar', d).onclick = () => navigator.clipboard.writeText(txt).then(() => toast('Copiado'), () => toast('No se pudo copiar', 'mal'));
  $('#csv', d).onclick = () => {
    const csv = '﻿usuario,nombre,contraseña\r\n' + lista.map((c) => [c.username, c.nombre || '', c.password].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'credenciales.csv'; a.click();
  };
  $('#ok', d).onclick = () => d.close();
}

// ¿Para qué candidatura captura? (capturadores que crea el administrador o el coordinador estatal)
function selectCandidatura(valor) {
  const o = (v, t) => html`<option value="${v}" ${valor === v ? 'selected' : ''}>${t}</option>`;
  return html`<select id="u-cand"><option value="">Seleccione…</option>
    ${o('municipio', 'Presidencia municipal · un municipio')}${o('local', 'Diputación local · un distrito local')}${o('federal', 'Diputación federal · un distrito federal')}${o('estado', '★ Todo el estado de Michoacán')}</select>`;
}
function selectFederal(op, valor) {
  return html`<select id="u-df"><option value="">Seleccione…</option>${(op.federales || []).map((x) => html`<option value="${x.distrito_federal}" ${String(valor) === String(x.distrito_federal) ? 'selected' : ''}>Distrito federal ${x.distrito_federal} · ${x.nombre}</option>`)}</select>`;
}

// Lee la INE con la cámara (mismo lector que la captura) y llena nombre, clave de elector y, si está vacío, el usuario
async function leerINEUsuario(d, nuevo, revisarClave) {
  const btn = $('#u-leer-ine', d), est = $('#u-ine-estado', d), inp = $('#u-ine-foto', d);
  const estado = (txt, cls = '') => { est.className = 'ayuda ' + cls; est.textContent = txt; };
  const [{ abrirCamara, camaraDisponible }, { leerImagen, comprimir }, { parseINE, nombreCompleto }, { llamar }] =
    await Promise.all([import('./camara.js'), import('./ocr.js'), import('./ine.js'), import('./api.js')]);
  const porArchivo = () => new Promise((res) => {
    inp.value = '';
    inp.onchange = () => res(inp.files[0] || null);
    inp.oncancel = () => res(null);
    inp.click();
  });
  const foto = async (titulo) => {
    if (!camaraDisponible()) return porArchivo();
    let normal = null;
    const f = await abrirCamara({ titulo, ayuda: 'Acomode la credencial dentro del recuadro; se pone verde cuando ya está bien', alNormal: () => { normal = porArchivo(); } });
    return f || (normal ? await normal : null);
  };
  const aBase64 = (blob) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); });
  const conLimite = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('tardó demasiado')), ms))]);
  const frente = await foto('FRENTE de la INE');
  if (!frente) return;
  estado('Frente listo. Ahora el REVERSO (si no quiere, toque Cancelar).');
  const reverso = await foto('REVERSO de la INE (opcional)');
  btn.disabled = true;
  try {
    estado('Leyendo la credencial…');
    const buena = (x) => x && x.clave && x.nombre;
    let gF = '', gR = '', r = null;
    if (navigator.onLine) {
      try {
        const [bf, br] = await Promise.all([comprimir(frente, 2000, 0.85).then(aBase64), reverso ? comprimir(reverso, 2000, 0.85).then(aBase64) : '']);
        const g = await conLimite(llamar('leerINE', { frente: bf, reverso: br }), 60000);
        gF = g.frente || ''; gR = g.reverso || '';
        r = parseINE(gF, gR);
      } catch (e) { console.warn('Lector de Google no disponible:', e.message); }
    }
    if (!buena(r)) {
      estado('Revisando con el lector del equipo (puede tardar un poco)…');
      try {
        const tf = await conLimite(leerImagen(frente), 120000);
        const tr = reverso ? await conLimite(leerImagen(reverso), 120000) : '';
        r = parseINE([gF, tf].join('\n'), [gR, tr].join('\n'));
      } catch (e) { if (!r) throw e; }
    }
    const nom = r ? nombreCompleto(r) : '';
    if (nom) $('#u-nombre', d).value = nom;
    if (r && r.clave) { $('#u-clave', d).value = r.clave; revisarClave(); }
    const uu = $('#u-user', d);
    if (nuevo && uu && !uu.value && r && r.nombre) {
      const base = (x) => String(x || '').split(/\s+/)[0].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const sug = [base(r.nombre), base(r.paterno)].filter(Boolean).join('.');
      if (sug.length >= 3) uu.value = sug;
    }
    const leido = [nom && 'nombre', r && r.clave && 'clave de elector'].filter(Boolean);
    const falta = [!nom && 'nombre', !(r && r.clave) && 'clave de elector'].filter(Boolean);
    if (!leido.length) estado('No se pudo leer la credencial. Intente con mejor luz o escriba los datos a mano.', 'mal');
    else estado(`✓ Se leyó: ${leido.join(' y ')}. Revíselo contra la credencial.${falta.length ? ' Falta: ' + falta.join(' y ') + ' (escríbalo a mano).' : ''}${r.avisos && r.avisos.length ? ' ' + r.avisos[0] : ''}`, falta.length ? 'mal' : 'ok');
  } catch (e) {
    console.error(e);
    estado('No se pudo leer la credencial. Escriba los datos a mano viendo la INE.', 'mal');
  } finally { btn.disabled = false; }
}

function formUsuario(op, ctx, u, recargar) {
  const nuevo = !u;
  u = u || { rol: 'capturador', distrito: ctx.user.rol === 'distrito' ? ctx.user.distrito : '', distrito_federal: '', municipio: '', secciones: '', nombre: '', telefono: '', username: '', activo: 1 };
  const d = dialogo(String(html`<h2>${nuevo ? 'Nuevo usuario' : 'Editar usuario'}</h2>
    <div class="tarjeta" style="padding:12px;margin-bottom:12px">
      <button class="btn bloque primario" id="u-leer-ine" type="button">📷 Leer su INE con la cámara</button>
      <input type="file" accept="image/*" capture="environment" id="u-ine-foto" hidden>
      <div class="ayuda" id="u-ine-estado" style="margin-top:8px">Tome foto del frente (y si quiere del reverso) y se llenan solos el nombre y la clave de elector. La foto no se guarda.</div>
    </div>
    <label class="campo"><span>Nombre completo</span><input type="text" id="u-nombre" value="${u.nombre}"></label>
    <label class="campo"><span>Usuario (para entrar)</span><input type="text" id="u-user" value="${u.username}" ${nuevo ? '' : 'disabled'} autocapitalize="none" placeholder="ej. juan.perez"></label>
    <label class="campo"><span>Teléfono</span><input type="tel" id="u-tel" value="${u.telefono || ''}"></label>
    <label class="campo"><span>Clave de elector de su INE <span id="u-clave-req">(opcional)</span></span>
      <input type="text" id="u-clave" value="${u.clave || ''}" maxlength="18" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="Viene en el frente de la credencial" style="font-family:monospace;text-transform:uppercase">
      <div class="ayuda" id="u-clave-ayuda">Opcional. Si la escribe, esa persona no podrá tener otro perfil en ningún distrito.</div></label>
    ${esAdmin(ctx) || (ctx.user.rol === 'federal' && (nuevo || esAsp(u))) ? html`<label class="campo"><span>Tipo de perfil</span><select id="u-rol">
      ${(nuevo || u.rol === 'capturador') ? html`<option value="capturador" ${u.rol === 'capturador' ? 'selected' : ''}>Capturador</option>` : ''}
      <optgroup label="Aspiraciones (cada una con su propia estructura)">
        <option value="asp_federal" ${u.rol === 'asp_federal' ? 'selected' : ''}>Aspiración a diputación federal</option>
        <option value="asp_local" ${u.rol === 'asp_local' ? 'selected' : ''}>Aspiración a diputación local</option>
        <option value="asp_municipal" ${u.rol === 'asp_municipal' ? 'selected' : ''}>Aspiración al ayuntamiento</option>
      </optgroup>
      ${esAdmin(ctx) ? html`<optgroup label="De la casa">
        <option value="federal" ${u.rol === 'federal' ? 'selected' : ''}>Responsable de distrito federal (ve todo su distrito)</option>
        <option value="distrito" ${u.rol === 'distrito' ? 'selected' : ''}>Responsable de distrito local</option>
        <option value="municipal" ${u.rol === 'municipal' ? 'selected' : ''}>Responsable de municipio</option>
        <option value="estatal" ${u.rol === 'estatal' ? 'selected' : ''}>Coordinador estatal (crea capturadores y ve todo el estado; no es administrador)</option>
        <option value="admin" ${u.rol === 'admin' ? 'selected' : ''}>Administrador (ve todo)</option></optgroup>` : ''}</select></label>` : ''}
    <div id="zona"></div>
    ${nuevo ? '' : html`<label class="permiso ${u.activo ? 'sel' : ''}"><input type="checkbox" id="u-activo" ${u.activo ? 'checked' : ''}><span><b>Activo</b> (si lo desactiva ya no podrá entrar)</span></label>`}
    <div class="acciones-pie"><button class="btn" id="cancelar">Cancelar</button><button class="btn primario" id="guardar">${nuevo ? 'Crear' : 'Guardar'}</button></div>
    ${nuevo ? '' : html`<p></p><button class="btn bloque" id="reset">🔑 Generar nueva contraseña</button>`}
    ${nuevo || u.id === ctx.user.id ? '' : html`<p></p><button class="btn bloque peligro" id="borrar-u">🗑 Borrar usuario</button>`}`));
  const pintarZona = () => {
    const rol = $('#u-rol', d) ? $('#u-rol', d).value : 'capturador';
    const dist = $('#u-dist', d) ? $('#u-dist', d).value
      : (!nuevo && u.rol === 'capturador' && (u.distrito == null || u.distrito === '') ? (u.municipio ? 'municipio' : 'estado') : u.distrito);
    const mun = $('#u-mun', d) ? $('#u-mun', d).value : u.municipio;
    const sec = $('#u-sec', d) ? $('#u-sec', d).value : u.secciones;
    const campoSecciones = html`<label class="campo"><span>Secciones (opcional)</span><input type="text" id="u-sec" value="${sec || ''}" placeholder="ej. 1001, 1002, 1003">
      <div class="ayuda">Déjelo vacío para permitir todas las secciones de su zona.</div></label>`;
    const alCambiarDist = () => {
      const ud = $('#u-dist', d); if (ud) ud.onchange = () => { u.municipio = ''; const m = $('#u-mun', d); if (m) m.value = ''; pintarZona(); };
      const uc = $('#u-cand', d); if (uc) uc.onchange = () => pintarZona();
    };
    const cand = $('#u-cand', d) ? $('#u-cand', d).value : (!nuevo && u.rol === 'capturador' ? candidatura(u) : '');
    const distLocal = $('#u-dist', d) ? $('#u-dist', d).value : (u.distrito ?? '');
    const dfv = $('#u-df', d) ? $('#u-df', d).value : (u.distrito_federal || '');
    if (rol === 'federal') return render($('#zona', d), html`<label class="campo"><span>Distrito federal</span>${selectFederal(op, dfv)}</label>
      <div class="aviso">El responsable de distrito federal es de la casa: ve <b>todo</b> su distrito federal (también lo que capturan las aspiraciones que hay en él), da de alta capturadores y da los perfiles de aspiración de su distrito.</div>`);
    if (esAsp({ rol })) {
      const expl = html`<div class="aviso">Esta persona arma <b>su propia estructura</b>: da de alta a sus capturadores y <b>solo ve lo que capturan ellos</b>. No ve lo de otras aspiraciones ni lo de la casa.</div>`;
      if (rol === 'asp_federal') {
        return render($('#zona', d), ctx.user.rol === 'federal'
          ? html`<div class="ayuda" style="margin-bottom:10px">Distrito federal <b>${ctx.user.distrito_federal}</b> (el suyo)</div>${expl}`
          : html`<label class="campo"><span>Distrito federal</span>${selectFederal(op, dfv)}</label>${expl}`);
      }
      if (rol === 'asp_local') return render($('#zona', d), html`<label class="campo"><span>Distrito local</span>${selectDistrito(op, distLocal, 'u-dist', 'Seleccione…')}</label>${expl}`);
      return render($('#zona', d), html`<label class="campo"><span>Municipio</span>${selectMunicipio(op, '', mun, 'u-mun', 'Seleccione…')}</label>${expl}`);
    }
    if (rol === 'estatal') return render($('#zona', d), html`<div class="aviso">El coordinador estatal ve el panel y los registros de todo Michoacán y puede crear capturadores en cualquier distrito. No puede cargar casillas, borrar registros ni crear administradores.</div>`);
    if (rol === 'municipal') {
      return render($('#zona', d), html`<label class="campo"><span>Municipio</span>${selectMunicipio(op, '', mun, 'u-mun', 'Seleccione…')}</label>
        <div class="aviso">El responsable de municipio ve el panel y los registros de <b>todo su municipio</b> (aunque abarque varios distritos) y crea capturadores ahí. No puede cargar casillas, borrar registros ni crear otros responsables.</div>`);
    }
    if (rol === 'admin') return render($('#zona', d), '');
    if (rol === 'distrito') return render($('#zona', d), html`<label class="campo"><span>Distrito local</span>${selectDistrito(op, distLocal, 'u-dist', 'Seleccione…')}</label>`);
    // --- Capturador ---
    // Lo crea una aspiración: siempre en su zona y en su estructura
    if (esAsp(ctx.user)) {
      render($('#zona', d), html`<div class="ayuda" style="margin-bottom:10px">Capturará para: <b>${ASP_LARGO[ctx.user.rol]} · ${zonaUsuario(ctx.user)}</b></div>${campoSecciones}`);
      return;
    }
    // Lo crea un responsable de municipio: siempre en su municipio
    if (ctx.user.rol === 'municipal') {
      const dists = op.distritos;
      render($('#zona', d), html`<div class="ayuda" style="margin-bottom:10px">Candidatura: <b>Presidencia municipal · ${ctx.user.municipio}</b></div>
        <label class="campo"><span>Municipio</span><input type="text" value="${ctx.user.municipio}" disabled></label>
        ${dists.length > 1 ? html`<label class="campo"><span>Distrito local</span><select id="u-dist"><option value="">Todo el municipio</option>${dists.map((x) => html`<option value="${x.distrito}" ${String(dist) === String(x.distrito) ? 'selected' : ''}>Distrito local ${x.distrito} · ${x.nombre}</option>`)}</select></label>` : ''}
        ${campoSecciones}`);
      return;
    }
    // Lo crea el administrador o el coordinador estatal: primero la candidatura, luego cuál exactamente
    if (veEstado(ctx)) {
      const pregunta = html`<label class="campo"><span>¿Para qué candidatura captura?</span>${selectCandidatura(cand)}</label>`;
      if (cand === 'estado') {
        render($('#zona', d), html`${pregunta}<div class="aviso">Podrá registrar ciudadanos en <b>cualquier sección de Michoacán</b>. Solo verá sus propios registros.</div>`);
      } else if (cand === 'municipio') {
        render($('#zona', d), html`${pregunta}
          <label class="campo"><span>Municipio</span>${selectMunicipio(op, '', mun, 'u-mun', 'Seleccione…')}</label>
          <div class="ayuda" style="margin:-6px 0 12px">Podrá registrar en todas las secciones del municipio, aunque estén en distintos distritos.</div>
          ${campoSecciones}`);
      } else if (cand === 'local') {
        render($('#zona', d), html`${pregunta}
          <label class="campo"><span>Distrito local</span>${selectDistrito(op, distLocal, 'u-dist', 'Seleccione…')}</label>
          <label class="campo"><span>Municipio (opcional)</span>${selectMunicipio(op, distLocal, mun, 'u-mun', 'Todos los del distrito')}</label>
          ${campoSecciones}`);
      } else if (cand === 'federal') {
        render($('#zona', d), html`${pregunta}
          <label class="campo"><span>Distrito federal</span>${selectFederal(op, dfv)}</label>
          <div class="ayuda" style="margin:-6px 0 12px">Podrá registrar en todas las secciones del distrito federal, aunque abarque varios municipios y distritos locales.</div>
          ${campoSecciones}`);
      } else render($('#zona', d), pregunta);
      return alCambiarDist();
    }
    // Responsable de distrito federal: todo su distrito federal, o un distrito local / municipio dentro de él
    if (ctx.user.rol === 'federal') {
      const c = cand || 'federal';
      render($('#zona', d), html`<label class="campo"><span>¿Para qué candidatura captura?</span><select id="u-cand">
          <option value="federal" ${c === 'federal' ? 'selected' : ''}>Diputación federal · todo mi distrito federal ${ctx.user.distrito_federal}</option>
          <option value="local" ${c === 'local' ? 'selected' : ''}>Un distrito local / municipio dentro de mi distrito federal</option></select></label>
        ${c === 'local' ? html`<label class="campo"><span>Distrito local</span>${selectDistrito(op, distLocal, 'u-dist', 'Seleccione…')}</label>
          <label class="campo"><span>Municipio</span>${selectMunicipio(op, distLocal, mun, 'u-mun', 'Seleccione…')}</label>` : ''}
        ${campoSecciones}`);
      return alCambiarDist();
    }
    // Responsable de distrito local: siempre en su distrito (diputación local)
    render($('#zona', d), html`<div class="ayuda" style="margin-bottom:10px">Candidatura: <b>Diputación local · Distrito ${ctx.user.distrito}</b></div>
      <label class="campo"><span>Municipio</span>${selectMunicipio(op, dist, mun, 'u-mun', 'Todos los del distrito')}</label>
      ${campoSecciones}`);
    alCambiarDist();
  };
  pintarZona();
  // Clave de elector: opcional; si se escribe se revisa y no puede repetirse
  const ci = $('#u-clave', d), ca = $('#u-clave-ayuda', d);
  const revisarClave = () => {
    const v = ci.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (ci.value !== v) ci.value = v;
    if (!v) { ca.className = 'ayuda'; ca.textContent = 'Opcional. Si la escribe, esa persona no podrá tener otro perfil en ningún distrito.'; }
    else if (claveValida(v)) { ca.className = 'ayuda ok'; ca.textContent = '✓ Clave con formato correcto'; }
    else { ca.className = 'ayuda mal'; ca.textContent = v.length < 18 ? `Faltan ${18 - v.length} caracteres (son 18)` : 'Revísela: son 6 letras, 8 números, H o M y 3 números'; }
  };
  ci.oninput = revisarClave; revisarClave();
  $('#u-leer-ine', d).onclick = () => leerINEUsuario(d, nuevo, revisarClave);
  const ur = $('#u-rol', d); if (ur) ur.onchange = () => { pintarZona(); revisarClave(); };
  $('#cancelar', d).onclick = () => d.close();
  $('#guardar', d).onclick = async () => {
    const body = {
      nombre: $('#u-nombre', d).value, telefono: $('#u-tel', d).value,
      rol: $('#u-rol', d) ? $('#u-rol', d).value : 'capturador',
      distrito: $('#u-cand', d) && $('#u-cand', d).value !== 'local' ? $('#u-cand', d).value : $('#u-dist', d) ? $('#u-dist', d).value : ctx.user.distrito,
      distrito_federal: $('#u-df', d) ? $('#u-df', d).value : undefined,
      municipio: $('#u-mun', d) ? $('#u-mun', d).value : '', secciones: $('#u-sec', d) ? $('#u-sec', d).value : '',
      clave: ci.value,
    };
    if (body.rol === 'capturador' && $('#u-cand', d) && !$('#u-cand', d).value) { $('#u-cand', d).focus(); return toast('Elija para qué candidatura captura: municipio, distrito local o distrito federal', 'mal'); }
    if (body.clave && !claveValida(body.clave)) { revisarClave(); ci.focus(); return toast('Revise la clave de elector', 'mal'); }
    try {
      if (nuevo) {
        body.username = $('#u-user', d).value;
        const r = await api('/usuarios', { method: 'POST', body });
        d.close(); mostrarCredenciales([{ ...r, nombre: body.nombre }]);
      } else {
        body.activo = $('#u-activo', d).checked;
        await api('/usuarios/' + u.id, { method: 'PATCH', body });
        d.close(); toast('Guardado');
      }
      recargar();
    } catch (e) { toast(e.message, 'mal'); }
  };
  const bu = $('#borrar-u', d);
  if (bu) bu.onclick = async () => {
    if (!confirm(`¿Borrar al usuario "${u.username}"${u.nombre ? ' (' + u.nombre + ')' : ''}?\n\nYa no podrá entrar. Los registros que capturó se conservan.`)) return;
    bu.disabled = true;
    try { await api('/usuarios/' + u.id, { method: 'DELETE' }); d.close(); toast('Usuario borrado'); recargar(); }
    catch (e) { toast(e.message, 'mal'); bu.disabled = false; }
  };
  const rs = $('#reset', d);
  if (rs) rs.onclick = async () => {
    if (!confirm('¿Generar una contraseña nueva? La anterior dejará de funcionar.')) return;
    try { const r = await api(`/usuarios/${u.id}/reset`, { method: 'POST' }); d.close(); mostrarCredenciales([{ ...r, nombre: u.nombre }]); }
    catch (e) { toast(e.message, 'mal'); }
  };
}

function importarUsuarios(ctx, recargar) {
  const ejemplo = esAdmin(ctx)
    ? 'usuario,nombre,rol,distrito,municipio,secciones,telefono,distrito_federal,clave_elector\njuan.perez,Juan Pérez,capturador,10,MORELIA,"1001,1002",4431234567,,PRPRJN90011516H100\nluis.mora,Luis Mora,capturador,estado,,,4431234568,,MRMRLS88021216H200\npedro.sosa,Pedro Sosa,capturador,municipio,ZAMORA,,4431234570,,SSSSPD85041516H400\nmaria.cruz,María Cruz,capturador,federal,,,4431234569,5,CRCRMR92031516M300\nana.lopez,Ana López,distrito,10,,,,,\nrosa.diaz,Rosa Díaz,federal,,,,,8,'
    : ctx.user.rol === 'estatal'
    ? 'usuario,nombre,distrito,municipio,secciones,telefono,distrito_federal,clave_elector\njuan.perez,Juan Pérez,10,MORELIA,"1001,1002",4431234567,,PRPRJN90011516H100\npedro.sosa,Pedro Sosa,municipio,ZAMORA,,4431234570,,SSSSPD85041516H400\nmaria.cruz,María Cruz,federal,,,4431234569,5,CRCRMR92031516M300\nluis.mora,Luis Mora,estado,,,4431234568,,MRMRLS88021216H200'
    : ctx.user.rol === 'municipal'
    ? 'usuario,nombre,distrito,secciones,telefono,clave_elector\njuan.perez,Juan Pérez,,"1001,1002",4431234567,PRPRJN90011516H100\nluis.mora,Luis Mora,10,,4431234568,MRMRLS88021216H200'
    : esAsp(ctx.user)
    ? 'usuario,nombre,secciones,telefono,clave_elector\njuan.perez,Juan Pérez,,4431234567,PRPRJN90011516H100\nluis.mora,Luis Mora,"1001,1002",4431234568,'
    : ctx.user.rol === 'federal'
    ? 'usuario,nombre,distrito,municipio,secciones,telefono,clave_elector\nmaria.cruz,María Cruz,federal,,,4431234569,CRCRMR92031516M300\njuan.perez,Juan Pérez,10,MORELIA,"1001,1002",4431234567,PRPRJN90011516H100'
    : 'usuario,nombre,municipio,secciones,telefono,clave_elector\njuan.perez,Juan Pérez,MORELIA,"1001,1002",4431234567,PRPRJN90011516H100';
  const d = dialogo(String(html`<h2>Importar usuarios (CSV)</h2>
    <p class="small">Cree cientos de capturadores de una vez. El archivo debe tener estas columnas (la contraseña se genera sola). La <b>clave de elector</b> de la INE es opcional; si la pone, no puede repetirse:</p>
    <pre style="background:var(--fondo);padding:10px;border-radius:10px;overflow:auto;font-size:.8rem">${ejemplo}</pre>
    ${['admin', 'estatal', 'federal'].includes(ctx.user.rol) ? html`<p class="small muted">Candidatura del capturador, en la columna <b>distrito</b>: un número = <b>diputación local</b> (ese distrito local);
      <b>municipio</b> = <b>presidencia municipal</b> (escriba el municipio); <b>federal</b> = <b>diputación federal</b>${ctx.user.rol === 'federal' ? ' (todo su distrito federal)' : ' (escriba el número en distrito_federal)'}${ctx.user.rol === 'federal' ? '' : html`; <b>estado</b> = todo Michoacán`}.</p>` : ''}
    <button class="btn chico" id="plantilla">⬇ Descargar plantilla</button><p></p>
    <label class="campo"><span>Archivo CSV</span><input type="file" id="arch" accept=".csv,text/csv"></label>
    <div id="res"></div>
    <div class="acciones-pie"><button class="btn" id="cancelar">Cerrar</button><button class="btn primario" id="subir">Importar</button></div>`));
  $('#plantilla', d).onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + ejemplo.replace(/\n/g, '\r\n')], { type: 'text/csv' })); a.download = 'plantilla-usuarios.csv'; a.click(); };
  $('#cancelar', d).onclick = () => d.close();
  $('#subir', d).onclick = async () => {
    const f = $('#arch', d).files[0];
    if (!f) return toast('Seleccione el archivo', 'mal');
    const fd = new FormData(); fd.append('archivo', f);
    $('#subir', d).disabled = true;
    try {
      const r = await api('/usuarios/importar', { method: 'POST', form: fd });
      recargar();
      if (r.errores.length) render($('#res', d), html`<div class="aviso ambar"><b>${r.errores.length} fila(s) con error:</b><br>${raw(r.errores.slice(0, 30).map(esc).join('<br>'))}</div>`);
      if (r.creados.length) { if (!r.errores.length) d.close(); mostrarCredenciales(r.creados); }
      else toast('No se creó ningún usuario', 'mal');
    } catch (e) { toast(e.message, 'mal'); }
    $('#subir', d).disabled = false;
  };
}

// ================= CATÁLOGO =================
export async function vistaCatalogo(el, ctx, aviso) {
  const op = await api('/catalogo/opciones').catch(() => null);
  const r = op ? op.resumen : { casillas: 0, procesos: [] };
  render(el, html`<h1>Catálogo de casillas</h1>
    <div class="kpis">
      <div class="kpi"><div class="v">${num(r.casillas)}</div><div class="l">Casillas (todas)</div></div>
      <div class="kpi"><div class="v">${num(r.secciones)}</div><div class="l">Secciones</div></div>
      <div class="kpi"><div class="v">${num(r.municipios)}</div><div class="l">Municipios</div></div>
      <div class="kpi"><div class="v">${num(r.distritos)}</div><div class="l">Distritos</div></div>
    </div>
    ${(r.procesos || []).length ? html`<div class="tarjeta"><h2>Elecciones cargadas</h2><ul class="lista-reg">${r.procesos.map((p) => html`<li><div class="crece"><b>${p.nombre}</b></div><span class="etq">${num(p.casillas)} casillas</span></li>`)}</ul></div>` : ''}
    ${aviso ? raw(aviso) : ''}
    <div class="tarjeta">
      <h2>Cambiar el catálogo de casillas</h2>
      <p class="small muted">Suba el Excel del listado de ubicación de casillas (se lee en esta computadora; tarda 1 a 2 minutos). <b>Primero se revisa</b>: no se cambia nada hasta que usted confirme. Los registros de personas ya capturados nunca se borran.</p>
      <label class="campo"><span>¿De qué elección es el archivo?</span><select id="proc">
        <option value="2027" selected>Proceso Electoral 2026-2027</option><option value="2024">Proceso Local 2023-2024</option><option value="2025">Elección Judicial 2025</option></select></label>
      <label class="campo"><span>Archivo Excel (.xlsx o .csv)</span><input type="file" id="arch" accept=".xlsx,.csv"></label>
      <button class="btn primario" id="subir">Revisar archivo</button>
      <div id="res" style="margin-top:12px"></div>
    </div>`);
  $('#subir', el).onclick = async () => {
    const f = $('#arch', el).files[0];
    if (!f) return toast('Seleccione el archivo', 'mal');
    const proceso = $('#proc', el).value;
    const fd = new FormData(); fd.append('archivo', f); fd.append('proceso', proceso); fd.append('revisar', '1');
    $('#subir', el).disabled = true;
    render($('#res', el), html`<p class="muted">Leyendo y revisando el archivo… puede tardar 1 a 2 minutos. No cierre esta página.</p>`);
    try {
      const x = await api('/catalogo', { method: 'POST', form: fd });
      mostrarRevision($('#res', el), x, el, ctx);
    } catch (e) { render($('#res', el), html`<div class="aviso mal">${e.message}</div>`); }
    $('#subir', el).disabled = false;
  };
}

// Revisión del Excel nuevo: qué trae, qué se va y a quién afecta; después se confirma
function mostrarRevision(box, x, el, ctx) {
  const lista = (arr, f = (v) => v) => (arr.length ? html`<div class="small muted" style="margin-top:4px">${arr.slice(0, 30).map(f).join(', ')}${arr.length > 30 ? '…' : ''}</div>` : '');
  const s4 = (s) => String(s).padStart(4, '0');
  const avisos = [];
  if (x.municipios_que_se_van.length) avisos.push(html`<li><b>${num(x.municipios_que_se_van.length)} municipios de ahora no vienen en el archivo</b> (revise si están escritos distinto)${lista(x.municipios_que_se_van)}</li>`);
  if (x.municipios_nuevos.length) avisos.push(html`<li>${num(x.municipios_nuevos.length)} municipios nuevos o escritos distinto${lista(x.municipios_nuevos)}</li>`);
  if (x.distritos_que_se_van.length || x.distritos_nuevos.length) avisos.push(html`<li>Distritos locales que cambian: se van ${x.distritos_que_se_van.join(', ') || 'ninguno'}; nuevos ${x.distritos_nuevos.join(', ') || 'ninguno'}</li>`);
  if (x.registros_fuera) avisos.push(html`<li><b>${num(x.registros_fuera)} ${x.registros_fuera === 1 ? 'registro es' : 'registros son'}</b> de secciones que no vienen en el archivo. Se conservan, pero en esas secciones ya no se podrá capturar.${lista(x.secciones_fuera, s4)}</li>`);
  if (x.registros_cambian_zona) avisos.push(html`<li>${num(x.registros_cambian_zona)} ${x.registros_cambian_zona === 1 ? 'registro cambia' : 'registros cambian'} de distrito o municipio porque su sección se movió. Se ajustan solos.${lista(x.secciones_cambian, (s) => `${s4(s.seccion)}: ${s.antes} → ${s.ahora}`)}</li>`);
  if (x.rc_sin_casilla) avisos.push(html`<li><b>${num(x.rc_sin_casilla)} RC quedarán sin casilla</b> porque su casilla no viene en el archivo. Después búsquelos en Registros con el filtro "RC sin casilla" y asígneles una.${lista(x.casillas_sin_equivalente)}</li>`);
  if (x.usuarios_afectados) avisos.push(html`<li><b>${num(x.usuarios_afectados)} usuarios</b> tienen un distrito, municipio o sección que no viene en el archivo; revíselos en Usuarios.${lista(x.usuarios_ejemplo, (u) => `${u.usuario} (${u.municipio || 'distrito ' + u.distrito})`)}</li>`);
  render(box, html`<div class="tarjeta">
    <h2>Revisión: ${x.nombre}</h2>
    <div class="kpis">
      <div class="kpi"><div class="v">${num(x.nuevas.casillas)}</div><div class="l">Casillas</div></div>
      <div class="kpi"><div class="v">${num(x.nuevas.secciones)}</div><div class="l">Secciones</div></div>
      <div class="kpi"><div class="v">${num(x.nuevas.municipios)}</div><div class="l">Municipios</div></div>
      <div class="kpi"><div class="v">${num(x.nuevas.distritos)}</div><div class="l">Distritos locales</div></div>
    </div>
    <p class="small">Hoy el sistema tiene: ${x.actuales.map((a) => `${a.nombre} (${num(a.casillas)} casillas)`).join(' · ') || 'nada'}.</p>
    ${x.rc_pasan ? html`<div class="aviso ok">✓ ${num(x.rc_pasan)} RC pasan solos a la casilla nueva de su misma sección y tipo.</div>` : ''}
    ${avisos.length ? html`<div class="aviso"><ul style="margin:0;padding-left:18px">${avisos}</ul></div>` : html`<div class="aviso ok">✓ No se encontró nada raro.</div>`}
    <div class="fila" style="margin-top:12px;gap:8px;flex-wrap:wrap">
      <button class="btn primario" id="ap-reemplazar">Reemplazar: dejar solo estas casillas</button>
      <button class="btn" id="ap-agregar">Agregar sin quitar las otras elecciones</button>
    </div>
    <div id="ap-res" style="margin-top:10px"></div>
  </div>`);
  const aplicar = async (modo) => {
    const txt = modo === 'reemplazar'
      ? `Se quitarán TODAS las casillas que hay ahora y quedarán solo las ${num(x.nuevas.casillas)} de ${x.nombre}. Los registros de personas NO se borran. ¿Continuar?`
      : `Se cargarán las ${num(x.nuevas.casillas)} casillas de ${x.nombre} y se conservarán las de otras elecciones. ¿Continuar?`;
    if (!confirm(txt)) return;
    $$('#ap-reemplazar, #ap-agregar', box).forEach((b) => { b.disabled = true; });
    render($('#ap-res', box), html`<p class="muted">Aplicando… no cierre esta página.</p>`);
    try {
      const r = await api('/catalogo/aplicar', { method: 'POST', body: { proceso: x.proceso, casillas: x.nuevas.casillas, modo } });
      opcionesCache = null;
      vistaCatalogo(el, ctx, String(html`<div class="aviso ok">✓ Listo: ${num(r.insertadas)} casillas de <b>${x.nombre}</b>${modo === 'reemplazar' ? ' (las anteriores se quitaron)' : ''}.
        ${r.ajustados ? `${num(r.ajustados)} registros se ajustaron y se pondrán al día en la Hoja de Google en unos minutos.` : ''}
        ${r.rc_sin_casilla && modo === 'reemplazar' ? html`<br><b>${num(r.rc_sin_casilla)} RC quedaron sin casilla:</b> búsquelos en Registros → "RC sin casilla".` : ''}
        Los celulares toman el catálogo nuevo la próxima vez que abran la app con internet.</div>`));
    } catch (e) {
      render($('#ap-res', box), html`<div class="aviso mal">${e.message}</div>`);
      $$('#ap-reemplazar, #ap-agregar', box).forEach((b) => { b.disabled = false; });
    }
  };
  $('#ap-reemplazar', box).onclick = () => aplicar('reemplazar');
  $('#ap-agregar', box).onclick = () => aplicar('agregar');
}

// ================= REFERENTES DE FIRMAS =================
// Cada capturador debe tener 3 personas dedicadas a las firmas: una por candidatura. Aquí se anotan y se tacha cuando ya cumplieron.
const TIPOS_REF = [['gubernatura', 'Gubernatura'], ['federal', 'Diputación federal'], ['local', 'Diputación local']];
const TIPO_REF_TXT = Object.fromEntries(TIPOS_REF);
const estadoRef = { filtro: '', federal: '', buscar: '', ver: 60 };
const avanceRef = (c) => {
  const refs = c.referentes || [];
  return { tiene: TIPOS_REF.filter(([t]) => refs.some((r) => r.tipo === t)).length, cumplio: TIPOS_REF.filter(([t]) => refs.some((r) => r.tipo === t && r.cumplio)).length };
};
export async function vistaReferentes(el, ctx) {
  const st = estadoRef;
  render(el, html`
    <div class="fila" style="margin-bottom:6px"><h1 class="crece" style="margin:0;min-width:max-content">Referentes de firmas</h1>
      <button class="btn" id="r-csv">⬇ Descargar lista</button></div>
    <p class="muted small" style="margin-top:0">Uso interno. Cada capturador necesita <b>3 personas dedicadas 100% a las firmas</b>: una para <b>Gubernatura</b>, una para <b>Diputación federal</b> y una para <b>Diputación local</b>.
      Anótelas y <b>marque la casilla ✓ cuando ya cumplieron</b>. Una persona que ya se usó no se puede repetir con otro capturador.</p>
    <div class="kpis" id="r-kpis"></div>
    <div class="fila" style="margin-bottom:12px">
      <input type="search" id="r-buscar" class="crece" value="${st.buscar}" placeholder="Buscar capturador o persona ya usada (nombre, clave o teléfono)…" style="flex:2;min-width:220px">
      <select id="r-filtro" style="flex:1;min-width:170px">
        <option value="">Todos los capturadores</option>
        <option value="faltan" ${st.filtro === 'faltan' ? 'selected' : ''}>Les faltan referentes</option>
        <option value="pendientes" ${st.filtro === 'pendientes' ? 'selected' : ''}>Aún no cumplen los 3</option>
        <option value="cumplieron" ${st.filtro === 'cumplieron' ? 'selected' : ''}>Ya cumplieron los 3 ✓</option>
      </select>
      <select id="r-fed" style="flex:1;min-width:150px"></select>
    </div>
    <div id="r-lista"><p class="muted">Cargando…</p></div>`);
  let caps = [];
  const pintar = () => {
    st.buscar = $('#r-buscar', el).value; st.filtro = $('#r-filtro', el).value; st.federal = $('#r-fed', el).value;
    const b = st.buscar.trim().toUpperCase();
    const bn = b.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const soloNum = /^[\d\s()+-]+$/.test(b) ? b.replace(/\D/g, '') : '';
    const sinAc = (x) => String(x || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const enFed = caps.filter((c) => !st.federal || (c.federales || []).includes(Number(st.federal)));
    // Cifras (de la zona elegida)
    const av = enFed.map(avanceRef);
    const totRef = av.reduce((s, a) => s + a.tiene, 0), totCum = av.reduce((s, a) => s + a.cumplio, 0);
    render($('#r-kpis', el), html`
      <div class="kpi"><div class="v">${num(enFed.length)}</div><div class="l">Capturadores</div></div>
      <div class="kpi"><div class="v">${num(av.filter((a) => a.tiene === 3).length)}</div><div class="l">Con sus 3 referentes</div></div>
      <div class="kpi"><div class="v" style="color:var(--verde)">${num(av.filter((a) => a.cumplio === 3).length)}</div><div class="l">Ya cumplieron los 3 ✓</div></div>
      <div class="kpi"><div class="v">${num(totCum)}<small class="muted" style="font-size:1rem"> / ${num(totRef)}</small></div><div class="l">Referentes que ya cumplieron</div></div>`);
    let filas = enFed.filter((c) => {
      const a = avanceRef(c);
      if (st.filtro === 'faltan' && a.tiene === 3) return false;
      if (st.filtro === 'pendientes' && a.cumplio === 3) return false;
      if (st.filtro === 'cumplieron' && a.cumplio !== 3) return false;
      if (!b) return true;
      const txt = sinAc([c.nombre, c.username, c.municipio, 'D' + c.distrito, ...(c.referentes || []).flatMap((r) => [r.nombre, r.clave, r.telefono])].join(' '));
      // Teléfono: si escribe solo números (con espacios o guiones), se busca sin importar el formato
      return txt.includes(bn) || (soloNum.length >= 4 && (c.referentes || []).concat([c]).some((x) => String(x.telefono || '').includes(soloNum)));
    });
    filas = filas.sort((x, y) => avanceRef(x).cumplio - avanceRef(y).cumplio || String(x.nombre).localeCompare(String(y.nombre)));
    const total = filas.length;
    filas = filas.slice(0, st.ver);
    const marca = (txt) => {
      if (!b || !txt) return txt || '';
      const i = sinAc(txt).indexOf(bn);
      return i < 0 ? txt : html`${txt.slice(0, i)}<mark>${txt.slice(i, i + bn.length)}</mark>${txt.slice(i + bn.length)}`;
    };
    render($('#r-lista', el), html`${filas.length ? '' : html`<div class="aviso info">${caps.length ? 'No hay capturadores con ese filtro.' : 'Todavía no hay capturadores en su zona. Primero dé de alta capturadores en Usuarios.'}</div>`}
      ${filas.map((c) => { const a = avanceRef(c); return html`<div class="tarjeta ref-cap ${a.cumplio === 3 ? 'listo' : ''}">
        <div class="fila" style="gap:6px;margin-bottom:8px"><div class="crece"><b>${marca(c.nombre || c.username)}</b> ${c.activo ? '' : html`<span class="etq mal">Inactivo</span>`}
          <div class="small muted">${c.username} · ${zonaUsuario({ ...c, rol: 'capturador' })}</div></div>
          <span class="etq ${a.cumplio === 3 ? 'ok' : a.tiene === 3 ? 'ambar' : 'mal'}">${a.cumplio === 3 ? '✓ Cumplió 3/3' : `Cumplidos ${a.cumplio}/3`}</span></div>
        ${TIPOS_REF.map(([t, txt]) => { const r = (c.referentes || []).find((x) => x.tipo === t); return r ? html`
          <div class="ref-fila ${r.cumplio ? 'hecho' : ''}">
            <label class="ref-check" title="Marcar que ya cumplió"><input type="checkbox" data-cumplio="${r.id}" ${r.cumplio ? 'checked' : ''} aria-label="Ya cumplió ${txt}"></label>
            <div class="crece"><span class="small muted">${txt}</span><br><span class="ref-nom">${marca(r.nombre)}</span>
              <span class="small muted">${r.telefono ? ' · ' + r.telefono : ''}${r.clave ? html` · <span style="font-family:monospace">${marca(r.clave)}</span>` : html` · <span class="etq ambar">Sin INE</span>`}</span>
              ${r.cumplio ? html`<div class="small" style="color:var(--verde)">✓ Ya cumplió${r.cumplio_fecha ? ' · ' + fecha(r.cumplio_fecha) : ''}</div>` : ''}
              ${r.nota ? html`<div class="small muted">${r.nota}</div>` : ''}</div>
            <button class="btn chico" data-ref="${c.id}|${t}">Editar</button></div>` : html`
          <div class="ref-fila falta"><span class="ref-check vacio">—</span><div class="crece"><span class="small muted">${txt}</span><br><span class="small" style="color:var(--rojo)">Falta referente</span></div>
            <button class="btn chico primario" data-ref="${c.id}|${t}">+ Agregar</button></div>`; })}
      </div>`; })}
      ${total > filas.length ? html`<button class="btn bloque" id="r-mas">Ver más (${num(total - filas.length)} restantes)</button>` : ''}
      ${filas.length ? html`<p class="small muted">${num(Math.min(total, filas.length))} de ${num(total)} capturadores</p>` : ''}`);
    const m = $('#r-mas', el); if (m) m.onclick = () => { st.ver += 60; pintar(); };
    $$('[data-ref]', el).forEach((x) => (x.onclick = () => {
      const [cid, t] = x.dataset.ref.split('|');
      const c = caps.find((y) => y.id === Number(cid));
      formReferente(c, t, (c.referentes || []).find((r) => r.tipo === t), cargar);
    }));
    $$('[data-cumplio]', el).forEach((x) => (x.onchange = async () => {
      x.disabled = true;
      try {
        const { llamar } = await import('./api.js');
        await llamar('cumplioReferente', { id: Number(x.dataset.cumplio), cumplio: x.checked });
        const r = caps.flatMap((c) => c.referentes || []).find((y) => y.id === Number(x.dataset.cumplio));
        if (r) { r.cumplio = x.checked ? 1 : 0; r.cumplio_fecha = x.checked ? new Date().toISOString() : ''; }
        toast(x.checked ? '✓ Marcado como cumplido' : 'Se quitó la marca');
        pintar();
      } catch (e) { x.checked = !x.checked; x.disabled = false; toast(e.message, 'mal'); }
    }));
  };
  async function cargar() {
    try {
      const { llamar } = await import('./api.js');
      caps = (await llamar('referentes')).lista || [];
      const feds = [...new Set(caps.flatMap((c) => c.federales || []))].sort((x, y) => x - y);
      if (st.federal && !feds.includes(Number(st.federal))) st.federal = '';
      render($('#r-fed', el), html`<option value="">${feds.length > 1 ? 'Todos los distritos federales' : 'Distrito federal'}</option>${feds.map((f) => html`<option value="${f}" ${String(f) === st.federal ? 'selected' : ''}>Distrito federal ${f}</option>`)}`);
      $('#r-fed', el).hidden = feds.length < 2;
      pintar();
    } catch (e) { render($('#r-lista', el), html`<div class="aviso mal">${e.message}</div>`); }
  }
  let t0 = 0;
  $('#r-buscar', el).oninput = () => { clearTimeout(t0); t0 = setTimeout(() => { st.ver = 60; pintar(); }, 150); };
  $('#r-filtro', el).onchange = () => { st.ver = 60; pintar(); };
  $('#r-fed', el).onchange = () => { st.ver = 60; pintar(); };
  $('#r-csv', el).onclick = () => {
    const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const filas = [['capturador', 'usuario', 'zona', 'candidatura', 'referente', 'telefono', 'clave_elector', 'cumplio', 'fecha_cumplio', 'nota']];
    caps.filter((c) => !st.federal || (c.federales || []).includes(Number(st.federal))).forEach((c) => TIPOS_REF.forEach(([t, txt]) => {
      const r = (c.referentes || []).find((x) => x.tipo === t) || {};
      filas.push([c.nombre, c.username, zonaUsuario({ ...c, rol: 'capturador' }), txt, r.nombre || 'FALTA', r.telefono || '', r.clave || '', r.cumplio ? 'SI' : 'NO', r.cumplio_fecha ? fecha(r.cumplio_fecha) : '', r.nota || '']);
    }));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + filas.map((f) => f.map(q).join(',')).join('\r\n')], { type: 'text/csv' }));
    a.download = 'referentes-firmas.csv'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  cargar();
}

function formReferente(c, tipo, r, recargar) {
  const nuevo = !r;
  r = r || { nombre: '', telefono: '', clave: '', cumplio: 0, nota: '' };
  const d = dialogo(String(html`<h2>${nuevo ? 'Agregar referente' : 'Editar referente'}</h2>
    <p class="muted small" style="margin-top:-6px">Capturador: <b>${c.nombre || c.username}</b><br>Para firmas de: <b>${TIPO_REF_TXT[tipo]}</b></p>
    <div class="tarjeta" style="padding:12px;margin-bottom:12px">
      <button class="btn bloque primario" id="u-leer-ine" type="button">📷 Leer su INE con la cámara</button>
      <input type="file" accept="image/*" capture="environment" id="u-ine-foto" hidden>
      <div class="ayuda" id="u-ine-estado" style="margin-top:8px">Tome foto del frente (y si quiere del reverso) y se llenan solos el nombre y la clave de elector. La foto no se guarda.</div>
    </div>
    <label class="campo"><span>Nombre completo</span><input type="text" id="u-nombre" value="${r.nombre}" autocapitalize="characters"></label>
    <label class="campo"><span>Teléfono</span><input type="tel" id="u-tel" value="${r.telefono || ''}" inputmode="numeric" maxlength="14" placeholder="10 números"></label>
    <label class="campo"><span>Clave de elector de su INE</span>
      <input type="text" id="u-clave" value="${r.clave || ''}" maxlength="18" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="Viene en el frente de la credencial" style="font-family:monospace;text-transform:uppercase">
      <div class="ayuda" id="u-clave-ayuda">Con la clave el sistema revisa que esta persona no la haya usado ya otro capturador.</div></label>
    <label class="campo"><span>Nota (opcional)</span><input type="text" id="u-nota" value="${r.nota || ''}" maxlength="300" placeholder="ej. firmará en la sección 1234"></label>
    <label class="permiso ${r.cumplio ? 'sel' : ''}" id="u-cum-l"><input type="checkbox" id="u-cumplio" ${r.cumplio ? 'checked' : ''}><span><b>Ya cumplió</b> con las firmas de ${TIPO_REF_TXT[tipo]}</span></label>
    <p class="ayuda mal" id="u-err"></p>
    <div class="acciones-pie">${nuevo ? '' : html`<button class="btn peligro" id="u-borrar" type="button">Quitar</button>`}
      <button class="btn" data-cerrar type="button">Cancelar</button><button class="btn primario" id="u-guardar" type="button">Guardar</button></div>`));
  const ci = $('#u-clave', d), ca = $('#u-clave-ayuda', d);
  const revisarClave = () => {
    ci.value = ci.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 18);
    const v = ci.value;
    if (!v) { ca.className = 'ayuda'; ca.textContent = 'Con la clave el sistema revisa que esta persona no la haya usado ya otro capturador.'; return; }
    const ok = claveValida(v);
    ca.className = 'ayuda ' + (ok ? 'ok' : 'mal');
    ca.textContent = ok ? '✓ Clave con formato correcto' : `Lleva ${v.length} de 18 caracteres: 6 letras, 8 números, H o M y 3 números`;
  };
  ci.oninput = revisarClave; revisarClave();
  $('#u-cumplio', d).onchange = (e) => $('#u-cum-l', d).classList.toggle('sel', e.target.checked);
  $('#u-leer-ine', d).onclick = () => leerINEUsuario(d, false, revisarClave);
  const err = $('#u-err', d);
  const guardar = async (confirmar) => {
    err.textContent = '';
    const body = { capturador_id: c.id, tipo, nombre: $('#u-nombre', d).value, telefono: $('#u-tel', d).value, clave: ci.value, nota: $('#u-nota', d).value,
      cumplio: $('#u-cumplio', d).checked, confirmar: !!confirmar };
    if (body.nombre.trim().length < 5) { err.textContent = 'Escriba el nombre completo del referente'; return; }
    if (body.clave && !claveValida(body.clave)) { err.textContent = 'Revise la clave de elector (18 caracteres) o déjela vacía'; return; }
    const b = $('#u-guardar', d); b.disabled = true;
    try {
      const { llamar } = await import('./api.js');
      await llamar('guardarReferente', body);
      toast(nuevo ? 'Referente agregado' : 'Guardado'); d.close(); recargar();
    } catch (e) {
      b.disabled = false;
      if (e.code === 'REF_MISMO_NOMBRE' && confirm(e.message + '\n\nAcepte solo si es OTRA persona con el mismo nombre.')) return guardar(true);
      err.textContent = e.message;
    }
  };
  $('#u-guardar', d).onclick = () => guardar(false);
  const bb = $('#u-borrar', d);
  if (bb) bb.onclick = async () => {
    if (!confirm(`¿Quitar a ${r.nombre} como referente de ${TIPO_REF_TXT[tipo]}? Quedará libre para usarse con otro capturador.`)) return;
    try { const { llamar } = await import('./api.js'); await llamar('borrarReferente', { id: r.id }); toast('Referente quitado'); d.close(); recargar(); }
    catch (e) { err.textContent = e.message; }
  };
}

// ================= BITÁCORA =================
const ACC = { login: 'Entró', login_fallido: 'Intento fallido', exportar: 'Exportó', ver_foto: 'Vio foto INE', crear_usuario: 'Creó usuario',
  editar_usuario: 'Editó usuario', reset_password: 'Nueva contraseña', importar_usuarios: 'Importó usuarios', importar_catalogo: 'Cargó catálogo',
  editar_registro: 'Editó registro', referente: 'Referentes de firmas', borrar_usuario: 'Borró usuario', borrar_registro: 'Borró registro', acepto_compromiso: 'Aceptó compromiso', cambio_password: 'Cambió contraseña' };
export async function vistaBitacora(el) {
  try {
    const rows = await api('/bitacora');
    render(el, html`<h1>Bitácora de seguridad</h1><p class="muted small">Últimos 300 movimientos: quién entró, exportó, vio fotos o cambió datos.</p>
      <div class="tabla-wrap"><table><thead><tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Detalle</th><th>IP</th></tr></thead>
      <tbody>${rows.map((r) => html`<tr><td class="small">${fecha(r.ts)}</td><td>${r.username || '—'}</td><td>${ACC[r.accion] || r.accion}</td>
        <td class="small muted" style="white-space:normal;max-width:360px">${r.detalle || ''}</td><td class="small muted">${r.ip || ''}</td></tr>`)}</tbody></table></div>`);
  } catch (e) { render(el, html`<div class="aviso mal">${e.message}</div>`); }
}
