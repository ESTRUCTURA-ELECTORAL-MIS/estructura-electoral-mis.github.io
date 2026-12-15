// Gestiones del MIS — registro de las gestiones realizadas (fecha, lugar, solicitante, avances, fotos y documentos).
// Vive en la misma base que la estructura (mismos usuarios y contraseñas). Las fotos y documentos se guardan en la base
// por partes (máx. 1.5 MB por fila), comprimidos desde el celular.

function fallo(status, msg, code) { const e = new Error(msg); e.status = status; e.code = code; return e; }
const ahora = () => new Date().toISOString();
const MX_OFFSET = 6 * 3600 * 1000;
const hoyMX = () => new Date(Date.now() - MX_OFFSET).toISOString().slice(0, 10);
const limpio = (s, max = 200) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim().slice(0, max);
const linea = (s, max = 200) => limpio(s, max).replace(/[\r\n\t]+/g, ' ');
const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const soloTel = (s) => String(s || '').replace(/\D/g, '').slice(-10);
const RE_UUID = /^[0-9a-f-]{36}$/i;
const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

// Tipos de apoyo o gestión (los viejos 'servicios', 'apoyo' y 'seguridad' se siguen aceptando)
export const TIPOS = ['salud', 'juridica', 'mesa', 'cena', 'siniestro', 'despensa', 'vivienda', 'educacion', 'economico', 'funerario', 'obra', 'tramite',
  'evento', 'empleo', 'campo', 'deporte', 'servicios', 'apoyo', 'seguridad', 'otro'];
export const ESTADOS = ['recibida', 'proceso', 'resuelta', 'noprocede'];
const PARTE = 1500 * 1024;               // bytes por fila
const MAX_ARCHIVO = 12 * 1024 * 1024;    // 12 MB por archivo
const MAX_ARCHIVOS = 40;                 // por gestión
const JEFES = ['admin', 'estatal', 'distrito', 'federal', 'municipal'];

