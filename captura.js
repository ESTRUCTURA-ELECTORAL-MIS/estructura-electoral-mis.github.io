// Asistente de captura: 1) foto frente  2) foto reverso  3) revisar datos  4) rol, permiso y guardar
import { html, raw, render, $, $$, toast, sec4, uuid, ROLES_VISIBLES } from './ui.js';
import { parseINE, claveValida, curpValida, RE_CURP } from './ine.js';
import { leerImagen, comprimir } from './ocr.js';
import { abrirCamara, camaraDisponible } from './camara.js';
import { pendientePut } from './store.js';
import { api, llamar } from './api.js';
import { sincronizar } from './sync.js';

const NOMBRE_PROCESO = { '2024': 'Local 2023-2024', '2025': 'Judicial 2025', '2027': 'Electoral 2026-2027' };
// Elección que se usa por defecto: 2027 en cuanto esté cargada; mientras, 2023-2024
const PREFERIDOS = ['2027', '2024'];
const procesoPreferido = (lista) => PREFERIDOS.find((p) => lista.includes(p)) || lista[lista.length - 1];
const nombreProceso = (p) => NOMBRE_PROCESO[p] || 'Proceso ' + p;
const procesoDe = (c) => c.proceso || (String(c.id || '').match(/^(\d{4})-\d{4}-/) || [])[1] || '2024';

const ROLES = [
  ['firma', 'Firma', 'Solo firma'],
  ['RC', 'RC', 'Rep. de casilla'],
  ['RG', 'RG', 'Rep. general'],
  ['apoyo', 'Apoyo', 'Ayuda general'],
].filter(([v]) => ROLES_VISIBLES.includes(v));

// Último "cómo nos va a ayudar" elegido: se deja marcado en el siguiente registro (ahorra un toque)
const ROL_KEY = 'ultimo-rol';
// La cámara se abre sola solo si en este celular ya se usó la de la app (recuadro verde) y funcionó
const CAM_KEY = 'camara-app';
const camaraUsada = () => { try { return localStorage.getItem(CAM_KEY) === '1'; } catch { return false; } };
const marcarCamara = (si) => { try { if (si) localStorage.setItem(CAM_KEY, '1'); else localStorage.removeItem(CAM_KEY); } catch { /* */ } };
const ultimoRol = () => { try { const r = localStorage.getItem(ROL_KEY); return ROLES.some(([v]) => v === r) ? r : ''; } catch { return ''; } };