const desdeB64 = (s) => { const b = atob(String(s || '')); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
function aB64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
const fechaOk = (f) => { const s = String(f || ''); return RE_FECHA.test(s) && !isNaN(Date.parse(s)) && s >= '2000-01-01' && s <= '2100-01-01' ? s : ''; };
const coord = (x, max) => { const n = Number(x); return x !== '' && x != null && isFinite(n) && Math.abs(n) <= max ? Math.round(n * 1e6) / 1e6 : null; };

export const metodosGestiones = {
  tablasGestiones() {
    this.sql.exec(`
CREATE TABLE IF NOT EXISTS gestiones (id INTEGER PRIMARY KEY AUTOINCREMENT, uuid TEXT NOT NULL UNIQUE, titulo TEXT, tipo TEXT, estado TEXT, fecha TEXT,
  solicitante TEXT DEFAULT '', telefono TEXT DEFAULT '', municipio TEXT DEFAULT '', localidad TEXT DEFAULT '', seccion INTEGER, distrito INTEGER, distrito_federal INTEGER,
  dependencia TEXT DEFAULT '', descripcion TEXT DEFAULT '', beneficiados INTEGER DEFAULT 0, lat REAL, lng REAL,
  capturador_id INTEGER, capturador TEXT, creado TEXT, actualizado TEXT DEFAULT '', archivos INTEGER DEFAULT 0, portada INTEGER, notas INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS ix_ges_cap ON gestiones(capturador_id, id);
CREATE INDEX IF NOT EXISTS ix_ges_mun ON gestiones(municipio, id);
CREATE INDEX IF NOT EXISTS ix_ges_dis ON gestiones(distrito, id);
CREATE TABLE IF NOT EXISTS gestion_notas (id INTEGER PRIMARY KEY AUTOINCREMENT, uuid TEXT NOT NULL UNIQUE, gestion_id INTEGER, fecha TEXT, texto TEXT, estado TEXT DEFAULT '',
  usuario TEXT, usuario_id INTEGER, creado TEXT);
CREATE INDEX IF NOT EXISTS ix_gnot ON gestion_notas(gestion_id);
CREATE TABLE IF NOT EXISTS gestion_archivos (id INTEGER PRIMARY KEY AUTOINCREMENT, uuid TEXT NOT NULL UNIQUE, gestion_id INTEGER, nota_uuid TEXT DEFAULT '', nombre TEXT, tipo TEXT,
  tamano INTEGER, partes INTEGER, mini BLOB, usuario TEXT, usuario_id INTEGER, creado TEXT);
CREATE INDEX IF NOT EXISTS ix_garc ON gestion_archivos(gestion_id);
CREATE TABLE IF NOT EXISTS gestion_partes (archivo_id INTEGER, parte INTEGER, data BLOB, PRIMARY KEY (archivo_id, parte));
`);
    const cols = this.sql.exec('PRAGMA table_info(gestiones)').toArray().map((c) => c.name);
    if (!cols.includes('subtipo')) this.sql.exec("ALTER TABLE gestiones ADD COLUMN subtipo TEXT DEFAULT ''; ALTER TABLE gestiones ADD COLUMN cantidad INTEGER DEFAULT 0;");
    // Quién realizó la gestión (puede ser distinto de quien la capturó). Las ya registradas quedan a nombre de quien las capturó.
    if (!cols.includes('gestor_id')) {
      this.sql.exec(`ALTER TABLE gestiones ADD COLUMN gestor_id INTEGER; ALTER TABLE gestiones ADD COLUMN gestor TEXT DEFAULT '';
        UPDATE gestiones SET gestor_id = capturador_id, gestor = COALESCE((SELECT COALESCE(NULLIF(u.nombre, ''), u.usuario) FROM usuarios u WHERE u.id = gestiones.capturador_id), capturador);
        CREATE INDEX IF NOT EXISTS ix_ges_gestor ON gestiones(gestor_id, id);`);
    }
  },

  accionesGestiones() {
    const ADMIN_G = ['admin', 'estatal', 'municipal'];
    const acciones = {
      gInicio: { f: (u) => this.gInicio(u) },
      gGuardar: { f: (u, d) => this.gGuardar(u, d) },
      gArchivo: { f: (u, d) => this.gArchivo(u, d) },
      gNota: { f: (u, d) => this.gNota(u, d) },
      gLista: { f: (u, d) => this.gLista(u, d) },
      gDetalle: { f: (u, d) => this.gDetalle(u, d) },
      gVerArchivo: { f: (u, d) => this.gVerArchivo(u, d) },
      gEditar: { f: (u, d) => this.gEditar(u, d) },
      gBorrar: { f: (u, d) => this.gBorrar(u, d) },
      gBorrarArchivo: { f: (u, d) => this.gBorrarArchivo(u, d) },
      gResumen: { f: (u, d) => this.gResumen(u, d) },
      gExportar: { f: (u, d) => this.gExportar(u, d) },
      gPersonas: { f: (u) => this.gPersonas(u) },
      // Usuarios gestores (solo entran a esta app)
      gGestores: { roles: ADMIN_G, f: (u) => this.gGestores(u) },
      gCrearGestor: { roles: ADMIN_G, f: (u, d) => this.gCrearGestor(u, d) },
      gEditarGestor: { roles: ADMIN_G, f: (u, d) => this.gEditarGestor(u, d) },
      gResetGestor: { roles: ADMIN_G, f: (u, d) => this.gResetGestor(u, d) },
    };
    for (const [k, v] of Object.entries(acciones)) if (!k.endsWith('Gestor') && k !== 'gGestores') v.gestor = true;
    return acciones;
  },
  gPuedeElegir(u) { return JEFES.includes(u.rol); },
  nombreDe(x) { return (x && (x.nombre || x.usuario)) || ''; },

  // Personas a quienes se puede atribuir una gestión: el propio usuario y, para responsables, los gestores y jefes de su zona
  gPersonas(u) {
    if (!this.gPuedeElegir(u)) return { lista: [{ id: u.id, nombre: this.nombreDe(u), usuario: u.usuario, rol: u.rol }] };
    const filas = this.q(`SELECT id, usuario, nombre, rol, municipio, distrito, distrito_federal FROM usuarios WHERE activo = 1 AND rol IN ('gestor','admin','estatal','municipal','distrito','federal') ORDER BY nombre, usuario`)
      .filter((x) => x.id === u.id || u.rol === 'admin' || u.rol === 'estatal' || (x.rol === 'gestor' && (!x.municipio || this.gGestorEnZona(u, x))));
    return { lista: filas.map((x) => ({ id: x.id, nombre: this.nombreDe(x), usuario: x.usuario, rol: x.rol })) };
  },
  gGestorEnZona(u, x) {
    if (u.rol === 'admin' || u.rol === 'estatal') return true;
    if (u.rol === 'municipal') return x.municipio === u.municipio;
    if (u.rol === 'distrito') return !!this.uno('SELECT 1 x FROM secciones WHERE municipio = ? AND distrito = ? LIMIT 1', x.municipio, u.distrito);
    if (u.rol === 'federal') return !!this.uno('SELECT 1 x FROM secciones WHERE municipio = ? AND distrito_federal = ? LIMIT 1', x.municipio, u.distrito_federal);
    return false;
  },
  // Quién realizó: el usuario mismo, o (si es responsable) la persona que eligió
  gQuien(u, d, previo) {
    const id = parseInt(d.gestor_id, 10);
    if (previo && (!id || id === (previo.gestor_id || previo.capturador_id))) return { id: previo.gestor_id || previo.capturador_id, nombre: previo.gestor || previo.capturador };
    if (!id || id === u.id || !this.gPuedeElegir(u)) return { id: u.id, nombre: this.nombreDe(u) };
    const x = this.uno('SELECT id, usuario, nombre, rol, municipio, activo FROM usuarios WHERE id = ?', id);
    if (!x) throw fallo(400, 'La persona que realizó la gestión no existe');
    if (!(this.gPersonas(u).lista.some((p) => p.id === x.id))) throw fallo(403, 'No puede atribuir gestiones a esa persona');
    return { id: x.id, nombre: this.nombreDe(x) };
  },

  // ---------- Usuarios gestores ----------
  gGestorVisible(u, x) { return x && x.rol === 'gestor' && (u.rol !== 'municipal' || x.municipio === u.municipio); },
  gGestores(u) {
    const filas = this.q(`SELECT u.id, u.usuario, u.nombre, u.telefono, u.municipio, u.activo, u.ultimo_acceso, u.creado,
      (SELECT COUNT(*) FROM gestiones g WHERE g.gestor_id = u.id) gestiones, (SELECT MAX(fecha) FROM gestiones g WHERE g.gestor_id = u.id) ultima
      FROM usuarios u WHERE u.rol = 'gestor' ${u.rol === 'municipal' ? 'AND u.municipio = ?' : ''} ORDER BY u.activo DESC, u.nombre`, ...(u.rol === 'municipal' ? [u.municipio] : []));
    return { lista: filas.map((x) => ({ ...x, activo: Number(x.activo) === 1 })) };
  },
  async gCrearGestor(u, d) {
    const nombre = linea(d.nombre, 100);
    if (nombre.length < 3) throw fallo(400, 'Escriba el nombre completo del gestor');
    const municipio = u.rol === 'municipal' ? u.municipio : norm(linea(d.municipio, 80));
    if (municipio && !this.uno('SELECT 1 x FROM secciones WHERE municipio = ? LIMIT 1', municipio)) throw fallo(400, 'Elija un municipio de la lista');
    return this.crearUsuarioGestor(u, { ...d, nombre, municipio });
  },
  gEditarGestor(u, d) {
    const x = this.uno('SELECT * FROM usuarios WHERE id = ?', Number(d.id) || 0);
    if (!this.gGestorVisible(u, x)) throw fallo(404, 'No se encontró el gestor');
    const nombre = d.nombre !== undefined ? linea(d.nombre, 100) : x.nombre;
    if (nombre.length < 3) throw fallo(400, 'Escriba el nombre completo');
    const municipio = u.rol === 'municipal' ? u.municipio : d.municipio !== undefined ? norm(linea(d.municipio, 80)) : x.municipio;
    if (municipio && !this.uno('SELECT 1 x FROM secciones WHERE municipio = ? LIMIT 1', municipio)) throw fallo(400, 'Elija un municipio de la lista');
    const activo = d.activo === undefined ? Number(x.activo) : (d.activo ? 1 : 0);
    this.run('UPDATE usuarios SET nombre = ?, telefono = ?, municipio = ?, activo = ?, tv = tv + ? WHERE id = ?', nombre,
      d.telefono !== undefined ? soloTel(d.telefono) : x.telefono, municipio || '', activo, !activo && Number(x.activo) ? 1 : 0, x.id);
    if (nombre !== x.nombre) this.run('UPDATE gestiones SET gestor = ? WHERE gestor_id = ?', nombre, x.id);
    this.bitacora(u, 'editar_gestor', x.usuario + (activo ? '' : ' (desactivado)'));
    return {};
  },
  async gResetGestor(u, d) {
    const x = this.uno('SELECT * FROM usuarios WHERE id = ?', Number(d.id) || 0);
    if (!this.gGestorVisible(u, x)) throw fallo(404, 'No se encontró el gestor');
    return this.resetUsuarioGestor(u, x);
  },

  // Quién ve qué: admin y coordinador estatal, todo; responsables, su zona y lo suyo; los demás, solo lo que ellos registraron
  gAlcance(u, a = '') {
    if (u.rol === 'admin' || u.rol === 'estatal') return { w: '1=1', p: [] };
    const mio = `${a}capturador_id = ? OR ${a}gestor_id = ?`;
    if (u.rol === 'distrito' && u.distrito != null) return { w: `(${a}distrito = ? OR ${mio})`, p: [u.distrito, u.id, u.id] };
    if (u.rol === 'federal' && u.distrito_federal) return { w: `(${a}distrito_federal = ? OR ${mio})`, p: [u.distrito_federal, u.id, u.id] };
    if (u.rol === 'municipal' && u.municipio) return { w: `(${a}municipio = ? OR ${mio})`, p: [u.municipio, u.id, u.id] };
    return { w: `(${mio})`, p: [u.id, u.id] };
  },
  gVisible(u, g) {
    if (!g) return false;
    if (u.rol === 'admin' || u.rol === 'estatal' || g.capturador_id === u.id || g.gestor_id === u.id) return true;
    if (u.rol === 'distrito') return u.distrito != null && Number(g.distrito) === Number(u.distrito);
    if (u.rol === 'federal') return !!u.distrito_federal && Number(g.distrito_federal) === Number(u.distrito_federal);
    if (u.rol === 'municipal') return !!u.municipio && g.municipio === u.municipio;
    return false;
  },
  gPuedeEditar(u, g) { return u.rol === 'admin' || u.rol === 'estatal' || g.capturador_id === u.id || (JEFES.includes(u.rol) && this.gVisible(u, g)); },
  gPorUuid(uuid) { return RE_UUID.test(String(uuid || '')) ? this.uno('SELECT * FROM gestiones WHERE uuid = ?', String(uuid)) : null; },
  gPorId(id) { return this.uno('SELECT * FROM gestiones WHERE id = ?', Number(id) || 0); },

  gMunicipios() {
    if (!this.memo.gMun) this.memo.gMun = this.q('SELECT DISTINCT municipio FROM secciones WHERE municipio <> \'\' ORDER BY municipio').map((x) => x.municipio);
    return this.memo.gMun;
  },
  gInicio(u) {
    return { user: this.publico(u), municipios: this.gMunicipios(), tipos: TIPOS, estados: ESTADOS, hoy: hoyMX(), solo: !!this.env.SOLO_GESTIONES };
  },

  // Zona (distrito, distrito federal) a partir de la sección, o del municipio si cae en un solo distrito
  gZona(municipio, seccion) {
    if (seccion) {
      const s = this.uno('SELECT distrito, municipio, distrito_federal FROM secciones WHERE seccion = ?', seccion);
      if (s) return { distrito: s.distrito, distrito_federal: s.distrito_federal || null, municipio: municipio || s.municipio };
    }
    if (municipio) {
      const z = this.q('SELECT DISTINCT distrito, distrito_federal FROM secciones WHERE municipio = ? LIMIT 2', municipio);
      if (z.length === 1) return { distrito: z[0].distrito, distrito_federal: z[0].distrito_federal || null, municipio };
    }
    return { distrito: null, distrito_federal: null, municipio };
  },
  gDatos(d, previo = {}) {
    const titulo = linea(d.titulo ?? previo.titulo, 160);
    if (!titulo) throw fallo(400, 'Escriba de qué se trata la gestión');
    const tipo = TIPOS.includes(d.tipo) ? d.tipo : (previo.tipo || 'otro');
    const estado = ESTADOS.includes(d.estado) ? d.estado : (previo.estado || 'recibida');
    const fecha = fechaOk(d.fecha ?? previo.fecha) || hoyMX();
    let municipio = norm(linea(d.municipio ?? previo.municipio, 80));
    const seccion = parseInt(d.seccion ?? previo.seccion, 10) > 0 ? parseInt(d.seccion ?? previo.seccion, 10) : null;
    const z = this.gZona(municipio, seccion);
    municipio = z.municipio || '';
    return {
      titulo, tipo, estado, subtipo: linea(d.subtipo ?? previo.subtipo, 120),
      cantidad: Math.max(0, Math.min(1e7, parseInt(d.cantidad ?? previo.cantidad, 10) || 0)), fecha, municipio, seccion, distrito: z.distrito, distrito_federal: z.distrito_federal,
      solicitante: linea(d.solicitante ?? previo.solicitante, 160), telefono: soloTel(d.telefono ?? previo.telefono),
      localidad: linea(d.localidad ?? previo.localidad, 160), dependencia: linea(d.dependencia ?? previo.dependencia, 200),
      descripcion: limpio(d.descripcion ?? previo.descripcion, 5000),
      beneficiados: Math.max(0, Math.min(1e7, parseInt(d.beneficiados ?? previo.beneficiados, 10) || 0)),
      lat: d.lat !== undefined ? coord(d.lat, 90) : previo.lat ?? null, lng: d.lng !== undefined ? coord(d.lng, 180) : previo.lng ?? null,
    };
  },

  // Alta (se puede reenviar sin duplicar: el celular manda siempre el mismo uuid)
  gGuardar(u, d) {
    const uuid = String(d.uuid || '');
    if (!RE_UUID.test(uuid)) throw fallo(400, 'Falta el identificador de la gestión');
    const ya = this.gPorUuid(uuid);
    if (ya) return { id: ya.id, ya: true };
    const x = this.gDatos(d);
    const quien = this.gQuien(u, d);
    this.run(`INSERT INTO gestiones (gestor_id, gestor, uuid, titulo, tipo, subtipo, cantidad, estado, fecha, solicitante, telefono, municipio, localidad, seccion, distrito, distrito_federal, dependencia,
      descripcion, beneficiados, lat, lng, capturador_id, capturador, creado) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      quien.id, quien.nombre, uuid, x.titulo, x.tipo, x.subtipo, x.cantidad, x.estado, x.fecha, x.solicitante, x.telefono, x.municipio, x.localidad, x.seccion, x.distrito, x.distrito_federal, x.dependencia,
      x.descripcion, x.beneficiados, x.lat, x.lng, u.id, u.usuario, ahora());
    const g = this.gPorUuid(uuid);
    this.bitacora(u, 'gestion_nueva', `#${g.id} ${x.titulo}`);
    return { id: g.id, status: 201 };
  },

  gEditar(u, d) {
    const g = this.gPorId(d.id);
    if (!g || !this.gVisible(u, g)) throw fallo(404, 'No se encontró la gestión');
    if (!this.gPuedeEditar(u, g)) throw fallo(403, 'Solo quien la registró o su responsable puede cambiarla');
    const x = this.gDatos(d, g);
    const quien = this.gQuien(u, d, g);
    this.run(`UPDATE gestiones SET gestor_id=?, gestor=?, titulo=?, tipo=?, subtipo=?, cantidad=?, estado=?, fecha=?, solicitante=?, telefono=?, municipio=?, localidad=?, seccion=?, distrito=?, distrito_federal=?,
      dependencia=?, descripcion=?, beneficiados=?, lat=?, lng=?, actualizado=? WHERE id = ?`,
      quien.id, quien.nombre, x.titulo, x.tipo, x.subtipo, x.cantidad, x.estado, x.fecha, x.solicitante, x.telefono, x.municipio, x.localidad, x.seccion, x.distrito, x.distrito_federal,
      x.dependencia, x.descripcion, x.beneficiados, x.lat, x.lng, ahora(), g.id);
    this.bitacora(u, 'gestion_editar', `#${g.id}`);
    return this.gDetalle(u, { id: g.id });
  },

  gBorrar(u, d) {
    const g = this.gPorId(d.id);
    if (!g || !this.gVisible(u, g)) throw fallo(404, 'No se encontró la gestión');
    if (u.rol !== 'admin' && g.capturador_id !== u.id) throw fallo(403, 'Solo quien la registró o el administrador puede borrarla');
    this.ctx.storage.transactionSync(() => {
      this.run('DELETE FROM gestion_partes WHERE archivo_id IN (SELECT id FROM gestion_archivos WHERE gestion_id = ?)', g.id);
      this.run('DELETE FROM gestion_archivos WHERE gestion_id = ?', g.id);
      this.run('DELETE FROM gestion_notas WHERE gestion_id = ?', g.id);
      this.run('DELETE FROM gestiones WHERE id = ?', g.id);
    });
    this.bitacora(u, 'gestion_borrar', `#${g.id} ${g.titulo}`);
    return { borrada: true };
  },

  // Avance / seguimiento (puede cambiar el estado)
  gNota(u, d) {
    const uuid = String(d.uuid || '');
    if (!RE_UUID.test(uuid)) throw fallo(400, 'Falta el identificador del avance');
    if (this.uno('SELECT 1 x FROM gestion_notas WHERE uuid = ?', uuid)) return { ya: true };
    const g = this.gPorUuid(d.gestion_uuid) || (d.gestion_id ? this.gPorId(d.gestion_id) : null);
    if (!g) throw fallo(409, 'La gestión aún no llega al servidor', 'ESPERAR');
    if (!this.gVisible(u, g)) throw fallo(404, 'No se encontró la gestión');
    const texto = limpio(d.texto, 3000);
    const estado = ESTADOS.includes(d.estado) && d.estado !== g.estado ? d.estado : '';
    if (!texto && !estado && !d.con_archivos) throw fallo(400, 'Escriba el avance');
    const fecha = fechaOk(d.fecha) || hoyMX();
    this.run('INSERT INTO gestion_notas (uuid, gestion_id, fecha, texto, estado, usuario, usuario_id, creado) VALUES (?,?,?,?,?,?,?,?)', uuid, g.id, fecha, texto, estado, u.usuario, u.id, ahora());
    this.run(`UPDATE gestiones SET notas = notas + 1, actualizado = ?${estado ? ', estado = ?' : ''} WHERE id = ?`, ahora(), ...(estado ? [estado] : []), g.id);
    this.bitacora(u, 'gestion_avance', `#${g.id}${estado ? ' → ' + estado : ''}`);
    return { ok: true, status: 201 };
  },

  // Foto o documento (uno por petición). data y mini en base64.
  gArchivo(u, d) {
    const uuid = String(d.uuid || '');
    if (!RE_UUID.test(uuid)) throw fallo(400, 'Falta el identificador del archivo');
    if (this.uno('SELECT 1 x FROM gestion_archivos WHERE uuid = ?', uuid)) return { ya: true };
    const g = this.gPorUuid(d.gestion_uuid) || (d.gestion_id ? this.gPorId(d.gestion_id) : null);
    if (!g) throw fallo(409, 'La gestión aún no llega al servidor', 'ESPERAR');
    if (!this.gVisible(u, g)) throw fallo(404, 'No se encontró la gestión');
    if (g.archivos >= MAX_ARCHIVOS) throw fallo(400, `Una gestión puede tener hasta ${MAX_ARCHIVOS} fotos o documentos`);
    let tipo = String(d.tipo || '').toLowerCase();
    if (!/^(image\/(jpeg|png|webp|gif)|application\/pdf)$/.test(tipo)) throw fallo(400, 'Solo se aceptan fotos (JPG, PNG) o documentos PDF');
    let bytes;
    try { bytes = desdeB64(d.data); } catch { throw fallo(400, 'El archivo llegó dañado. Intente de nuevo.'); }
    if (!bytes.length) throw fallo(400, 'El archivo está vacío');
    if (bytes.length > MAX_ARCHIVO) throw fallo(400, 'El archivo es demasiado grande (máximo 12 MB)');
    // Revisa que el contenido corresponda al tipo
    const firma = (...b) => b.every((v, i) => bytes[i] === v);
    const okFirma = tipo === 'image/jpeg' ? firma(0xff, 0xd8) : tipo === 'image/png' ? firma(0x89, 0x50, 0x4e, 0x47) : tipo === 'application/pdf' ? firma(0x25, 0x50, 0x44, 0x46)
      : tipo === 'image/gif' ? firma(0x47, 0x49, 0x46) : firma(0x52, 0x49, 0x46, 0x46);
    if (!okFirma) throw fallo(400, 'El archivo no es una foto o PDF válido');
    let mini = null;
    if (d.mini) { try { const m = desdeB64(d.mini); if (m.length < 120 * 1024 && m[0] === 0xff && m[1] === 0xd8) mini = m; } catch { /* sin miniatura */ } }
    const nombre = linea(d.nombre, 120).replace(/[\\/:*?"<>|]/g, '_') || (tipo === 'application/pdf' ? 'documento.pdf' : 'foto.jpg');
    const partes = Math.ceil(bytes.length / PARTE);
    let id;
    this.ctx.storage.transactionSync(() => {
      this.run('INSERT INTO gestion_archivos (uuid, gestion_id, nota_uuid, nombre, tipo, tamano, partes, mini, usuario, usuario_id, creado) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        uuid, g.id, RE_UUID.test(String(d.nota_uuid || '')) ? String(d.nota_uuid) : '', nombre, tipo, bytes.length, partes, mini, u.usuario, u.id, ahora());
      id = this.uno('SELECT id FROM gestion_archivos WHERE uuid = ?', uuid).id;
      for (let i = 0; i < partes; i++) this.run('INSERT INTO gestion_partes (archivo_id, parte, data) VALUES (?,?,?)', id, i, bytes.subarray(i * PARTE, (i + 1) * PARTE));
      const portada = !g.portada && tipo.startsWith('image/') ? id : g.portada;
      this.run('UPDATE gestiones SET archivos = archivos + 1, portada = ? WHERE id = ?', portada, g.id);
    });
    return { id, status: 201 };
  },

  gBorrarArchivo(u, d) {
    const a = this.uno('SELECT id, gestion_id, usuario_id FROM gestion_archivos WHERE id = ?', Number(d.id) || 0);
    const g = a && this.gPorId(a.gestion_id);
    if (!g || !this.gVisible(u, g)) throw fallo(404, 'No se encontró el archivo');
    if (u.rol !== 'admin' && a.usuario_id !== u.id && g.capturador_id !== u.id) throw fallo(403, 'Solo quien lo subió puede quitarlo');
    this.ctx.storage.transactionSync(() => {
      this.run('DELETE FROM gestion_partes WHERE archivo_id = ?', a.id);
      this.run('DELETE FROM gestion_archivos WHERE id = ?', a.id);
      const otra = g.portada === a.id ? this.uno("SELECT MIN(id) id FROM gestion_archivos WHERE gestion_id = ? AND tipo LIKE 'image/%'", g.id) : null;
      this.run('UPDATE gestiones SET archivos = MAX(archivos - 1, 0), portada = ? WHERE id = ?', g.portada === a.id ? (otra && otra.id) || null : g.portada, g.id);
    });
    this.bitacora(u, 'gestion_quitar_archivo', `#${g.id}`);
    return { borrado: true };
  },

  gVerArchivo(u, d) {
    const a = this.uno('SELECT id, gestion_id, nombre, tipo, partes FROM gestion_archivos WHERE id = ?', Number(d.id) || 0);
    const g = a && this.gPorId(a.gestion_id);
    if (!g || !this.gVisible(u, g)) throw fallo(404, 'No se encontró el archivo');
    const partes = this.q('SELECT data FROM gestion_partes WHERE archivo_id = ? ORDER BY parte', a.id).map((p) => new Uint8Array(p.data));
    const total = partes.reduce((s, p) => s + p.length, 0);
    const todo = new Uint8Array(total); let o = 0;
    for (const p of partes) { todo.set(p, o); o += p.length; }
    return { nombre: a.nombre, tipo: a.tipo, data: aB64(todo) };
  },

  gPublica(g, u) {
    return { id: g.id, uuid: g.uuid, titulo: g.titulo, tipo: g.tipo, subtipo: g.subtipo || '', cantidad: g.cantidad || 0, estado: g.estado, fecha: g.fecha, solicitante: g.solicitante, telefono: g.telefono,
      municipio: g.municipio, localidad: g.localidad, seccion: g.seccion, distrito: g.distrito, dependencia: g.dependencia, descripcion: g.descripcion,
      beneficiados: g.beneficiados, lat: g.lat, lng: g.lng, capturador: g.capturador, gestor_id: g.gestor_id || g.capturador_id, gestor: g.gestor || g.capturador, creado: g.creado, actualizado: g.actualizado, archivos: g.archivos, notas: g.notas,
      mia: g.capturador_id === u.id || g.gestor_id === u.id, editable: this.gPuedeEditar(u, g), borrable: u.rol === 'admin' || g.capturador_id === u.id };
  },
  gFiltro(u, q) {
    const f = this.gAlcance(u, 'g.');
    const w = [f.w], p = [...f.p];
    if (q.mias) { w.push('(g.capturador_id = ? OR g.gestor_id = ?)'); p.push(u.id, u.id); }
    if (parseInt(q.gestor_id, 10) > 0) { w.push('g.gestor_id = ?'); p.push(parseInt(q.gestor_id, 10)); }
    if (ESTADOS.includes(q.estado)) { w.push('g.estado = ?'); p.push(q.estado); }
    if (TIPOS.includes(q.tipo)) { w.push('g.tipo = ?'); p.push(q.tipo); }
    if (q.municipio) { w.push('g.municipio = ?'); p.push(norm(q.municipio)); }
    if (fechaOk(q.desde)) { w.push('g.fecha >= ?'); p.push(q.desde); }
    if (fechaOk(q.hasta)) { w.push('g.fecha <= ?'); p.push(q.hasta); }
    const t = linea(q.q, 80);
    if (t) {
      const n = parseInt(t.replace(/^#/, ''), 10);
      if (/^#?\d+$/.test(t)) { w.push('(g.id = ? OR g.seccion = ? OR g.telefono LIKE ?)'); p.push(n, n, `%${t.replace(/\D/g, '')}%`); }
      else { w.push("(g.titulo LIKE ? OR g.subtipo LIKE ? OR g.solicitante LIKE ? OR g.descripcion LIKE ? OR g.localidad LIKE ? OR g.dependencia LIKE ? OR g.municipio LIKE ? OR g.capturador LIKE ? OR g.gestor LIKE ?)"); const l = `%${t}%`; p.push(l, l, l, l, l, l, norm(l), l, l); }
    }
    return { w: w.join(' AND '), p };
  },
  gLista(u, q) {
    const f = this.gFiltro(u, q);
    const tras = Number(q.tras) || 0;
    const filas = this.q(`SELECT g.*, a.mini FROM gestiones g LEFT JOIN gestion_archivos a ON a.id = g.portada
      WHERE ${f.w}${tras ? ' AND g.id < ?' : ''} ORDER BY g.id DESC LIMIT 25`, ...f.p, ...(tras ? [tras] : []));
    return {
      lista: filas.map((g) => ({ ...this.gPublica(g, u), mini: g.mini ? aB64(new Uint8Array(g.mini)) : '' })),
      sig: filas.length === 25 ? filas[filas.length - 1].id : 0,
      total: tras ? undefined : this.uno(`SELECT COUNT(*) n FROM gestiones g WHERE ${f.w}`, ...f.p).n,
    };
  },
  gDetalle(u, d) {
    const g = d.uuid ? this.gPorUuid(d.uuid) : this.gPorId(d.id);
    if (!g || !this.gVisible(u, g)) throw fallo(404, 'No se encontró la gestión (puede que aún no se envíe desde el celular que la registró)');
    return {
      gestion: this.gPublica(g, u),
      notas: this.q('SELECT uuid, fecha, texto, estado, usuario, creado FROM gestion_notas WHERE gestion_id = ? ORDER BY fecha, id', g.id),
      archivos: this.q('SELECT id, nota_uuid, nombre, tipo, tamano, mini, usuario, usuario_id, creado FROM gestion_archivos WHERE gestion_id = ? ORDER BY id', g.id)
        .map((a) => ({ id: a.id, nota_uuid: a.nota_uuid, nombre: a.nombre, tipo: a.tipo, tamano: a.tamano, usuario: a.usuario, creado: a.creado,
          mini: a.mini ? aB64(new Uint8Array(a.mini)) : '', borrable: u.rol === 'admin' || a.usuario_id === u.id || g.capturador_id === u.id })),
    };
  },

  gResumen(u, q) {
    const f = this.gFiltro(u, q);
    const cuenta = (campo) => this.q(`SELECT ${campo} k, COUNT(*) n, COALESCE(SUM(beneficiados),0) b FROM gestiones g WHERE ${f.w} GROUP BY ${campo} ORDER BY n DESC`, ...f.p);
    const mes = hoyMX().slice(0, 7);
    const t = this.uno(`SELECT COUNT(*) n, COALESCE(SUM(beneficiados),0) b, COALESCE(SUM(archivos),0) a, SUM(CASE WHEN substr(fecha,1,7) = ? THEN 1 ELSE 0 END) mes FROM gestiones g WHERE ${f.w}`, mes, ...f.p);
    return {
      total: t.n, beneficiados: t.b, archivos: t.a, este_mes: t.mes || 0,
      por_estado: cuenta('estado'), por_tipo: cuenta('tipo'), por_municipio: cuenta('municipio').slice(0, 60),
      por_concepto: this.q(`SELECT subtipo k, COUNT(*) n, COALESCE(SUM(cantidad),0) c FROM gestiones g WHERE ${f.w} AND subtipo <> '' GROUP BY subtipo ORDER BY n DESC LIMIT 30`, ...f.p),
      por_mes: this.q(`SELECT substr(fecha,1,7) k, COUNT(*) n FROM gestiones g WHERE ${f.w} GROUP BY k ORDER BY k DESC LIMIT 12`, ...f.p),
      por_persona: JEFES.includes(u.rol) ? this.q(`SELECT COALESCE(NULLIF(gestor, ''), capturador) k, COUNT(*) n FROM gestiones g WHERE ${f.w} GROUP BY k ORDER BY n DESC LIMIT 50`, ...f.p) : [],
    };
  },
  gExportar(u, q) {
    const f = this.gFiltro(u, q);
    const tras = Number(q.tras) || 0;
    const filas = this.q(`SELECT g.* FROM gestiones g WHERE ${f.w}${tras ? ' AND g.id < ?' : ''} ORDER BY g.id DESC LIMIT 500`, ...f.p, ...(tras ? [tras] : []));
    const ids = filas.map((g) => g.id);
    const notas = new Map();
    if (ids.length) {
      for (const n of this.q(`SELECT gestion_id, fecha, texto, estado, usuario FROM gestion_notas WHERE gestion_id IN (${ids.map(() => '?').join(',')}) ORDER BY fecha, id`, ...ids)) {
        if (!notas.has(n.gestion_id)) notas.set(n.gestion_id, []);
        notas.get(n.gestion_id).push(`${n.fecha}${n.estado ? ' [' + n.estado + ']' : ''}: ${n.texto} (${n.usuario})`);
      }
    }
    if (!tras) this.bitacora(u, 'gestion_exportar', '');
    return {
      filas: filas.map((g) => [g.id, g.fecha, g.titulo, g.tipo, g.subtipo || '', g.cantidad || '', g.estado, g.solicitante, g.telefono, g.municipio, g.localidad, g.seccion || '', g.distrito || '',
        g.dependencia, g.descripcion, g.beneficiados || 0, (notas.get(g.id) || []).join('\n'), g.archivos || 0,
        g.lat != null && g.lng != null ? `https://maps.google.com/?q=${g.lat},${g.lng}` : '', g.gestor || g.capturador, g.capturador, g.creado]),
      sig: filas.length === 500 ? filas[filas.length - 1].id : 0,
    };
  },
};