export function iniciarCaptura(el, ctx, alTerminar, previo = null, { abrir = false } = {}) {
  const s = {
    paso: 1, frente: null, reverso: null, frenteURL: '', reversoURL: '',
    d: { nombre: '', paterno: '', materno: '', clave: '', curp: '', seccion: '', domicilio: '', telefono: '' },
    avisos: [], rol: ultimoRol(), calidad: '', casilla_id: null, permiso: false, leido: false, duplicada: false,
    preF: null, preR: null, // lecturas de Google que se adelantan mientras se toma la otra foto
  };
  const porSeccion = new Map();
  for (const c of ctx.casillas) {
    if (!porSeccion.has(c.seccion)) porSeccion.set(c.seccion, []);
    porSeccion.get(c.seccion).push(c);
  }

  const pasos = (n) => html`<div class="pasos" aria-label="Paso ${n} de 4">${raw([1, 2, 3, 4].map((i) => `<i class="${i < n ? 'hecho' : i === n ? 'actual' : ''}"></i>`).join(''))}</div>`;
  const salir = () => {
    if ((s.frente || s.d.clave) && !confirm('¿Salir sin guardar este registro?')) return;
    limpiar(); alTerminar();
  };
  const limpiar = () => { [s.frenteURL, s.reversoURL].forEach((u) => u && URL.revokeObjectURL(u)); };

  // Lectura de Google de UN lado (misma foto, mismo tamaño y mismo lector de siempre); null si falla
  const leerLado = (orig) => comprimir(orig, 2000, 0.85).then(aBase64)
    .then((b) => conLimite(llamar('leerINE', { frente: b, reverso: '' }), 60000)).then((g) => g.frente || '').catch((e) => { console.warn('Lector de Google:', e.message); return null; });

  function pasoFoto(lado, abrirYa = false) {
    const esFrente = lado === 'frente';
    const url = esFrente ? s.frenteURL : s.reversoURL;
    render(el, html`
      ${pasos(esFrente ? 1 : 2)}
      <div class="paso-titulo">${esFrente ? 'Foto del FRENTE de la INE' : 'Foto del REVERSO de la INE'}</div>
      <p class="muted">${esFrente ? 'Donde viene la foto y el nombre.' : 'Donde vienen los códigos de barras y las letras con <<<.'} Ponga la credencial sobre algo oscuro, con buena luz y sin reflejos.</p>
      <label class="foto-zona" id="zona">
        ${url ? html`<img src="${url}" alt="Foto ${lado}">` : html`<span class="ico">📷</span><span>Toque aquí para tomar la foto</span>${camaraDisponible() ? html`<small class="muted">Le aparecerá un recuadro verde: acomode la INE dentro</small>` : ''}`}
        <input type="file" accept="image/*" capture="environment" id="foto">
      </label>
      ${url ? html`<p class="centro small muted">¿Salió borrosa? Toque la foto para repetirla.</p>` : ''}
      <div class="acciones-pie">
        <button class="btn grande" id="atras">${esFrente ? 'Cancelar' : 'Atrás'}</button>
        <button class="btn grande primario" id="sig" ${url ? '' : 'disabled'}>Siguiente</button>
      </div>
      ${esFrente ? html`<p class="centro"><button class="btn chico" id="manual" style="border:0;background:none;color:var(--azul-2);text-decoration:underline">Escribir los datos a mano (sin foto)</button></p>` : ''}
    `);
    const input = $('#foto', el);
    // Con cámara en la app: se abre con el recuadro verde. Si no se puede, queda la cámara normal del celular
    const conCamara = async () => {
      const f = await abrirCamara({
        titulo: esFrente ? 'FRENTE de la INE' : 'REVERSO de la INE',
        ayuda: 'Acomode la credencial dentro del recuadro; se pone verde cuando ya está bien',
        alNormal: () => { marcarCamara(false); input.click(); },
      });
      if (f) marcarCamara(true);
      if (f && el.isConnected) usarFoto(f, true);
    };
    if (camaraDisponible()) {
      $('#zona', el).addEventListener('click', (e) => {
        if (e.target === input) return;
        e.preventDefault();
        conCamara();
      });
      // Flujo rápido: la cámara se abre sola (al empezar, y para el reverso después del frente)
      if (abrirYa && !url && camaraUsada()) conCamara();
    }
    input.addEventListener('change', (e) => usarFoto(e.target.files[0], false));
    async function usarFoto(f, deCamara) {
      if (!f) return;
      try {
        const blob = await comprimir(f);
        // Se guarda la foto original (alta resolución) solo en memoria para leerla mejor; se envía la versión reducida
        // Con internet, Google empieza a leer este lado desde ya (mientras se toma la otra foto)
        const pre = navigator.onLine ? leerLado(f) : null;
        if (esFrente) { if (s.frenteURL) URL.revokeObjectURL(s.frenteURL); s.frente = blob; s.frenteOrig = f; s.frenteURL = URL.createObjectURL(blob); s.preF = pre; }
        else { if (s.reversoURL) URL.revokeObjectURL(s.reversoURL); s.reverso = blob; s.reversoOrig = f; s.reversoURL = URL.createObjectURL(blob); s.preR = pre; }
        s.leido = false;
        // Con la cámara de la app (recuadro verde) se avanza solo: frente → reverso → leer
        if (deCamara && esFrente && !s.reverso) return pasoFoto('reverso', true);
        if (deCamara && !esFrente) return leer();
        pasoFoto(lado);
      } catch { toast('No se pudo abrir la foto. Intente de nuevo.', 'mal'); }
    }
    $('#atras', el).onclick = () => (esFrente ? salir() : pasoFoto('frente'));
    $('#sig', el).onclick = () => (esFrente ? pasoFoto('reverso') : leer());
    const m = $('#manual', el);
    if (m) m.onclick = () => { s.leido = true; pasoDatos(); };
  }

  async function leer() {
    if (s.leido) return pasoDatos();
    render(el, html`
      ${pasos(3)}
      <div class="tarjeta centro">
        <div style="font-size:3rem">🔎</div>
        <div class="paso-titulo">Leyendo la credencial…</div>
        <p class="muted" id="etapa">Preparando el lector (la primera vez tarda un poco más)</p>
        <div class="progreso-ocr"><i id="prog"></i></div>
        <button class="btn" id="saltar">Escribir a mano</button>
      </div>`);
    let cancelado = false;
    $('#saltar', el).onclick = () => { cancelado = true; s.leido = true; pasoDatos(); };
    const prog = (base) => (p) => { const i = $('#prog', el); if (i) i.style.width = Math.round((base + p * 50)) + '%'; };
    try {
      const etapa = () => $('#etapa', el);
      const fOrig = s.frenteOrig || s.frente, rOrig = s.reversoOrig || s.reverso;
      const buena = (x) => x && x.clave && x.seccion;
      let gF = '', gR = '', r = null;
      // 1) Con internet: lector de Google (mucho más preciso con fotos reales)
      if (navigator.onLine) {
        if (etapa()) etapa().textContent = 'Leyendo con Google…';
        const i = $('#prog', el); if (i) i.style.width = '35%';
        // Se aprovecha la lectura que ya iba adelantada; si falló o no había, se lee ahora (una vez más)
        const lado = async (pre, orig) => { let t = pre ? await pre : null; if (t === null && !cancelado) t = await leerLado(orig); return t; };
        const [a, b] = await Promise.all([lado(s.preF, fOrig), rOrig ? lado(s.preR, rOrig) : '']);
        gF = a || ''; gR = b || '';
        if (a !== null || b !== null) r = parseINE(gF, gR);
        if (cancelado) return;
      }
      // 2) Sin internet o si faltó algo: lector del celular, y se combinan ambas lecturas
      if (!buena(r)) try {
        if (etapa()) etapa().textContent = navigator.onLine ? 'Revisando con el lector del celular…' : 'Leyendo el frente (sin internet)…';
        const tf = await conLimite(leerImagen(fOrig, prog(0)), 120000);
        if (cancelado) return;
        if (etapa()) etapa().textContent = 'Leyendo el reverso…';
        const tr = rOrig ? await conLimite(leerImagen(rOrig, prog(50)), 120000) : '';
        if (cancelado) return;
        r = parseINE([gF, tf].join('\n'), [gR, tr].join('\n'));
        if (!buena(r) && !cancelado) {
          if (etapa()) etapa().textContent = 'Revisando otra vez para mayor precisión…';
          const tf2 = await conLimite(leerImagen(fOrig, null, false), 120000);
          if (cancelado) return;
          r = parseINE([gF, tf, tf2].join('\n'), [gR, tr].join('\n'));
        }
      } catch (e) {
        if (!r) throw e; // si Google ya leyó algo, se conserva
        console.warn('Lector del celular falló:', e.message);
      }
      if (!r) r = parseINE('', '');
      for (const k of ['nombre', 'paterno', 'materno', 'clave', 'curp', 'seccion', 'domicilio']) if (r[k]) s.d[k] = r[k];
      s.avisos = r.avisos;
      const faltan = ['clave', 'seccion'].filter((k) => !r[k]);
      if (faltan.length) s.avisos.unshift(`No se pudo leer: ${faltan.map((k) => (k === 'clave' ? 'clave de elector' : 'sección')).join(' y ')}. Escríbalo viendo la credencial.`);
    } catch (e) {
      if (cancelado) return;
      s.avisos = ['No se pudo leer la credencial automáticamente. Escriba los datos viendo la INE.'];
      console.error(e);
    }
    s.leido = true;
    pasoDatos();
  }

  function aBase64(blob) {
    return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); });
  }
  function conLimite(promesa, ms) {
    return Promise.race([promesa, new Promise((_, rej) => setTimeout(() => rej(new Error('tardó demasiado')), ms))]);
  }

  function infoSeccion() {
    const n = parseInt(s.d.seccion, 10);
    if (!s.d.seccion) return { ok: false, msg: 'Escriba la sección (4 dígitos)' };
    const cas = porSeccion.get(n);
    if (!(n >= 1 && n <= 9999)) return { ok: false, msg: 'La sección debe ser de 4 dígitos' };
    // Fuera de su zona también se registra: cuenta para su estructura
    if (!cas) return { ok: true, msg: `Sección ${sec4(n)} · se registra y cuenta para su equipo`, casillas: [] };
    const c = cas[0];
    const df = cas.find((x) => x.distrito_federal);
    return { ok: true, msg: `${c.municipio} · Distrito local ${c.distrito}${df ? ' · Federal ' + df.distrito_federal : ''} · ${cas.length} casilla${cas.length > 1 ? 's' : ''}`, casillas: cas };
  }

  function pasoDatos() {
    render(el, html`
      ${pasos(3)}
      <div class="paso-titulo">Revise los datos</div>
      <p class="muted">Compare con la credencial y corrija lo que esté mal.</p>
      ${s.avisos.map((a) => html`<div class="aviso ambar">⚠️ ${a}</div>`)}
      ${s.frenteURL ? html`<details class="tarjeta" style="padding:10px 14px"><summary>Ver fotos</summary><div class="fotos-dlg" style="margin-top:8px"><img src="${s.frenteURL}" alt="Frente">${s.reversoURL ? html`<img src="${s.reversoURL}" alt="Reverso">` : ''}</div></details>` : ''}
      <div class="tarjeta">
        <label class="campo"><span>Clave de elector (18 caracteres) *</span>
          <input type="text" class="mono" id="clave" maxlength="18" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${s.d.clave}">
          <div class="ayuda" id="clave-ayuda"></div></label>
        <label class="campo"><span>Sección (4 dígitos) *</span>
          <input type="tel" inputmode="numeric" class="mono" id="seccion" maxlength="4" autocomplete="off" value="${s.d.seccion}">
          <div class="ayuda" id="sec-ayuda"></div></label>
        <label class="campo"><span>Nombre(s) *</span><input type="text" id="nombre" autocapitalize="characters" value="${s.d.nombre}"></label>
        <div class="grid2">
          <label class="campo"><span>Apellido paterno</span><input type="text" id="paterno" autocapitalize="characters" value="${s.d.paterno}"></label>
          <label class="campo"><span>Apellido materno</span><input type="text" id="materno" autocapitalize="characters" value="${s.d.materno}"></label>
        </div>
        <label class="campo"><span>CURP</span><input type="text" class="mono" id="curp" maxlength="18" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${s.d.curp}">
          <div class="ayuda" id="curp-ayuda"></div></label>
        <label class="campo"><span>Domicilio</span><textarea id="domicilio" autocapitalize="characters">${s.d.domicilio}</textarea></label>
      </div>
      <div class="acciones-pie">
        <button class="btn grande" id="atras">Atrás</button>
        <button class="btn grande primario" id="sig">Siguiente</button>
      </div>`);

    const upd = () => {
      for (const k of ['nombre', 'paterno', 'materno', 'domicilio']) s.d[k] = $('#' + k, el).value.toUpperCase();
      s.d.clave = $('#clave', el).value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      s.d.curp = $('#curp', el).value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      s.d.seccion = $('#seccion', el).value.replace(/\D/g, '');
      const ci = $('#clave', el), ca = $('#clave-ayuda', el);
      const cOk = claveValida(s.d.clave);
      ci.className = 'mono ' + (s.d.clave ? (cOk && !s.duplicada ? 'ok' : 'mal') : '');
      ca.className = 'ayuda ' + (s.d.clave ? (cOk && !s.duplicada ? 'ok' : 'mal') : '');
      ca.textContent = !s.d.clave ? '6 letras, 8 números, H o M, 3 números' : s.duplicada ? '⛔ Esta clave YA está registrada' : cOk ? '✓ Clave con formato correcto' : `Formato incorrecto (${s.d.clave.length}/18)`;
      const si = $('#seccion', el), sa = $('#sec-ayuda', el);
      const inf = infoSeccion();
      si.className = 'mono ' + (s.d.seccion ? (inf.ok ? 'ok' : 'mal') : '');
      sa.className = 'ayuda ' + (s.d.seccion ? (inf.ok ? 'ok' : 'mal') : '');
      sa.textContent = s.d.seccion ? (inf.ok ? '✓ ' + inf.msg : inf.msg) : '';
      const ui = $('#curp', el), ua = $('#curp-ayuda', el);
      const uOk = curpValida(s.d.curp);
      ui.className = 'mono ' + (s.d.curp ? (uOk ? 'ok' : 'mal') : '');
      ua.className = 'ayuda ' + (s.d.curp ? (uOk ? 'ok' : 'mal') : '');
      ua.textContent = !s.d.curp ? '' : uOk ? '✓ CURP correcta' : RE_CURP.test(s.d.curp) ? 'Revise: un carácter parece mal leído' : `Formato incorrecto (${s.d.curp.length}/18)`;
    };
    let tChk;
    const revisarDuplicada = () => {
      clearTimeout(tChk);
      s.duplicada = false;
      if (!claveValida(s.d.clave) || !navigator.onLine) return;
      const clave = s.d.clave;
      tChk = setTimeout(async () => {
        try {
          const r = await api('/registros/existe?clave=' + encodeURIComponent(clave));
          if (clave === s.d.clave) { s.duplicada = r.existe; upd(); }
        } catch { /* sin red: se revisa al sincronizar */ }
      }, 400);
    };
    $$('input,textarea', el).forEach((i) => i.addEventListener('input', () => { upd(); if (i.id === 'clave') revisarDuplicada(); }));
    upd(); revisarDuplicada();

    $('#atras', el).onclick = () => (s.frente ? pasoFoto('reverso') : pasoFoto('frente'));
    $('#sig', el).onclick = () => {
      upd();
      const err = [];
      if (!claveValida(s.d.clave)) err.push('la clave de elector');
      if (!infoSeccion().ok) err.push('la sección');
      if (!s.d.nombre.trim()) err.push('el nombre');
      if (s.d.curp && !RE_CURP.test(s.d.curp)) err.push('la CURP (o déjela vacía)');
      if (err.length) return toast('Revise ' + err.join(', '), 'mal');
      if (s.duplicada) return toast('Esa clave de elector ya está registrada', 'mal');
      pasoRol();
    };
  }

  function pasoRol() {
    const inf = infoSeccion();
    const todas = inf.casillas || [];
    // Casillas de varios procesos electorales: el capturador elige de cuál
    const procesos = [...new Set(todas.map(procesoDe))].sort();
    if (s.casilla_id) s.proceso = procesoDe({ id: s.casilla_id });
    if (!procesos.includes(s.proceso)) s.proceso = procesoPreferido(procesos);
    const cas = todas.filter((c) => procesoDe(c) === s.proceso);
    if (s.casilla_id && !cas.some((c) => c.id === s.casilla_id)) s.casilla_id = null;
    const necesitaCalidad = ['RC', 'RG'].includes(s.rol);
    if (s.rol === 'RC' && !s.casilla_id) {
      const b = cas.find((c) => /^B/.test(c.tipo)) || cas[0];
      s.casilla_id = b ? b.id : null; // preselecciona la básica B1
    }
    render(el, html`
      ${pasos(4)}
      <div class="paso-titulo">¿Cómo nos va a ayudar?</div>
      <p class="muted">${[s.d.nombre, s.d.paterno, s.d.materno].filter(Boolean).join(' ')} · Sección ${sec4(s.d.seccion)}</p>
      <div class="opciones" id="roles">
        ${ROLES.map(([v, t, sub]) => html`<button class="opcion ${s.rol === v ? 'sel' : ''}" data-rol="${v}">${t}<small>${sub}</small></button>`)}
      </div>
      ${necesitaCalidad ? html`
        <h3>¿Propietario o suplente?</h3>
        <div class="opciones" style="grid-template-columns:1fr 1fr">
          <button class="opcion ${s.calidad === 'propietario' ? 'sel' : ''}" data-cal="propietario">Propietario</button>
          <button class="opcion ${s.calidad === 'suplente' ? 'sel' : ''}" data-cal="suplente">Suplente</button>
        </div>` : ''}
      ${s.rol === 'RC' ? html`
        ${procesos.length > 1 ? html`<h3>¿De qué elección es la casilla?</h3>
        <div class="opciones" style="grid-template-columns:1fr 1fr">${procesos.map((p) => html`<button class="opcion ${s.proceso === p ? 'sel' : ''}" data-proc="${p}">${nombreProceso(p)}</button>`)}</div>` : ''}
        <h3>Casilla${procesos.length > 1 ? html` <span class="small muted">(${nombreProceso(s.proceso)})</span>` : ''}</h3>
        <div class="casillas-lista">
          ${cas.map((c) => html`<button class="opcion casilla-op ${s.casilla_id === c.id ? 'sel' : ''}" data-cas="${c.id}">
            <b>${sec4(c.seccion)} ${c.tipo}${/^B/.test(c.tipo) ? ' · Básica' : ''}</b><small>${c.ubicacion || ''}${c.domicilio ? ' — ' + c.domicilio : ''}</small></button>`)}
        </div>` : ''}
      <label class="campo"><span>Teléfono (10 dígitos)</span>
        <input type="tel" inputmode="numeric" id="tel" maxlength="14" value="${s.d.telefono}" placeholder="443 123 4567"></label>
      <label class="permiso ${s.permiso ? 'sel' : ''}" id="permiso-l">
        <input type="checkbox" id="permiso" ${s.permiso ? 'checked' : ''}>
        <span><b>La persona me dio su permiso</b> para guardar sus datos y la foto de su INE, para registrarla como apoyo o representante. Le expliqué para qué son.</span>
      </label>
      <div class="acciones-pie">
        <button class="btn grande" id="atras">Atrás</button>
        <button class="btn grande exito" id="guardar">Guardar</button>
      </div>`);
    const tel = () => { s.d.telefono = $('#tel', el).value; };
    $$('[data-rol]', el).forEach((b) => (b.onclick = () => { tel(); s.rol = b.dataset.rol; if (!['RC', 'RG'].includes(s.rol)) s.calidad = ''; pasoRol(); }));
    $$('[data-cal]', el).forEach((b) => (b.onclick = () => { tel(); s.calidad = b.dataset.cal; pasoRol(); }));
    $$('[data-proc]', el).forEach((b) => (b.onclick = () => { tel(); s.proceso = b.dataset.proc; s.casilla_id = null; pasoRol(); }));
    $$('[data-cas]', el).forEach((b) => (b.onclick = () => { tel(); s.casilla_id = b.dataset.cas; pasoRol(); }));
    $('#permiso', el).onchange = (e) => { s.permiso = e.target.checked; $('#permiso-l', el).classList.toggle('sel', s.permiso); };
    $('#atras', el).onclick = () => { tel(); pasoDatos(); };
    $('#guardar', el).onclick = async () => {
      tel();
      const t = s.d.telefono.replace(/\D/g, '');
      if (!s.rol) return toast('Seleccione cómo va a ayudar', 'mal');
      if (['RC', 'RG'].includes(s.rol) && !s.calidad) return toast('Seleccione propietario o suplente', 'mal');
      if (s.rol === 'RC' && !s.casilla_id) return toast('Seleccione la casilla', 'mal');
      if (t && t.length !== 10) return toast('El teléfono debe tener 10 dígitos', 'mal');
      if (!s.permiso) return toast('Falta marcar el permiso de la persona', 'mal');
      $('#guardar', el).disabled = true;
      try { localStorage.setItem(ROL_KEY, s.rol); } catch { /* */ }
      await guardar();
    };
  }

  async function guardar() {
    const id = previo ? previo.uuid : uuid();
    const datos = {
      uuid: id, ...s.d, telefono: s.d.telefono.replace(/\D/g, ''), seccion: parseInt(s.d.seccion, 10),
      rol: s.rol, calidad: ['RC', 'RG'].includes(s.rol) ? s.calidad : null,
      casilla_id: s.rol === 'RC' ? s.casilla_id : null, consentimiento: true, capturado_at: new Date().toISOString(),
    };
    try {
      // Siempre se guarda primero en el celular; luego se envía cuando haya señal.
      await pendientePut({ uuid: id, datos, frente: s.frente, reverso: s.reverso, estado: 'pendiente', creado: Date.now(), nombre: [s.d.nombre, s.d.paterno].join(' ') });
    } catch (e) {
      toast('No se pudo guardar en el celular: ' + e.message, 'mal');
      $('#guardar', el).disabled = false;
      return;
    }
    limpiar();
    const enLinea = navigator.onLine;
    render(el, html`
      <div class="tarjeta centro" style="padding:28px 16px">
        <div style="font-size:4rem">✅</div>
        <div class="paso-titulo">¡Registro guardado!</div>
        <p class="muted" id="estado-envio">${enLinea ? 'Enviando al sistema…' : 'Sin internet: se enviará solo cuando haya señal.'}</p>
      </div>
      <button class="btn enorme primario bloque" id="otra"><span class="ico">➕</span>Registrar otra persona</button>
      <p></p>
      <button class="btn grande bloque" id="inicio">Ir al inicio</button>`);
    $('#otra', el).onclick = () => iniciarCaptura(el, ctx, alTerminar, null, { abrir: true });
    $('#inicio', el).onclick = () => alTerminar();
    if (enLinea) {
      await sincronizar();
      const { pendienteGet } = await import('./store.js');
      const p = await pendienteGet(id);
      const e = $('#estado-envio', el);
      if (!e) return;
      if (!p) e.innerHTML = '<span class="etq ok">Enviado ✓</span>';
      else if (p.estado === 'duplicada') e.innerHTML = '<span class="etq mal">Clave repetida: ya estaba registrada</span>';
      else if (p.estado === 'error') e.textContent = '⚠️ ' + p.error;
      else e.textContent = 'Señal débil: se enviará solo más tarde.';
    }
  }

  if (previo) {
    // Corregir un registro guardado que el sistema rechazó
    const d = previo.datos;
    Object.assign(s.d, { nombre: d.nombre || '', paterno: d.paterno || '', materno: d.materno || '', clave: d.clave || '',
      curp: d.curp || '', seccion: d.seccion ? sec4(d.seccion) : '', domicilio: d.domicilio || '', telefono: d.telefono || '' });
    Object.assign(s, { rol: d.rol, calidad: d.calidad || '', casilla_id: d.casilla_id, frente: previo.frente, reverso: previo.reverso, leido: true });
    if (s.frente) s.frenteURL = URL.createObjectURL(s.frente);
    if (s.reverso) s.reversoURL = URL.createObjectURL(s.reverso);
    s.avisos = previo.error ? [previo.error] : [];
    pasoDatos();
  } else pasoFoto('frente', abrir);
}
