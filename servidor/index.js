// Estructura Electoral del MIS — servidor en Cloudflare
// - Los datos (usuarios, registros, casillas, panel) viven en una base SQLite dentro de un Durable Object: rápido y consistente.
// - Google (Apps Script) conserva los expedientes con fotos de INE y una copia de cada registro en la Hoja (se envía en segundo plano).
import { DurableObject } from 'cloudflare:workers';

const cabeceras = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer' };
const respuesta = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: cabeceras });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/api/exec') {
      if (req.method !== 'POST') return respuesta({ ok: false, status: 405, error: 'Método no permitido' }, 405);
      const base = env.BASE.get(env.BASE.idFromName('principal'));
      const h = new Headers(req.headers);
      h.set('x-ip-cliente', req.headers.get('CF-Connecting-IP') || '');
      try { return await base.fetch(new Request(req, { headers: h })); } // el cuerpo pasa directo, sin procesarlo aquí
      catch (e) {
        console.error('base', e && e.message);
        // El celular conserva lo capturado y lo vuelve a enviar solo
        return respuesta({ ok: false, status: 503, error: 'El servidor está ocupado. Lo capturado se guarda en el celular y se enviará solo en un rato.', code: 'OCUPADO' }, 503);
      }
    }
    return env.ASSETS.fetch(req);
  },
};

// ---------------------------------------------------------------------------------------------
// Sin representantes de partido (RP): la estructura es del candidato independiente
const ROLES = ['firma', 'RC', 'RG', 'apoyo'];
const RE_CLAVE = /^[A-Z]{6}\d{8}[HMX]\d{3}$/;
const TIPO_REF = { gubernatura: 'Gubernatura', federal: 'Diputación federal', local: 'Diputación local' };
// Aspiraciones: cada una arma su propia estructura (sus capturadores) y solo ve lo que capturan ellos
const ASP = ['asp_federal', 'asp_local', 'asp_municipal'];
const ASP_TXT = { asp_federal: 'Aspiración a diputación federal', asp_local: 'Aspiración a diputación local', asp_municipal: 'Aspiración al ayuntamiento' };
const esAsp = (u) => !!u && ASP.includes(u.rol);
const RE_CURP = /^[A-Z][AEIOUX][A-Z]{2}\d{6}[HMX][A-Z]{2}[B-DF-HJ-NP-TV-Z]{3}[A-Z\d]\d$/;
const PROCESOS = { 2024: 'Proceso Local 2023-2024', 2025: 'Elección Judicial 2025', 2027: 'Proceso Electoral 2026-2027' };
const DIAS_SESION = 30;
const DIAS_SESION_JEFES = 7; // administradores y coordinadores: ven datos de mucha gente
const LIMITE_GOOGLE = 20;     // llamadas a Google a la vez (Google acepta ~30 por cuenta; se deja margen)
const ESPERA_LECTURA = 20000; // si en 20 s no hay turno con Google, el celular lee la INE con su propio lector
const MAX_FALLOS_IP = 40;    // intentos fallidos por dirección de internet en 15 min (muchos celulares comparten dirección)
const MX_OFFSET = 6 * 3600 * 1000; // Michoacán: UTC-6 todo el año

function fallo(status, msg, code) { const e = new Error(msg); e.status = status; e.code = code; return e; }
const ahora = () => new Date().toISOString();
const diaMX = (iso) => { const t = Date.parse(iso); return isNaN(t) ? '' : new Date(t - MX_OFFSET).toISOString().slice(0, 10); };
const hoyMX = () => new Date(Date.now() - MX_OFFSET).toISOString().slice(0, 10);
const limpio = (s, max = 200) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const mayus = (s, max) => limpio(s, max).toUpperCase();
const soloTel = (s) => String(s || '').replace(/\D/g, '').slice(-10);
const sec4 = (n) => String(n).padStart(4, '0');
const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const procesoDeId = (id) => { const m = String(id || '').match(/^(\d{4})-\d{4}-/); return m ? m[1] : '2024'; };
const tipoDeId = (id) => (id ? String(id).split('-').pop() : '');
const idCasilla = (proceso, seccion, tipo) => (proceso === '2024' ? '' : proceso + '-') + sec4(Number(seccion)) + '-' + tipo;
const seccionDeId = (id) => { const p = String(id || '').split('-'); return p.length > 1 ? p[p.length - 2] : ''; };
const listaSecciones = (s) => String(s || '').replace(/[^\d,]/g, ',').split(',').filter(Boolean).map((x) => parseInt(x, 10)).filter((n) => n > 0).join(',');
const seccionesDe = (u) => String(u.secciones || '').split(/[,\s;]+/).map((x) => parseInt(x, 10)).filter((n) => n > 0);
function curpDigito(c17) {
  const dic = '0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ'; let s = 0;
  for (let i = 0; i < 17; i++) s += dic.indexOf(c17[i]) * (18 - i);
  const d = 10 - (s % 10); return d === 10 ? '0' : String(d);
}
const curpValida = (c) => RE_CURP.test(c || '') && curpDigito(c.slice(0, 17)) === c[17];

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_');
const desdeB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
async function sha256hex(s) { return hex(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
// Método viejo (el de Google): solo para revisar contraseñas que aún no se han mejorado
async function hashViejo(pass, sal) { let h = sal + '|' + pass; for (let i = 0; i < 200; i++) h = await sha256hex(h + sal); return h; }
// PBKDF2-SHA256: cada intento cuesta mucho más a quien quiera adivinar contraseñas robadas
const ITERACIONES = 60000;
async function pbkdf2(pass, sal, iter) {
  const k = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveBits']);
  const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(sal), iterations: iter }, k, 256);
  return `p2$${iter}$${hex(b)}`;
}
async function hashPass(pass, sal) { return pbkdf2(pass, sal, ITERACIONES); }
function iguales(a, b) {
  a = String(a); b = String(b);
  let x = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) x |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return x === 0;
}
async function passCorrecta(pass, sal, guardado) {
  guardado = String(guardado || '');
  if (guardado.startsWith('p2$')) return iguales(await pbkdf2(pass, sal, Number(guardado.split('$')[1]) || ITERACIONES), guardado);
  return iguales(await hashViejo(pass, sal), guardado);
}
// Contraseñas fáciles de adivinar
const COMUNES = ['password', 'contrasena', 'contraseña', 'qwerty', 'sombrero', 'michoacan', 'morelia', 'mexico', 'admin', 'administrador', 'usuario',
  'clave', 'estructura', 'electoral', 'independiente', 'candidato', 'eleccion', 'iloveyou', 'abc123', 'teamo'];
function passDebil(pass, usuario, rol) {
  const p = String(pass || ''), b = norm(p).toLowerCase().replace(/[^a-z0-9]/g, '');
  const min = rol && rol !== 'capturador' ? 10 : 8;
  if (p.length < min) return `La contraseña debe tener al menos ${min} caracteres`;
  if (/^(.)\1+$/.test(p) || /^(..)\1+$/.test(p)) return 'La contraseña es muy fácil de adivinar';
  const sec = '01234567890123456789 abcdefghijklmnopqrstuvwxyz qwertyuiopasdfghjklzxcvbnm';
  const sinNum = b.replace(/\d+$/, '');
  if (sec.includes(b) || sec.split('').reverse().join('').includes(b) || /^\d+$/.test(b) && b.length < 12) return 'La contraseña es muy fácil de adivinar (no use solo números ni secuencias)';
  if (usuario && b.includes(String(usuario).toLowerCase().replace(/[^a-z0-9]/g, '')) && String(usuario).length >= 3) return 'La contraseña no debe contener su usuario';
  if (COMUNES.some((c) => sinNum === norm(c).toLowerCase() || sinNum === norm(c).toLowerCase() + 'mis')) return 'La contraseña es muy común; use otra';
  return '';
}
function passAleatoria() {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789'; const r = crypto.getRandomValues(new Uint8Array(10));
  return [...r].map((b) => a[b % a.length]).join('');
}

// ---------------------------------------------------------------------------------------------
export class Base extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.memo = {};
    this.gActivos = 0; this.gColaLeer = []; this.gColaFondo = [];
    ctx.blockConcurrencyWhile(async () => this.crearTablas());
  }

  q(s, ...p) { const c = this.sql.exec(s, ...p); const r = c.toArray(); this.medir(c); return r; }
  uno(s, ...p) { return this.q(s, ...p)[0] || null; }
  run(s, ...p) { const c = this.sql.exec(s, ...p); c.toArray(); this.medir(c); }
  medir(c) {
    this.lect = (this.lect || 0) + c.rowsRead; this.escr = (this.escr || 0) + c.rowsWritten;
    const u = this.usoHoy(); u.l += c.rowsRead; u.e += c.rowsWritten;
  }
  // Uso del día (Cloudflare cuenta por día UTC). Se guarda cada 100 peticiones para no gastar escrituras.
  usoHoy() {
    const dia = new Date().toISOString().slice(0, 10);
    if (!this.uso || this.uso.dia !== dia) {
      let g = null;
      try { const c = this.sql.exec('SELECT v FROM meta WHERE k = ?', 'uso:' + dia).toArray()[0]; if (c) g = JSON.parse(c.v); } catch { /* */ }
      this.uso = { dia, p: 0, e: 0, l: 0, ...(g || {}), sinGuardar: 0 };
    }
    return this.uso;
  }
  contarPeticion() {
    const u = this.usoHoy(); u.p++;
    if (++u.sinGuardar >= 100 || Date.now() - (u.guardado || 0) > 60000) this.guardarUso();
  }
  guardarUso() {
    const u = this.usoHoy(); u.sinGuardar = 0; u.guardado = Date.now();
    try { this.sql.exec('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', 'uso:' + u.dia, JSON.stringify({ p: u.p, e: u.e, l: u.l })); } catch { /* */ }
  }
  usoPublico() {
    const u = this.usoHoy();
    const pct = (x, lim) => Math.min(100, Math.round((x / lim) * 1000) / 10);
    return { dia: u.dia, peticiones: u.p, escrituras: u.e, lecturas: u.l,
      pct_peticiones: pct(u.p, 100000), pct_escrituras: pct(u.e, 100000), pct_lecturas: pct(u.l, 5000000) };
  }

  // Casillas nuevas en espera de revisión (se suben aquí y solo pasan al sistema cuando el admin confirma)
  tablaCarga() {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS casillas_carga (id TEXT PRIMARY KEY, proceso TEXT NOT NULL, distrito INTEGER, distrito_nombre TEXT DEFAULT '', municipio TEXT,
  seccion INTEGER, tipo TEXT, domicilio TEXT DEFAULT '', ubicacion TEXT DEFAULT '', referencia TEXT DEFAULT '', distrito_federal INTEGER DEFAULT 0, df_nombre TEXT DEFAULT '')`);
  }
  indicesCasillas() {
    this.sql.exec(`CREATE INDEX IF NOT EXISTS ix_cas_sec ON casillas(seccion);
CREATE INDEX IF NOT EXISTS ix_cas_proc ON casillas(proceso, distrito, municipio, seccion);
CREATE INDEX IF NOT EXISTS ix_cas_zona ON casillas(distrito, municipio, seccion, tipo);
CREATE INDEX IF NOT EXISTS ix_cas_df ON casillas(distrito_federal, seccion, tipo);`);
  }
  crearTablas() {
    this.sql.exec(`
CREATE TABLE IF NOT EXISTS usuarios (id INTEGER PRIMARY KEY AUTOINCREMENT, usuario TEXT NOT NULL UNIQUE COLLATE NOCASE, hash TEXT NOT NULL, sal TEXT NOT NULL,
  nombre TEXT DEFAULT '', telefono TEXT DEFAULT '', rol TEXT NOT NULL, distrito INTEGER, municipio TEXT DEFAULT '', secciones TEXT DEFAULT '',
  distrito_federal INTEGER, activo INTEGER DEFAULT 1, tv INTEGER DEFAULT 0, debe_cambiar INTEGER DEFAULT 1, acepto_compromiso TEXT DEFAULT '',
  ultimo_acceso TEXT DEFAULT '', creado TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS casillas (id TEXT PRIMARY KEY, proceso TEXT NOT NULL, distrito INTEGER, distrito_nombre TEXT DEFAULT '', municipio TEXT,
  seccion INTEGER, tipo TEXT, domicilio TEXT DEFAULT '', ubicacion TEXT DEFAULT '', referencia TEXT DEFAULT '', distrito_federal INTEGER DEFAULT 0, df_nombre TEXT DEFAULT '');
CREATE INDEX IF NOT EXISTS ix_cas_sec ON casillas(seccion);
CREATE INDEX IF NOT EXISTS ix_cas_proc ON casillas(proceso, distrito, municipio, seccion);
CREATE TABLE IF NOT EXISTS secciones (seccion INTEGER PRIMARY KEY, distrito INTEGER, distrito_nombre TEXT, municipio TEXT, distrito_federal INTEGER, df_nombre TEXT);
CREATE TABLE IF NOT EXISTS cas_seccion (proceso TEXT, seccion INTEGER, distrito INTEGER, distrito_nombre TEXT, municipio TEXT, distrito_federal INTEGER, df_nombre TEXT,
  casillas INTEGER, PRIMARY KEY (proceso, seccion));
CREATE TABLE IF NOT EXISTS registros (folio INTEGER PRIMARY KEY AUTOINCREMENT, uuid TEXT NOT NULL UNIQUE, clave TEXT NOT NULL UNIQUE, seccion INTEGER, distrito INTEGER,
  municipio TEXT, distrito_federal INTEGER DEFAULT 0, rol TEXT, calidad TEXT DEFAULT '', casilla_id TEXT DEFAULT '', capturador_id INTEGER, capturador TEXT,
  creado TEXT, creado_dia TEXT, capturado TEXT, nombre TEXT, paterno TEXT DEFAULT '', materno TEXT DEFAULT '', curp TEXT DEFAULT '', domicilio TEXT DEFAULT '',
  telefono TEXT DEFAULT '', permiso TEXT DEFAULT 'SÍ', foto_frente TEXT DEFAULT '', foto_reverso TEXT DEFAULT '', carpeta TEXT DEFAULT '', actualizado TEXT DEFAULT '');
CREATE INDEX IF NOT EXISTS ix_reg_cap ON registros(capturador_id, folio);
CREATE INDEX IF NOT EXISTS ix_reg_zona ON registros(distrito, municipio, seccion);
CREATE TABLE IF NOT EXISTS agg_seccion (seccion INTEGER PRIMARY KEY, distrito INTEGER, municipio TEXT, distrito_federal INTEGER,
  registros INTEGER DEFAULT 0, rc INTEGER DEFAULT 0, rg INTEGER DEFAULT 0, rp INTEGER DEFAULT 0, firma INTEGER DEFAULT 0, apoyo INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS agg_capturador (capturador_id INTEGER PRIMARY KEY, registros INTEGER DEFAULT 0, rc INTEGER DEFAULT 0, ultimo TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS agg_dia (dia TEXT, seccion INTEGER, capturador_id INTEGER, distrito INTEGER, municipio TEXT, distrito_federal INTEGER, n INTEGER DEFAULT 0,
  PRIMARY KEY (dia, seccion, capturador_id));
CREATE TABLE IF NOT EXISTS agg_casilla (casilla_id TEXT PRIMARY KEY, proceso TEXT, seccion INTEGER, prop INTEGER DEFAULT 0, sup INTEGER DEFAULT 0, n INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS rc_seccion (proceso TEXT, seccion INTEGER, con_rc INTEGER DEFAULT 0, completas INTEGER DEFAULT 0, PRIMARY KEY (proceso, seccion));
CREATE TABLE IF NOT EXISTS bitacora (id INTEGER PRIMARY KEY AUTOINCREMENT, fecha TEXT, usuario TEXT, accion TEXT, detalle TEXT);
CREATE TABLE IF NOT EXISTS fallos (usuario TEXT PRIMARY KEY, n INTEGER, hasta INTEGER);
CREATE TABLE IF NOT EXISTS tareas (id INTEGER PRIMARY KEY AUTOINCREMENT, tipo TEXT, uuid TEXT, datos TEXT, intentos INTEGER DEFAULT 0, proximo INTEGER DEFAULT 0, error TEXT DEFAULT '',
  frente BLOB, reverso BLOB);
CREATE TABLE IF NOT EXISTS fotos_pend (uuid TEXT, lado TEXT, parte INTEGER, data BLOB, PRIMARY KEY (uuid, lado, parte));
CREATE INDEX IF NOT EXISTS ix_cas_zona ON casillas(distrito, municipio, seccion, tipo);
CREATE INDEX IF NOT EXISTS ix_cas_df ON casillas(distrito_federal, seccion, tipo);
CREATE INDEX IF NOT EXISTS ix_cs_zona ON cas_seccion(proceso, distrito, municipio);
CREATE INDEX IF NOT EXISTS ix_agg_zona ON agg_seccion(distrito, municipio);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
`);
    this.tablaCarga();
    // Ajustes para gastar menos del plan gratis (una sola vez): índices que no hacen falta y fotos dentro de la tarea
    this.sql.exec('DROP INDEX IF EXISTS ix_reg_cas; DROP INDEX IF EXISTS ix_reg_df; DROP INDEX IF EXISTS ix_tareas; DROP INDEX IF EXISTS ix_tareas_uuid;');
    const cols = this.sql.exec('PRAGMA table_info(tareas)').toArray().map((c) => c.name);
    if (!cols.includes('frente')) this.sql.exec('ALTER TABLE tareas ADD COLUMN frente BLOB; ALTER TABLE tareas ADD COLUMN reverso BLOB;');
    if (!this.sql.exec('PRAGMA table_info(bitacora)').toArray().some((c) => c.name === 'ip')) this.sql.exec("ALTER TABLE bitacora ADD COLUMN ip TEXT DEFAULT ''");
    // Clave de elector (INE) de cada usuario: una persona no puede tener dos perfiles, aunque sea en otro distrito
    if (!this.sql.exec('PRAGMA table_info(usuarios)').toArray().some((c) => c.name === 'clave')) this.sql.exec("ALTER TABLE usuarios ADD COLUMN clave TEXT DEFAULT ''");
    this.sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS ux_usr_clave ON usuarios(clave) WHERE clave <> ''");
    // Referentes de firmas: 3 personas por capturador (gubernatura, diputación federal y diputación local). Una persona no se usa dos veces.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS referentes (id INTEGER PRIMARY KEY AUTOINCREMENT, capturador_id INTEGER NOT NULL, tipo TEXT NOT NULL,
  nombre TEXT NOT NULL, nombre_n TEXT DEFAULT '', telefono TEXT DEFAULT '', clave TEXT DEFAULT '', cumplio INTEGER DEFAULT 0, cumplio_fecha TEXT DEFAULT '',
  nota TEXT DEFAULT '', creado TEXT, actualizado TEXT, por TEXT DEFAULT '', UNIQUE (capturador_id, tipo));
CREATE UNIQUE INDEX IF NOT EXISTS ux_ref_clave ON referentes(clave) WHERE clave <> '';`);
    // Estructura de cada aspiración: el capturador guarda quién lo dio de alta (jefe = id del aspirante; 0 = de la casa)
    if (!this.sql.exec('PRAGMA table_info(usuarios)').toArray().some((c) => c.name === 'jefe')) this.sql.exec('ALTER TABLE usuarios ADD COLUMN jefe INTEGER DEFAULT 0');
    this.sql.exec('CREATE INDEX IF NOT EXISTS ix_usr_jefe ON usuarios(jefe) WHERE jefe > 0');
  }

  // ------------------------------------------------------------------ entrada
  async fetch(req) {
    let res;
    try {
      const body = await req.json();
      this.ip = String(req.headers.get('x-ip-cliente') || '').slice(0, 45);
      this.lect = 0; this.escr = 0;
      this.contarPeticion();
      res = await this.manejar(body || {});
      if (this.env.MEDIR && res) { res._lect = this.lect; res._escr = this.escr; }
      if (res && res.ok === undefined) res.ok = true;
    } catch (e) {
      if (!e.status) console.error(e && e.stack);
      res = { ok: false, status: e.status || 500, error: e.status ? e.message : 'Error del servidor. Intente de nuevo en un momento.', code: e.code };
    }
    return respuesta(res);
  }

  async manejar(req) {
    const a = String(req.accion || '');
    const d = req.datos || {};
    if (a.startsWith('mig_')) return this.migracion(a, d);
    if (a === 'login') return this.login(d);
    const u = await this.autenticar(req.token);
    const lista = this.acciones();
    const fn = Object.hasOwn(lista, a) ? lista[a] : null;
    if (!fn) throw fallo(404, 'Acción desconocida');
    if (!fn.libre) {
      if (!u.acepto_compromiso) throw fallo(403, 'Debe aceptar la carta compromiso', 'COMPROMISO');
      if (u.debe_cambiar) throw fallo(403, 'Debe cambiar su contraseña', 'PASSWORD');
    }
    if (fn.roles && !fn.roles.includes(u.rol)) throw fallo(403, 'No tiene permiso');
    return fn.f(u, d);
  }

  acciones() {
    const R = ['admin', 'estatal', 'distrito', 'federal', 'municipal', ...ASP];
    const RF = ['admin', 'distrito', 'federal', ...ASP]; // referentes de firmas: administradores, encargados de distrito y aspiraciones (solo su estructura)
    return {
      me: { libre: true, f: (u) => ({ user: this.publico(u) }) },
      compromiso: { libre: true, f: (u, d) => this.compromiso(u, d) },
      password: { libre: true, f: (u, d) => this.password(u, d) },
      bootstrap: { f: (u, d) => this.bootstrap(u, d) },
      opciones: { roles: R, f: (u) => this.opciones(u) },
      catalogoImportar: { roles: ['admin'], f: (u, d) => this.catalogoImportar(u, d) },
      catalogoPrevia: { roles: ['admin'], f: (u, d) => this.catalogoPrevia(String(d.proceso || '')) },
      catalogoAplicar: { roles: ['admin'], f: (u, d) => this.catalogoAplicar(u, d) },
      existe: { f: (u, d) => { const c = mayus(d.clave, 18); return { existe: RE_CLAVE.test(c) && !!this.uno('SELECT 1 x FROM registros WHERE clave = ?', c) }; } },
      guardar: { f: (u, d) => this.guardar(u, d) },
      registros: { f: (u, d) => this.registros(u, d) },
      foto: { f: (u, d) => this.foto(u, d) },
      editarRegistro: { roles: R, f: (u, d) => this.editarRegistro(u, d) },
      borrarRegistro: { roles: ['admin'], f: (u, d) => this.borrarRegistro(u, d) },
      misNumeros: { f: (u) => this.misNumeros(u) },
      panel: { roles: R, f: (u, d) => this.panel(u, d) },
      exportar: { roles: R, f: (u, d) => this.exportar(u, d) },
      usuarios: { roles: R, f: (u) => this.listaUsuarios(u) },
      crearUsuario: { roles: R, f: async (u, d) => { const r = await this.crearUsuario(u, d); this.bitacora(u, 'crear_usuario', r.username); r.status = 201; return r; } },
      importarUsuarios: { roles: R, f: (u, d) => this.importarUsuarios(u, d) },
      editarUsuario: { roles: R, f: (u, d) => this.editarUsuario(u, d) },
      borrarUsuario: { roles: R, f: (u, d) => this.borrarUsuario(u, d) },
      resetUsuario: { roles: R, f: (u, d) => this.resetUsuario(u, d) },
      bitacora: { roles: ['admin'], f: () => ({ lista: this.q("SELECT fecha ts, usuario username, accion, detalle, COALESCE(ip, '') ip FROM bitacora ORDER BY id DESC LIMIT 300") }) },
      // Frente y reverso se leen al mismo tiempo (la mitad de espera)
      leerINE: { f: async (u, d) => { this.validarImagen(d.frente, true); this.validarImagen(d.reverso, false); const [a, b] = await Promise.all([this.leerGoogle(d.frente), d.reverso ? this.leerGoogle(d.reverso) : { frente: '' }]); return { frente: a.frente || '', reverso: b.frente || '' }; } },
      referentes: { roles: RF, f: (u) => this.referentes(u) },
      guardarReferente: { roles: RF, f: (u, d) => this.guardarReferente(u, d) },
      cumplioReferente: { roles: RF, f: (u, d) => this.cumplioReferente(u, d) },
      borrarReferente: { roles: RF, f: (u, d) => this.borrarReferente(u, d) },
      pendientesGoogle: { roles: ['admin'], f: () => ({ pendientes: this.uno('SELECT COUNT(*) n FROM tareas').n }) },
    };
  }

  validarImagen(b, obligatoria) {
    if (!b) { if (obligatoria) throw fallo(400, 'Falta la foto'); return; }
    if (typeof b !== 'string' || !b.startsWith('/9j/')) throw fallo(400, 'La foto no es una imagen válida');
    if (b.length > 8 * 1024 * 1024) throw fallo(400, 'La foto es demasiado grande. Tómela otra vez.');
  }
  bitacora(u, accion, detalle) {
    try {
      this.run('INSERT INTO bitacora (fecha, usuario, accion, detalle, ip) VALUES (?,?,?,?,?)', ahora(), u ? u.usuario : '', accion, detalle ? String(detalle).slice(0, 300) : '', this.ip || '');
      if (Math.random() < 0.01) this.run('DELETE FROM bitacora WHERE id < (SELECT MAX(id) - 5000 FROM bitacora)');
    } catch (e) { /* */ }
  }

  // ------------------------------------------------------------------ sesión
  llave() {
    if (!this.llaveP) this.llaveP = crypto.subtle.importKey('raw', enc.encode(this.env.SECRETO_SESION), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    return this.llaveP;
  }
  async firmar(obj) {
    const p = b64url(enc.encode(JSON.stringify(obj)));
    return p + '.' + b64url(await crypto.subtle.sign('HMAC', await this.llave(), enc.encode(p)));
  }
  async autenticar(token) {
    const partes = String(token || '').split('.');
    if (partes.length !== 2) throw fallo(401, 'Inicie sesión');
    // Comparación de tiempo constante (verify), para que la firma no se pueda adivinar midiendo tiempos
    let firma; try { firma = desdeB64url(partes[1]); } catch { throw fallo(401, 'Sesión no válida. Vuelva a entrar.'); }
    if (!(await crypto.subtle.verify('HMAC', await this.llave(), firma, enc.encode(partes[0])))) throw fallo(401, 'Sesión no válida. Vuelva a entrar.');
    let d;
    try { d = JSON.parse(atob(partes[0].replace(/-/g, '+').replace(/_/g, '/'))); } catch { throw fallo(401, 'Sesión no válida. Vuelva a entrar.'); }
    if (d.exp < Date.now()) throw fallo(401, 'Sesión vencida. Vuelva a entrar.');
    const u = this.usuario(d.uid);
    if (!u || !u.activo || u.tv !== d.tv) throw fallo(401, 'Sesión no válida. Vuelva a entrar.');
    return u;
  }
  tokenPara(u) { return this.firmar({ uid: u.id, tv: u.tv, exp: Date.now() + (u.rol === 'capturador' ? DIAS_SESION : DIAS_SESION_JEFES) * 86400000 }); }
  usuario(id) {
    const r = this.uno('SELECT * FROM usuarios WHERE id = ?', Number(id));
    return r ? this.normUsuario(r) : null;
  }
  normUsuario(r) {
    return { ...r, distrito: r.distrito == null || r.distrito === '' ? null : Number(r.distrito), distrito_federal: Number(r.distrito_federal) || null,
      municipio: r.municipio || '', secciones: r.secciones || '', activo: Number(r.activo) === 1, tv: Number(r.tv) || 0,
      debe_cambiar: Number(r.debe_cambiar) === 1, acepto_compromiso: !!r.acepto_compromiso, jefe: Number(r.jefe) || 0 };
  }
  publico(u) {
    return { id: u.id, username: u.usuario, nombre: u.nombre, rol: u.rol, distrito: u.distrito, municipio: u.municipio || null, distrito_federal: u.distrito_federal || null,
      secciones: u.secciones || '', debe_cambiar_pass: u.debe_cambiar, acepto_compromiso: u.acepto_compromiso };
  }

  async login(d) {
    const usuario = String(d.username || '').trim().toLowerCase().slice(0, 60);
    const f = this.uno('SELECT n, hasta FROM fallos WHERE usuario = ?', usuario);
    if (f && f.n >= 10 && f.hasta > Date.now()) throw fallo(429, 'Demasiados intentos. Espere 15 minutos.');
    const kip = this.ip ? 'ip:' + this.ip : '';
    const fi = kip ? this.uno('SELECT n, hasta FROM fallos WHERE usuario = ?', kip) : null;
    if (fi && fi.n >= MAX_FALLOS_IP && fi.hasta > Date.now()) throw fallo(429, 'Demasiados intentos desde esta conexión. Espere 15 minutos.');
    const r = this.uno('SELECT * FROM usuarios WHERE usuario = ?', usuario);
    const pass = String(d.password || '').slice(0, 200);
    // Si el usuario no existe se hace el mismo cálculo, para no delatar qué usuarios existen por el tiempo de respuesta
    const bien = r ? await passCorrecta(pass, String(r.sal), r.hash) : (await hashPass(pass, 'x'), false);
    if (!r || Number(r.activo) !== 1 || !bien) {
      const sumar = (k, x) => this.run('INSERT OR REPLACE INTO fallos (usuario, n, hasta) VALUES (?,?,?)', k, x && x.hasta > Date.now() ? x.n + 1 : 1, Date.now() + 15 * 60000);
      sumar(usuario, f); if (kip) sumar(kip, fi);
      if (Math.random() < 0.02) this.run('DELETE FROM fallos WHERE hasta < ?', Date.now()); // limpia intentos viejos
      this.bitacora({ usuario }, 'login_fallido');
      throw fallo(401, 'Usuario o contraseña incorrectos');
    }
    this.run('DELETE FROM fallos WHERE usuario = ?', usuario);
    // Contraseña guardada con el método viejo: se mejora ahora que se conoce
    if (!String(r.hash).startsWith('p2$')) this.run('UPDATE usuarios SET hash = ? WHERE id = ?', await hashPass(pass, String(r.sal)), r.id);
    this.run('UPDATE usuarios SET ultimo_acceso = ? WHERE id = ?', ahora(), r.id);
    const u = this.usuario(r.id);
    this.bitacora(u, 'login');
    return { token: await this.tokenPara(u), user: this.publico(u) };
  }
  compromiso(u, d) {
    if (d.acepto !== true) throw fallo(400, 'Debe marcar que acepta');
    this.run('UPDATE usuarios SET acepto_compromiso = ? WHERE id = ?', ahora(), u.id);
    this.bitacora(u, 'acepto_compromiso');
    return { user: this.publico(this.usuario(u.id)) };
  }
  async password(u, d) {
    if (!(await passCorrecta(String(d.actual || '').slice(0, 200), u.sal, u.hash))) throw fallo(400, 'La contraseña actual no es correcta');
    const debil = passDebil(d.nueva, u.usuario, u.rol);
    if (debil) throw fallo(400, debil);
    if (String(d.nueva).length > 200) throw fallo(400, 'La contraseña es demasiado larga');
    if (String(d.nueva) === String(d.actual)) throw fallo(400, 'La nueva contraseña debe ser distinta de la actual');
    const sal = crypto.randomUUID();
    this.run('UPDATE usuarios SET hash = ?, sal = ?, debe_cambiar = 0, tv = tv + 1 WHERE id = ?', await hashPass(String(d.nueva), sal), sal, u.id);
    this.bitacora(u, 'cambio_password');
    const nu = this.usuario(u.id);
    return { token: await this.tokenPara(nu), user: this.publico(nu) };
  }

  // ------------------------------------------------------------------ alcance
  // Filtro SQL de la zona que puede ver cada usuario (tablas con columnas distrito, municipio, seccion, distrito_federal)
  alcance(u, a = '') {
    if (u.rol === 'admin' || u.rol === 'estatal' || this.esEstatal(u)) return { w: '1=1', p: [] };
    if (u.rol === 'federal' || u.rol === 'asp_federal') return { w: `${a}distrito_federal = ?`, p: [u.distrito_federal || -1] };
    if (u.rol === 'distrito' || u.rol === 'asp_local') return { w: `${a}distrito = ?`, p: [u.distrito ?? -1] };
    if (u.rol === 'municipal' || u.rol === 'asp_municipal') return { w: `${a}municipio = ?`, p: [u.municipio || '-'] };
    // Capturador: su candidatura (distrito federal, distrito local o municipio) y, si tiene, sus secciones
    const w = [], p = [];
    if (u.distrito_federal) { w.push(`${a}distrito_federal = ?`); p.push(u.distrito_federal); }
    if (u.distrito != null) { w.push(`${a}distrito = ?`); p.push(u.distrito); }
    if (u.municipio) { w.push(`${a}municipio = ?`); p.push(u.municipio); }
    const s = seccionesDe(u);
    if (s.length) { w.push(`${a}seccion IN (${s.map(() => '?').join(',')})`); p.push(...s); }
    if (!w.length) { w.push(`${a}distrito = ?`); p.push(-1); }
    return { w: w.join(' AND '), p };
  }
  alcanceRegistros(u, a = 'r.') {
    if (u.rol === 'capturador') return { w: `${a}capturador_id = ?`, p: [u.id] };
    // Aspiración: solo lo que capturó su propia estructura
    if (esAsp(u)) return { w: `${a}capturador_id IN (SELECT id FROM usuarios WHERE jefe = ?)`, p: [u.id] };
    return this.alcance(u, a);
  }
  // Capturador de todo Michoacán: sin distrito ni municipio asignado
  esEstatal(u) { return u.rol === 'capturador' && (u.distrito == null || u.distrito === '') && !u.municipio && !u.distrito_federal; }
  enAlcance(u, x) {
    if (u.rol === 'admin' || u.rol === 'estatal' || this.esEstatal(u)) return true;
    if (esAsp(u)) return !!this.uno('SELECT 1 x FROM usuarios WHERE id = ? AND jefe = ?', Number(x.capturador_id), u.id);
    if (u.rol === 'federal') return Number(x.distrito_federal) === Number(u.distrito_federal);
    if (u.rol === 'municipal') return !!u.municipio && String(x.municipio) === u.municipio;
    if (u.distrito_federal && Number(x.distrito_federal) !== Number(u.distrito_federal)) return false;
    if (u.distrito != null && Number(x.distrito) !== Number(u.distrito)) return false;
    if (u.rol === 'distrito') return true;
    if (u.municipio && String(x.municipio) !== u.municipio) return false;
    const s = seccionesDe(u);
    return !s.length || s.includes(Number(x.seccion));
  }
  capturadorEnFederal(x, df) {
    // Capturador de la diputación federal (todo un distrito federal)
    if (x.distrito_federal && (x.distrito == null || x.distrito === '')) return Number(x.distrito_federal) === Number(df);
    if (!this.memo.zonasFed) {
      const z = new Set();
      for (const s of this.q('SELECT DISTINCT distrito_federal df, distrito, municipio FROM secciones WHERE distrito_federal > 0')) { z.add(`${s.df}|${s.distrito}|`); z.add(`${s.df}|${s.distrito}|${s.municipio}`); z.add(`${s.df}|0|${s.municipio}`); }
      this.memo.zonasFed = z;
    }
    return this.memo.zonasFed.has(`${Number(df)}|${Number(x.distrito)}|${x.municipio || ''}`);
  }
  versionCatalogo() {
    if (!this.memo.version) this.memo.version = (this.uno("SELECT v FROM meta WHERE k = 'catalogo'") || { v: '0' }).v;
    return this.memo.version;
  }
  catalogoCambio() {
    this.memo = {};
    this.run("INSERT OR REPLACE INTO meta (k, v) VALUES ('catalogo', ?)", String(Date.now()));
  }

  // ------------------------------------------------------------------ catálogo
  resumenCatalogo(proceso) {
    const k = 'res' + (proceso || '');
    if (!this.memo[k]) this.memo[k] = this.resumenCatalogoSQL(proceso);
    return structuredClone(this.memo[k]);
  }
  resumenCatalogoSQL(proceso) {
    const w = proceso ? 'WHERE proceso = ?' : ''; const p = proceso ? [String(proceso)] : [];
    const r = this.uno(`SELECT COALESCE(SUM(casillas),0) casillas, COUNT(DISTINCT seccion) secciones, COUNT(DISTINCT municipio) municipios, COUNT(DISTINCT distrito) distritos FROM cas_seccion ${w}`, ...p);
    r.procesos = this.q(`SELECT proceso, SUM(casillas) casillas FROM cas_seccion ${w} GROUP BY proceso ORDER BY proceso`, ...p)
      .map((x) => ({ proceso: x.proceso, nombre: PROCESOS[x.proceso] || 'Proceso ' + x.proceso, casillas: x.casillas }));
    return r;
  }
  bootstrap(u, d = {}) {
    // El celular guarda las casillas; solo se vuelven a mandar si cambió el catálogo o la zona del usuario
    const ver = [this.versionCatalogo(), u.rol, u.distrito, u.municipio, u.secciones, u.distrito_federal].join('|');
    if (d.ver && d.ver === ver) return { user: this.publico(u), sin_cambios: true, ver, catalogo: this.resumenCatalogo() };
    const f = this.alcance(u);
    const casillas = this.q(`SELECT id, distrito, distrito_nombre, municipio, seccion, tipo, domicilio, ubicacion, referencia, proceso, distrito_federal,
      df_nombre distrito_federal_nombre FROM casillas WHERE ${f.w} ORDER BY seccion, tipo`, ...f.p);
    return { user: this.publico(u), casillas, ver, catalogo: this.resumenCatalogo() };
  }
  opciones(u) {
    const k = 'op|' + [u.rol, u.distrito, u.municipio, u.secciones, u.distrito_federal].join('|');
    if (!this.memo[k]) this.memo[k] = this.opcionesSQL(u);
    return structuredClone(this.memo[k]);
  }
  opcionesSQL(u) {
    const f = this.alcance(u);
    return {
      distritos: this.q(`SELECT distrito, MAX(distrito_nombre) nombre, SUM(casillas) casillas FROM cas_seccion WHERE ${f.w} GROUP BY distrito ORDER BY distrito`, ...f.p),
      municipios: this.q(`SELECT distrito, municipio, COUNT(DISTINCT seccion) secciones FROM cas_seccion WHERE ${f.w} GROUP BY distrito, municipio ORDER BY municipio`, ...f.p),
      resumen: this.resumenCatalogo(),
      federales: this.q(`SELECT distrito_federal, MAX(df_nombre) nombre FROM secciones WHERE ${f.w} AND distrito_federal > 0 GROUP BY distrito_federal ORDER BY distrito_federal`, ...f.p),
    };
  }
  catalogoImportar(u, d) {
    const nuevas = (d.filas || []).filter((c) => c.distrito && c.municipio && c.seccion && c.tipo);
    const proceso = /^\d{4}$/.test(String(d.proceso || '')) ? String(d.proceso) : '2024';
    // Carga con revisión: se guarda aparte y no cambia nada hasta que el admin confirma (catalogoAplicar)
    if (d.revisar) {
      if (d.primero) this.run('DELETE FROM casillas_carga');
      this.insertarCasillas(nuevas, proceso, 'casillas_carga');
      return d.ultimo ? this.catalogoPrevia(proceso) : { recibidas: nuevas.length };
    }
    this.insertarCasillas(nuevas, proceso);
    if (d.ultimo) { this.reconstruir(); this.bitacora(u, 'importar_catalogo', 'casillas ' + proceso); }
    return { ...this.resumenCatalogo(), insertadas: nuevas.length };
  }
  insertarCasillas(filas, proceso, tabla = 'casillas') {
    if (tabla === 'casillas') this.memo = {};
    this.ctx.storage.transactionSync(() => {
      for (const c of filas) {
        const tipo = norm(c.tipo).replace(/\s+/g, '');
        const id = idCasilla(proceso, c.seccion, tipo);
        this.run(`INSERT OR REPLACE INTO ${tabla} (id, proceso, distrito, distrito_nombre, municipio, seccion, tipo, domicilio, ubicacion, referencia, distrito_federal, df_nombre)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, id, proceso, Number(c.distrito), norm(c.distrito_nombre), norm(c.municipio), Number(c.seccion), tipo,
          limpio(c.domicilio, 400), limpio(c.ubicacion, 300), limpio(c.referencia, 300), Number(c.distrito_federal) || 0, norm(c.distrito_federal_nombre || ''));
      }
    });
  }
  // Revisión antes de cambiar el catálogo: qué entra, qué se va y a quién afecta. Usa las tablas de conteos (lee poco).
  catalogoPrevia(proceso) {
    const n = this.uno(`SELECT COUNT(*) casillas, COUNT(DISTINCT seccion) secciones, COUNT(DISTINCT municipio) municipios, COUNT(DISTINCT distrito) distritos,
      MIN(proceso) pmin, MAX(proceso) pmax FROM casillas_carga`);
    if (!n.casillas) throw fallo(400, 'No hay casillas nuevas cargadas. Suba el Excel otra vez.');
    if (n.pmin !== n.pmax || (proceso && n.pmin !== proceso)) throw fallo(409, 'La carga quedó incompleta o mezclada. Suba el Excel otra vez.');
    proceso = n.pmin;
    const secN = new Map(this.q('SELECT seccion, MAX(distrito) distrito, MAX(municipio) municipio FROM casillas_carga GROUP BY seccion').map((x) => [x.seccion, x]));
    const ids = new Set(this.q('SELECT id FROM casillas_carga').map((x) => x.id));
    const munN = new Set([...secN.values()].map((x) => x.municipio)), disN = new Set([...secN.values()].map((x) => x.distrito));
    const munA = this.q('SELECT DISTINCT municipio FROM secciones').map((x) => x.municipio);
    const disA = this.q('SELECT DISTINCT distrito FROM secciones').map((x) => x.distrito);
    // Registros por sección (tabla de conteos)
    let fuera = 0, cambian = 0; const secFuera = [], secCambian = [];
    for (const a of this.q('SELECT seccion, distrito, municipio, registros FROM agg_seccion WHERE registros > 0')) {
      const x = secN.get(a.seccion);
      if (!x) { fuera += a.registros; if (secFuera.length < 30) secFuera.push(a.seccion); } else if (x.distrito !== a.distrito || x.municipio !== a.municipio) {
        cambian += a.registros; if (secCambian.length < 30) secCambian.push({ seccion: a.seccion, antes: `${a.distrito} ${a.municipio}`, ahora: `${x.distrito} ${x.municipio}` });
      }
    }
    // RC con casilla: pasan a la casilla nueva de la misma sección y tipo, si existe
    let rcPasan = 0, rcSin = 0; const casSin = [];
    for (const c of this.q('SELECT casilla_id, n FROM agg_casilla WHERE n > 0')) {
      if (ids.has(idCasilla(proceso, seccionDeId(c.casilla_id), tipoDeId(c.casilla_id)))) rcPasan += c.n;
      else { rcSin += c.n; if (casSin.length < 30) casSin.push(`${seccionDeId(c.casilla_id)}-${tipoDeId(c.casilla_id)}`); }
    }
    // Usuarios cuya zona ya no existe en el catálogo nuevo
    const usuarios = this.q("SELECT usuario, rol, distrito, municipio, secciones FROM usuarios WHERE activo = 1 AND rol <> 'admin' AND rol <> 'estatal'").filter((x) =>
      (x.rol === 'distrito' && !disN.has(x.distrito)) || (x.municipio && !munN.has(x.municipio)) ||
      (x.rol === 'capturador' && !x.municipio && x.distrito && !disN.has(x.distrito)) ||
      String(x.secciones || '').split(',').map(Number).filter(Boolean).some((s) => !secN.has(s)));
    return {
      proceso, nombre: PROCESOS[proceso] || 'Proceso ' + proceso,
      nuevas: { casillas: n.casillas, secciones: n.secciones, municipios: n.municipios, distritos: n.distritos },
      actuales: this.q('SELECT proceso, COUNT(*) casillas FROM casillas GROUP BY proceso ORDER BY proceso').map((x) => ({ ...x, nombre: PROCESOS[x.proceso] || 'Proceso ' + x.proceso })),
      municipios_que_se_van: munA.filter((m) => !munN.has(m)), municipios_nuevos: [...munN].filter((m) => !munA.includes(m)),
      distritos_que_se_van: disA.filter((x) => !disN.has(x)), distritos_nuevos: [...disN].filter((x) => !disA.includes(x)).sort((a, b) => a - b),
      registros_fuera: fuera, secciones_fuera: secFuera, registros_cambian_zona: cambian, secciones_cambian: secCambian,
      rc_pasan: rcPasan, rc_sin_casilla: rcSin, casillas_sin_equivalente: casSin,
      usuarios_afectados: usuarios.length, usuarios_ejemplo: usuarios.slice(0, 30).map((x) => ({ usuario: x.usuario, rol: x.rol, distrito: x.distrito, municipio: x.municipio })),
    };
  }
  // Confirma la carga revisada. modo 'reemplazar': quedan solo las casillas nuevas; 'agregar': se cambian solo las de esa elección.
  catalogoAplicar(u, d) {
    const prev = this.catalogoPrevia(String(d.proceso || ''));
    if (Number(d.casillas) !== prev.nuevas.casillas) throw fallo(409, 'La revisión cambió. Vuelva a revisar el archivo.');
    const reemplazar = d.modo === 'reemplazar', proceso = prev.proceso;
    const cambiados = new Set();
    this.memo = {};
    this.ctx.storage.transactionSync(() => {
      if (reemplazar) {
        // Cambio de tabla completo (gasta muchas menos escrituras que borrar e insertar fila por fila)
        this.run('DROP TABLE casillas');
        this.run('ALTER TABLE casillas_carga RENAME TO casillas');
        this.indicesCasillas();
        this.tablaCarga();
      } else {
        this.run('DELETE FROM casillas WHERE proceso = ?', proceso);
        this.run('INSERT OR REPLACE INTO casillas SELECT * FROM casillas_carga');
        this.run('DELETE FROM casillas_carga');
      }
      // Registros con casilla que ya no existe: pasan a la casilla nueva de la misma sección y tipo; si no hay, quedan sin casilla para reasignar
      const ids = new Set(this.q('SELECT id FROM casillas').map((x) => x.id));
      for (const r of this.q("SELECT uuid, casilla_id FROM registros WHERE casilla_id <> ''")) {
        if (ids.has(r.casilla_id)) continue;
        const nuevo = idCasilla(proceso, seccionDeId(r.casilla_id), tipoDeId(r.casilla_id));
        this.run('UPDATE registros SET casilla_id = ? WHERE uuid = ?', ids.has(nuevo) ? nuevo : '', r.uuid); cambiados.add(r.uuid);
      }
      // Registros cuya sección cambió de distrito o municipio
      for (const r of this.q(`SELECT r.uuid FROM registros r JOIN (SELECT seccion, MAX(distrito) d, MAX(municipio) m FROM casillas GROUP BY seccion) s ON s.seccion = r.seccion
        WHERE r.distrito <> s.d OR r.municipio <> s.m`)) cambiados.add(r.uuid);
    });
    this.reconstruir();
    this.recontarCasillas();
    // La Hoja de Google se pone al día con los registros que cambiaron (en segundo plano)
    for (const uuid of cambiados) this.encolar('actualizar', uuid, {});
    this.bitacora(u, 'importar_catalogo', `${reemplazar ? 'reemplazo' : 'carga'} ${proceso}: ${prev.nuevas.casillas} casillas; ${cambiados.size} registros ajustados`);
    return { ...this.resumenCatalogo(), insertadas: prev.nuevas.casillas, ajustados: cambiados.size, rc_sin_casilla: prev.rc_sin_casilla };
  }
  // Completa distrito federal, reconstruye tablas por sección y los conteos de casillas con RC
  reconstruir() {
    this.catalogoCambio();
    this.ctx.storage.transactionSync(() => {
      this.run(`UPDATE casillas SET distrito_federal = (SELECT c2.distrito_federal FROM casillas c2 WHERE c2.seccion = casillas.seccion AND c2.distrito_federal > 0 LIMIT 1)
        WHERE distrito_federal = 0 AND EXISTS (SELECT 1 FROM casillas c2 WHERE c2.seccion = casillas.seccion AND c2.distrito_federal > 0)`);
      this.run(`UPDATE casillas SET distrito_federal = (SELECT MAX(c2.distrito_federal) FROM casillas c2 WHERE c2.municipio = casillas.municipio AND c2.distrito_federal > 0)
        WHERE distrito_federal = 0 AND municipio IN (SELECT municipio FROM casillas WHERE distrito_federal > 0 GROUP BY municipio HAVING COUNT(DISTINCT distrito_federal) = 1)`);
      // Las pocas que quedan: por secciones vecinas del mismo municipio
      const faltan = this.q('SELECT DISTINCT seccion, municipio FROM casillas WHERE distrito_federal = 0');
      if (faltan.length) {
        const conocidas = new Map(this.q('SELECT seccion, MAX(distrito_federal) df, MAX(municipio) municipio FROM casillas WHERE distrito_federal > 0 GROUP BY seccion').map((x) => [x.seccion, x]));
        for (const s of faltan) {
          let df = 0;
          for (let k = 1; k <= 15 && !df; k++) {
            const a = conocidas.get(s.seccion - k), b = conocidas.get(s.seccion + k);
            const ma = a && a.municipio === s.municipio ? a.df : 0, mb = b && b.municipio === s.municipio ? b.df : 0;
            if (ma && mb && ma === mb) df = ma; else if (ma && !mb) df = ma; else if (mb && !ma) df = mb;
          }
          if (df) this.run('UPDATE casillas SET distrito_federal = ? WHERE seccion = ? AND distrito_federal = 0', df, s.seccion);
        }
      }
      this.run(`UPDATE casillas SET df_nombre = (SELECT MAX(c2.df_nombre) FROM casillas c2 WHERE c2.distrito_federal = casillas.distrito_federal AND c2.df_nombre <> '')
        WHERE distrito_federal > 0 AND df_nombre = ''`);
      this.run('DELETE FROM secciones');
      this.run(`INSERT INTO secciones SELECT seccion, MAX(distrito), MAX(distrito_nombre), MAX(municipio), MAX(distrito_federal), MAX(df_nombre) FROM casillas GROUP BY seccion`);
      this.run('DELETE FROM cas_seccion');
      this.run(`INSERT INTO cas_seccion SELECT proceso, seccion, MAX(distrito), MAX(distrito_nombre), MAX(municipio), MAX(distrito_federal), MAX(df_nombre), COUNT(*)
        FROM casillas GROUP BY proceso, seccion`);
      // Registros toman distrito local, municipio y distrito federal de su sección (si el catálogo nuevo los cambió)
      this.run(`UPDATE registros SET distrito = (SELECT s.distrito FROM secciones s WHERE s.seccion = registros.seccion),
        municipio = (SELECT s.municipio FROM secciones s WHERE s.seccion = registros.seccion)
        WHERE EXISTS (SELECT 1 FROM secciones s WHERE s.seccion = registros.seccion AND (s.distrito <> registros.distrito OR s.municipio <> registros.municipio))`);
      this.run(`UPDATE registros SET distrito_federal = (SELECT s.distrito_federal FROM secciones s WHERE s.seccion = registros.seccion)
        WHERE EXISTS (SELECT 1 FROM secciones s WHERE s.seccion = registros.seccion AND s.distrito_federal <> registros.distrito_federal)`);
      // Conteos: solo se reescriben las filas cuya zona cambió (así gasta pocas escrituras aunque haya muchos días capturados)
      for (const t of ['agg_seccion', 'agg_dia']) {
        this.run(`UPDATE ${t} SET distrito = (SELECT s.distrito FROM secciones s WHERE s.seccion = ${t}.seccion), municipio = (SELECT s.municipio FROM secciones s WHERE s.seccion = ${t}.seccion),
          distrito_federal = (SELECT s.distrito_federal FROM secciones s WHERE s.seccion = ${t}.seccion)
          WHERE EXISTS (SELECT 1 FROM secciones s WHERE s.seccion = ${t}.seccion AND (s.distrito <> ${t}.distrito OR s.municipio <> ${t}.municipio OR s.distrito_federal <> ${t}.distrito_federal))`);
      }
      this.run('DELETE FROM rc_seccion');
      this.run(`INSERT INTO rc_seccion SELECT proceso, seccion, SUM(n > 0), SUM(prop > 0 AND sup > 0) FROM agg_casilla GROUP BY proceso, seccion`);
    });
  }

  // ------------------------------------------------------------------ registros
  // Conteos rápidos: se suman o restan al guardar, editar o borrar (así el panel no recorre todos los registros)
  contar(r, signo, conDia) {
    const rol = String(r.rol);
    this.run(`INSERT INTO agg_seccion (seccion, distrito, municipio, distrito_federal, registros, rc, rg, rp, firma, apoyo) VALUES (?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(seccion) DO UPDATE SET registros = registros + excluded.registros, rc = rc + excluded.rc, rg = rg + excluded.rg, rp = rp + excluded.rp,
      firma = firma + excluded.firma, apoyo = apoyo + excluded.apoyo`, r.seccion, r.distrito, r.municipio, r.distrito_federal || 0, signo,
      rol === 'RC' ? signo : 0, rol === 'RG' ? signo : 0, rol === 'RP' ? signo : 0, rol === 'firma' ? signo : 0, rol === 'apoyo' ? signo : 0);
    this.run(`INSERT INTO agg_capturador (capturador_id, registros, rc, ultimo) VALUES (?,?,?,?)
      ON CONFLICT(capturador_id) DO UPDATE SET registros = registros + excluded.registros, rc = rc + excluded.rc, ultimo = MAX(ultimo, excluded.ultimo)`,
      r.capturador_id, signo, rol === 'RC' ? signo : 0, signo > 0 ? r.creado : '');
    if (conDia) this.run(`INSERT INTO agg_dia (dia, seccion, capturador_id, distrito, municipio, distrito_federal, n) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(dia, seccion, capturador_id) DO UPDATE SET n = n + excluded.n`, r.creado_dia, r.seccion, r.capturador_id, r.distrito, r.municipio, r.distrito_federal || 0, signo);
  }
  // RC por casilla: se suma o resta directo (sin recorrer los registros)
  contarCasilla(r, signo) {
    const casillaId = r.casilla_id;
    if (!casillaId || r.rol !== 'RC') return;
    const ant = this.uno('SELECT proceso, seccion, prop, sup, n FROM agg_casilla WHERE casilla_id = ?', casillaId);
    const c = ant || this.uno('SELECT proceso, seccion FROM casillas WHERE id = ?', casillaId) || { proceso: procesoDeId(casillaId), seccion: Number(seccionDeId(casillaId)) };
    const a = ant || { prop: 0, sup: 0, n: 0 };
    const nv = { prop: Math.max(0, a.prop + (r.calidad === 'propietario' ? signo : 0)), sup: Math.max(0, a.sup + (r.calidad === 'suplente' ? signo : 0)), n: Math.max(0, a.n + signo) };
    this.run('INSERT OR REPLACE INTO agg_casilla (casilla_id, proceso, seccion, prop, sup, n) VALUES (?,?,?,?,?,?)', casillaId, c.proceso, c.seccion, nv.prop, nv.sup, nv.n);
    const dCon = (nv.n > 0 ? 1 : 0) - (a.n > 0 ? 1 : 0);
    const dCom = (nv.prop > 0 && nv.sup > 0 ? 1 : 0) - (a.prop > 0 && a.sup > 0 ? 1 : 0);
    if (dCon || dCom) this.run(`INSERT INTO rc_seccion (proceso, seccion, con_rc, completas) VALUES (?,?,?,?)
      ON CONFLICT(proceso, seccion) DO UPDATE SET con_rc = MAX(0, con_rc + excluded.con_rc), completas = MAX(0, completas + excluded.completas)`,
      c.proceso, c.seccion, dCon, dCom);
  }
  // Solo RC por casilla (los ids de casilla cambian con el catálogo); los demás conteos se ajustan en reconstruir sin reescribirse
  recontarCasillas() {
    this.ctx.storage.transactionSync(() => {
      this.run('DELETE FROM agg_casilla');
      this.run(`INSERT INTO agg_casilla SELECT r.casilla_id, COALESCE(MAX(c.proceso), '2024'), MAX(r.seccion), SUM(r.calidad='propietario'), SUM(r.calidad='suplente'), COUNT(*)
        FROM registros r LEFT JOIN casillas c ON c.id = r.casilla_id WHERE r.rol = 'RC' AND r.casilla_id <> '' GROUP BY r.casilla_id`);
      this.run('DELETE FROM rc_seccion');
      this.run(`INSERT INTO rc_seccion SELECT proceso, seccion, SUM(n > 0), SUM(prop > 0 AND sup > 0) FROM agg_casilla GROUP BY proceso, seccion`);
    });
  }
  recontarTodo() {
    this.ctx.storage.transactionSync(() => {
      this.run('DELETE FROM agg_seccion'); this.run('DELETE FROM agg_capturador'); this.run('DELETE FROM agg_dia'); this.run('DELETE FROM agg_casilla');
      this.run(`INSERT INTO agg_seccion SELECT seccion, MAX(distrito), MAX(municipio), MAX(distrito_federal), COUNT(*), SUM(rol='RC'), SUM(rol='RG'), SUM(rol='RP'), SUM(rol='firma'), SUM(rol='apoyo') FROM registros GROUP BY seccion`);
      this.run(`INSERT INTO agg_capturador SELECT capturador_id, COUNT(*), SUM(rol='RC'), MAX(creado) FROM registros GROUP BY capturador_id`);
      this.run(`INSERT INTO agg_dia SELECT creado_dia, seccion, capturador_id, MAX(distrito), MAX(municipio), MAX(distrito_federal), COUNT(*) FROM registros GROUP BY creado_dia, seccion, capturador_id`);
      this.run(`INSERT INTO agg_casilla SELECT r.casilla_id, COALESCE(MAX(c.proceso), '2024'), MAX(r.seccion), SUM(r.calidad='propietario'), SUM(r.calidad='suplente'), COUNT(*)
        FROM registros r LEFT JOIN casillas c ON c.id = r.casilla_id WHERE r.rol = 'RC' AND r.casilla_id <> '' GROUP BY r.casilla_id`);
      this.run('DELETE FROM rc_seccion');
      this.run(`INSERT INTO rc_seccion SELECT proceso, seccion, SUM(n > 0), SUM(prop > 0 AND sup > 0) FROM agg_casilla GROUP BY proceso, seccion`);
    });
  }

  guardar(u, d) {
    const uuid = String(d.uuid || '');
    if (!/^[0-9a-f-]{36}$/i.test(uuid)) throw fallo(400, 'Falta identificador');
    const ya = this.uno('SELECT folio FROM registros WHERE uuid = ?', uuid);
    if (ya) return { repetido: true, id: uuid, folio: ya.folio }; // reintento de sincronización
    const clave = mayus(d.clave, 18).replace(/\s/g, '');
    const curp = mayus(d.curp, 18).replace(/\s/g, '');
    const seccion = parseInt(d.seccion, 10);
    const err = [];
    if (!RE_CLAVE.test(clave)) err.push('La clave de elector debe tener 18 caracteres válidos');
    if (curp && !curpValida(curp)) err.push('La CURP no es válida');
    if (!(seccion >= 1 && seccion <= 9999)) err.push('La sección debe ser de 4 dígitos');
    if (!limpio(d.nombre)) err.push('Falta el nombre');
    if (!ROLES.includes(d.rol)) err.push('Seleccione un rol');
    if (d.consentimiento !== true) err.push('Falta el permiso de la persona');
    const conCalidad = ['RC', 'RG', 'RP'].includes(d.rol);
    const calidad = conCalidad && ['propietario', 'suplente'].includes(d.calidad) ? d.calidad : '';
    if (conCalidad && !calidad) err.push('Indique si es propietario o suplente');
    if (err.length) throw fallo(400, err.join('. '));
    // Se acepta a cualquier persona, sea de la sección que sea: cuenta para la estructura de quien la capturó.
    // Si la sección no viene en el catálogo, se guarda igual (sin distrito ni municipio).
    const zona = this.uno('SELECT seccion, distrito, municipio, distrito_federal, df_nombre FROM secciones WHERE seccion = ?', seccion)
      || { seccion, distrito: 0, municipio: '', distrito_federal: 0 };
    let casilla_id = '';
    if (d.casilla_id) {
      const c = this.casillaVigente(d.casilla_id);
      if (!c || c.seccion !== seccion) throw fallo(400, 'La casilla no corresponde a la sección');
      casilla_id = c.id;
    }
    if (d.rol === 'RC' && !casilla_id) throw fallo(400, 'Seleccione la casilla del RC');
    if (this.uno('SELECT 1 x FROM registros WHERE clave = ?', clave)) throw fallo(409, 'Esta clave de elector ya está registrada', 'DUPLICADA');
    const creado = ahora();
    const r = { uuid, clave, seccion, distrito: zona.distrito, municipio: zona.municipio, distrito_federal: zona.distrito_federal || 0, rol: d.rol, calidad, casilla_id,
      capturador_id: u.id, capturador: u.usuario, creado, creado_dia: diaMX(creado),
      capturado: /^\d{4}-\d{2}-\d{2}T/.test(d.capturado_at || '') ? d.capturado_at : creado,
      nombre: mayus(d.nombre, 80), paterno: mayus(d.paterno, 60), materno: mayus(d.materno, 60), curp, domicilio: mayus(d.domicilio, 300), telefono: soloTel(d.telefono) };
    const fotos = (d.frente || d.reverso) ? { frente: d.frente || '', reverso: d.reverso || '' } : null;
    if (fotos) for (const b of [fotos.frente, fotos.reverso]) this.validarImagen(b, false);
    let folio;
    this.ctx.storage.transactionSync(() => {
      this.run(`INSERT INTO registros (uuid, clave, seccion, distrito, municipio, distrito_federal, rol, calidad, casilla_id, capturador_id, capturador, creado, creado_dia,
        capturado, nombre, paterno, materno, curp, domicilio, telefono) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        r.uuid, r.clave, r.seccion, r.distrito, r.municipio, r.distrito_federal, r.rol, r.calidad, r.casilla_id, r.capturador_id, r.capturador, r.creado, r.creado_dia,
        r.capturado, r.nombre, r.paterno, r.materno, r.curp, r.domicilio, r.telefono);
      folio = this.uno('SELECT folio FROM registros WHERE uuid = ?', uuid).folio;
      this.contar(r, +1, true);
      this.contarCasilla(r, +1);
      this.encolar('guardar', uuid, {}, fotos);
    });
    return { id: uuid, folio, status: 201 };
  }

  // Casilla por id; si ya no existe (cambió el catálogo mientras el celular estaba sin internet), la de la misma sección y tipo
  casillaVigente(id) {
    id = String(id);
    return this.uno('SELECT id, seccion FROM casillas WHERE id = ?', id) ||
      this.uno('SELECT id, seccion FROM casillas WHERE seccion = ? AND tipo = ? ORDER BY proceso DESC LIMIT 1', Number(seccionDeId(id)), tipoDeId(id));
  }
  publicoRegistro(r) {
    return { distrito_federal: r.distrito_federal || null, distrito_federal_nombre: r.df_nombre || '', id: r.uuid, folio: r.folio, uuid: r.uuid,
      nombre: r.nombre, paterno: r.paterno, materno: r.materno, clave: r.clave, curp: r.curp, domicilio: r.domicilio, telefono: r.telefono, seccion: r.seccion,
      distrito: r.distrito, municipio: r.municipio, rol: r.rol, calidad: r.calidad || null, casilla_id: r.casilla_id || null, casilla_tipo: tipoDeId(r.casilla_id) || null,
      capturador: r.capturador, capturador_id: r.capturador_id, capturado_at: r.capturado, created_at: r.creado,
      tiene_fotos: !!(r.foto_frente || r.foto_reverso || r.fotos_pendientes), carpeta: r.carpeta || null };
  }
  filtroRegistros(u, q) {
    const f = this.alcanceRegistros(u);
    const w = [f.w], p = [...f.p];
    if (q.distrito && ['admin', 'estatal', 'federal', 'asp_federal'].includes(u.rol)) { w.push('r.distrito = ?'); p.push(Number(q.distrito)); }
    if (q.federal && ['admin', 'estatal'].includes(u.rol)) { w.push('r.distrito_federal = ?'); p.push(Number(q.federal)); }
    if (q.municipio) { w.push('r.municipio = ?'); p.push(String(q.municipio)); }
    if (q.seccion) { w.push('r.seccion = ?'); p.push(Number(q.seccion)); }
    if (q.rol && ROLES.includes(q.rol)) { w.push('r.rol = ?'); p.push(q.rol); }
    if (q.rol === 'RCsin') w.push("r.rol = 'RC' AND r.casilla_id = ''"); // RC que se quedaron sin casilla al cambiar el catálogo
    if (q.capturador && u.rol !== 'capturador') { w.push('r.capturador_id = ?'); p.push(Number(q.capturador)); }
    if (q.clave) { w.push('r.clave = ?'); p.push(String(q.clave).toUpperCase().replace(/[^A-Z0-9]/g, '')); }
    return { w: w.join(' AND '), p };
  }
  // Total sin recorrer todos los registros cuando se puede usar la tabla de conteos
  totalRegistros(u, q) {
    if (!q.clave && !q.capturador && q.rol !== 'RCsin') {
      if (u.rol === 'capturador') {
        if (!q.municipio && !q.seccion && !q.rol) return (this.uno('SELECT registros FROM agg_capturador WHERE capturador_id = ?', u.id) || { registros: 0 }).registros;
      } else if (!esAsp(u)) {
        const f = this.alcance(u, 'a.'); const w = [f.w], p = [...f.p];
        if (q.distrito && ['admin', 'estatal', 'federal'].includes(u.rol)) { w.push('a.distrito = ?'); p.push(Number(q.distrito)); }
        if (q.federal && ['admin', 'estatal'].includes(u.rol)) { w.push('a.distrito_federal = ?'); p.push(Number(q.federal)); }
        if (q.municipio) { w.push('a.municipio = ?'); p.push(String(q.municipio)); }
        if (q.seccion) { w.push('a.seccion = ?'); p.push(Number(q.seccion)); }
        const col = q.rol && ROLES.includes(q.rol) ? q.rol.toLowerCase() : 'registros';
        return this.uno(`SELECT COALESCE(SUM(a.${col}),0) n FROM agg_seccion a WHERE ${w.join(' AND ')}`, ...p).n;
      }
    }
    const f = this.filtroRegistros(u, q);
    return this.uno(`SELECT COUNT(*) n FROM registros r WHERE ${f.w}`, ...f.p).n;
  }
  registros(u, q) {
    const f = this.filtroRegistros(u, q);
    const limit = Math.min(Number(q.limit) || 50, 200), page = Math.max(Number(q.page) || 1, 1);
    const filas = this.q(`SELECT r.*, s.df_nombre FROM registros r LEFT JOIN secciones s ON s.seccion = r.seccion
      WHERE ${f.w} ORDER BY r.folio DESC LIMIT ? OFFSET ?`, ...f.p, limit, (page - 1) * limit);
    if (filas.some((r) => !r.carpeta)) {
      const pend = new Set([...this.q("SELECT uuid FROM tareas WHERE tipo = 'guardar' AND (frente IS NOT NULL OR reverso IS NOT NULL)"),
        ...this.q('SELECT DISTINCT uuid FROM fotos_pend')].map((x) => x.uuid));
      for (const r of filas) if (!r.carpeta && pend.has(r.uuid)) r.fotos_pendientes = 1;
    }
    return { total: this.totalRegistros(u, q), page, limit, registros: filas.map((r) => this.publicoRegistro(r)) };
  }
  registroVisible(u, uuid) {
    const r = this.uno('SELECT * FROM registros WHERE uuid = ?', String(uuid));
    if (!r) throw fallo(404, 'No encontrado');
    if (u.rol === 'capturador' ? r.capturador_id !== u.id : !this.enAlcance(u, r)) throw fallo(404, 'No encontrado');
    return r;
  }
  // Fotos que esperan subir a Google: en binario y en pedazos de 1 MB
  fotoPend(uuid, lado, b64) {
    if (!b64) return;
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    for (let i = 0, k = 0; i < bin.length; i += 1048576, k++) this.run('INSERT OR REPLACE INTO fotos_pend (uuid, lado, parte, data) VALUES (?,?,?,?)', uuid, lado, k, bin.subarray(i, i + 1048576));
  }
  // Fotos que esperan subir a Google: van dentro de su tarea (1 sola fila). Si son muy grandes, en fotos_pend por pedazos.
  fotosATarea(fotos) {
    if (!fotos) return null;
    const bin = (b64) => (b64 ? Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) : null);
    return { frente: bin(fotos.frente), reverso: bin(fotos.reverso) };
  }
  aB64(data) {
    if (!data) return '';
    const u8 = new Uint8Array(data); let txt = '';
    for (let i = 0; i < u8.length; i += 32768) txt += String.fromCharCode.apply(null, u8.subarray(i, i + 32768));
    return btoa(txt);
  }
  fotoDeTarea(uuid, lado, tareaId) {
    const col = lado === 'reverso' ? 'reverso' : 'frente';
    const t = tareaId ? this.uno(`SELECT ${col} d FROM tareas WHERE id = ?`, tareaId)
      : this.uno(`SELECT ${col} d FROM tareas WHERE uuid = ? AND tipo = 'guardar' AND ${col} IS NOT NULL ORDER BY id LIMIT 1`, uuid);
    return t && t.d ? this.aB64(t.d) : this.leerFotoPend(uuid, lado);
  }
  leerFotoPend(uuid, lado) {
    const partes = this.q('SELECT data FROM fotos_pend WHERE uuid = ? AND lado = ? ORDER BY parte', uuid, lado);
    if (!partes.length) return '';
    let txt = '';
    for (const p of partes) { const u8 = new Uint8Array(p.data); for (let i = 0; i < u8.length; i += 32768) txt += String.fromCharCode.apply(null, u8.subarray(i, i + 32768)); }
    return btoa(txt);
  }
  async foto(u, d) {
    const r = this.registroVisible(u, d.id);
    const lado = d.lado === 'reverso' ? 'reverso' : 'frente';
    const id = lado === 'frente' ? r.foto_frente : r.foto_reverso;
    this.bitacora(u, 'ver_foto', `folio ${r.folio} ${lado}`);
    if (id) return this.google('int_foto', { id }, null, true, ESPERA_LECTURA);
    // Todavía no llega a Google: se muestra la que está esperando envío
    const b = this.fotoDeTarea(r.uuid, lado);
    if (!b) throw fallo(404, 'Sin foto');
    return { tipo: 'image/jpeg', data: b };
  }
  editarRegistro(u, d) {
    const r = this.registroVisible(u, d.id);
    const rol = ROLES.includes(d.rol) ? d.rol : r.rol;
    const conCal = ['RC', 'RG', 'RP'].includes(rol);
    const calidad = conCal ? (['propietario', 'suplente'].includes(d.calidad) ? d.calidad : (r.calidad || '')) : '';
    let cas = d.casilla_id === null ? '' : (d.casilla_id !== undefined ? String(d.casilla_id) : (r.casilla_id || ''));
    if (cas) { const c = this.casillaVigente(cas); if (!c || c.seccion !== r.seccion) throw fallo(400, 'La casilla no corresponde a la sección'); cas = c.id; }
    if (rol === 'RC' && !cas) throw fallo(400, 'Seleccione la casilla del RC');
    if (conCal && !calidad) throw fallo(400, 'Indique propietario o suplente');
    const nuevo = { ...r, rol, calidad, casilla_id: cas, telefono: d.telefono !== undefined ? soloTel(d.telefono) : r.telefono, actualizado: ahora() };
    this.ctx.storage.transactionSync(() => {
      this.run('UPDATE registros SET rol = ?, calidad = ?, casilla_id = ?, telefono = ?, actualizado = ? WHERE folio = ?', nuevo.rol, nuevo.calidad, nuevo.casilla_id, nuevo.telefono, nuevo.actualizado, r.folio);
      this.contar(r, -1, false); this.contar(nuevo, +1, false);
      this.contarCasilla(r, -1); this.contarCasilla(nuevo, +1);
      this.encolar('actualizar', r.uuid, {});
    });
    this.bitacora(u, 'editar_registro', 'folio ' + r.folio);
    return {};
  }
  borrarRegistro(u, d) {
    const r = this.registroVisible(u, d.id);
    this.ctx.storage.transactionSync(() => {
      this.run('DELETE FROM registros WHERE folio = ?', r.folio);
      this.run('DELETE FROM fotos_pend WHERE uuid = ?', r.uuid);
      this.contar(r, -1, true);
      this.contarCasilla(r, -1);
      this.encolar('borrar', r.uuid, { r: this.filaGoogle(r) });
    });
    this.bitacora(u, 'borrar_registro', 'folio ' + r.folio);
    return {};
  }
  misNumeros(u) {
    const a = this.uno('SELECT registros, rc FROM agg_capturador WHERE capturador_id = ?', u.id) || { registros: 0, rc: 0 };
    const h = this.uno('SELECT COALESCE(SUM(n),0) n FROM agg_dia WHERE dia = ? AND capturador_id = ?', hoyMX(), u.id);
    return { total: a.registros, hoy: h.n, rc: a.rc };
  }

  // ------------------------------------------------------------------ panel
  panel(u, q) {
    // El tablero se guarda 60 segundos: muchos jefes viéndolo a la vez no cargan la base
    const k = 'panel|' + [u.rol, u.distrito, u.municipio, u.secciones, u.distrito_federal, esAsp(u) ? u.id : ''].join('|') + '|' + JSON.stringify(q);
    const m = this.memo[k];
    let r;
    if (m && m.hasta > Date.now()) r = structuredClone(m.r);
    else {
      for (const x of Object.keys(this.memo)) if (x.startsWith('panel|') && this.memo[x].hasta <= Date.now()) delete this.memo[x];
      r = this.panelSQL(u, q);
      this.memo[k] = { r, hasta: Date.now() + 60000 };
      r = structuredClone(r);
    }
    // El administrador ve cuánto se ha usado hoy del plan gratis de Cloudflare
    if (u.rol === 'admin' && String(q.nivel || 'resumen') === 'resumen' && r.lista) r.lista.uso = this.usoPublico();
    return r;
  }
  panelSQL(u, q) {
    const nivel = String(q.nivel || 'resumen');
    const proceso = /^\d{4}$/.test(String(q.proceso || '')) ? String(q.proceso) : '2024';
    const filtros = (a) => {
      const f = this.alcance(u, a); const w = [f.w], p = [...f.p];
      if (q.distrito && ['admin', 'estatal', 'federal', 'asp_federal'].includes(u.rol)) { w.push(`${a}distrito = ?`); p.push(Number(q.distrito)); }
      if (q.municipio) { w.push(`${a}municipio = ?`); p.push(String(q.municipio)); }
      if (q.federal && ['admin', 'estatal'].includes(u.rol)) { w.push(`${a}distrito_federal = ?`); p.push(Number(q.federal)); }
      return { w: w.join(' AND '), p };
    };
    // Aspiración: sus registros cuentan aunque la persona viva fuera de su zona (solo se aplican los filtros que eligió)
    const filtrosEstructura = (a) => {
      const w = ['1=1'], p = [];
      if (q.distrito && u.rol === 'asp_federal') { w.push(`${a}distrito = ?`); p.push(Number(q.distrito)); }
      if (q.municipio) { w.push(`${a}municipio = ?`); p.push(String(q.municipio)); }
      return { w: w.join(' AND '), p };
    };
    if (nivel === 'capturadores') return { lista: this.panelCapturadores(u, q) };
    if (nivel === 'casillas') {
      const f = filtros('c.'); const w = [f.w, 'c.proceso = ?'], p = [...f.p, proceso];
      if (q.seccion) { w.push('c.seccion = ?'); p.push(Number(q.seccion)); }
      return { lista: this.q(`SELECT c.id, c.distrito, c.municipio, c.seccion, c.tipo, c.ubicacion, c.domicilio, COALESCE(a.prop,0) propietarios, COALESCE(a.sup,0) suplentes
        FROM casillas c LEFT JOIN agg_casilla a ON a.casilla_id = c.id WHERE ${w.join(' AND ')} ORDER BY c.seccion, c.tipo LIMIT 3000`, ...p) };
    }
    const grupos = { resumen: [], distritos: ['distrito'], federales: ['distrito_federal'], municipios: ['distrito', 'municipio'], secciones: ['distrito', 'municipio', 'seccion'] }[nivel];
    if (!grupos) throw fallo(400, 'Nivel desconocido');
    const sel = (a) => grupos.map((g) => `${a}${g} ${g}`).join(', ') + (grupos.length ? ',' : '');
    const grp = (a) => (grupos.length ? 'GROUP BY ' + grupos.map((g) => a + g).join(', ') : '');
    const clave = (x) => grupos.map((g) => x[g]).join('|');
    const fc = filtros('cs.');
    const cas = this.q(`SELECT ${sel('cs.')} SUM(cs.casillas) casillas, COALESCE(SUM(rs.con_rc),0) con_rc, COALESCE(SUM(rs.completas),0) completas,
      MAX(cs.distrito_nombre) nombre, MAX(cs.df_nombre) nombre_federal FROM cas_seccion cs LEFT JOIN rc_seccion rs ON rs.proceso = cs.proceso AND rs.seccion = cs.seccion
      WHERE cs.proceso = ? AND ${fc.w} ${grp('cs.')}`, proceso, ...fc.p);
    const fa = filtros('a.');
    // Aspiración: se cuenta solo lo de su estructura (directo de los registros de sus capturadores)
    const asp = esAsp(u), deEstructura = (a) => (asp ? ` AND ${a}capturador_id IN (SELECT id FROM usuarios WHERE jefe = ${Number(u.id)})` : '');
    const fe = asp ? filtrosEstructura('a.') : null;
    const regs = asp
      ? this.q(`SELECT ${sel('a.')} COUNT(*) registros, SUM(a.rol = 'RC') rc, SUM(a.rol = 'RG') rg, SUM(a.rol = 'RP') rp, SUM(a.rol = 'firma') firma, SUM(a.rol = 'apoyo') apoyo
        FROM registros a WHERE ${fe.w}${deEstructura('a.')} ${grp('a.')}`, ...fe.p)
      : this.q(`SELECT ${sel('a.')} SUM(a.registros) registros, SUM(a.rc) rc, SUM(a.rg) rg, SUM(a.rp) rp, SUM(a.firma) firma, SUM(a.apoyo) apoyo
      FROM agg_seccion a WHERE ${fa.w} ${grp('a.')}`, ...fa.p);
    const fd = asp ? filtrosEstructura('d.') : filtros('d.');
    const hoy = this.q(`SELECT ${sel('d.')} SUM(d.n) hoy FROM agg_dia d WHERE d.dia = ? AND ${fd.w}${deEstructura('d.')} ${grp('d.')}`, hoyMX(), ...fd.p);
    const vacio = (x) => ({ distrito: x.distrito, municipio: x.municipio, seccion: x.seccion, distrito_federal: x.distrito_federal || 0, nombre: x.nombre || '',
      nombre_federal: x.nombre_federal || '', casillas: 0, con_rc: 0, completas: 0, registros: 0, rc: 0, rg: 0, rp: 0, firma: 0, apoyo: 0, hoy: 0 });
    const g = new Map();
    for (const c of cas) { if (c.casillas == null && grupos.length) continue; const o = vacio(c); Object.assign(o, { casillas: c.casillas || 0, con_rc: c.con_rc, completas: c.completas }); g.set(clave(c), o); }
    for (const r of regs) { if (r.registros == null) continue; const k = clave(r); const o = g.get(k) || vacio(r); Object.assign(o, { registros: r.registros, rc: r.rc, rg: r.rg, rp: r.rp, firma: r.firma, apoyo: r.apoyo }); g.set(k, o); }
    for (const h of hoy) { if (h.hoy == null) continue; const k = clave(h); const o = g.get(k) || vacio(h); o.hoy = h.hoy; g.set(k, o); }
    const lista = [...g.values()].map((o) => ({ ...o, faltan: o.casillas - o.con_rc }));
    if (nivel === 'resumen') {
      const t = lista[0] || { ...vacio({}), faltan: 0 };
      const fu = u.rol === 'distrito' ? ' AND distrito = ?' : u.rol === 'municipal' ? ' AND municipio = ?' : '';
      let capt = this.q(`SELECT id, distrito, municipio, distrito_federal FROM usuarios WHERE rol = 'capturador' AND activo = 1${fu}`, ...(u.rol === 'distrito' ? [u.distrito] : u.rol === 'municipal' ? [u.municipio] : []));
      if (u.rol === 'federal') capt = capt.filter((x) => this.capturadorEnFederal(x, u.distrito_federal));
      if (asp) capt = this.q("SELECT id FROM usuarios WHERE rol = 'capturador' AND activo = 1 AND jefe = ?", u.id);
      return { lista: { ...t, capturadores: capt.length, catalogo: this.resumenCatalogo(proceso), proceso, pendientes_google: this.uno('SELECT COUNT(*) n FROM tareas').n } };
    }
    if (nivel === 'federales') lista.sort((a, b) => a.distrito_federal - b.distrito_federal);
    else lista.sort((a, b) => a.distrito - b.distrito || String(a.municipio).localeCompare(String(b.municipio)) || (a.seccion || 0) - (b.seccion || 0));
    return { lista };
  }
  panelCapturadores(u, q) {
    const fdist = u.rol === 'distrito' ? u.distrito : (q.distrito ? Number(q.distrito) : null);
    const ffed = u.rol === 'federal' ? u.distrito_federal : (q.federal ? Number(q.federal) : null);
    const hoy = new Map(this.q('SELECT capturador_id, SUM(n) n FROM agg_dia WHERE dia = ? GROUP BY capturador_id', hoyMX()).map((x) => [x.capturador_id, x.n]));
    return this.q(`SELECT u.*, COALESCE(a.registros,0) registros, COALESCE(a.rc,0) rc, a.ultimo FROM usuarios u LEFT JOIN agg_capturador a ON a.capturador_id = u.id
      WHERE u.rol IN ('capturador','distrito','federal')`).map((x) => this.normUsuario(x)).filter((x) => {
      if (esAsp(u)) return x.rol === 'capturador' && x.jefe === u.id && (!q.distrito || u.rol !== 'asp_federal' || x.distrito === Number(q.distrito) || x.distrito == null);
      if (u.rol === 'federal') return x.rol === 'capturador' && this.capturadorEnFederal(x, ffed) && (!fdist || x.distrito === fdist);
      if (u.rol === 'municipal') return x.rol === 'capturador' && x.municipio === u.municipio;
      if (ffed) return x.rol === 'federal' ? x.distrito_federal === ffed : (x.rol === 'capturador' && this.capturadorEnFederal(x, ffed));
      return !fdist || x.distrito === fdist;
    }).map((x) => ({ id: x.id, username: x.usuario, nombre: x.nombre, rol: x.rol, distrito: x.distrito, municipio: x.municipio, activo: x.activo ? 1 : 0,
      distrito_federal: x.distrito_federal, last_login: x.ultimo_acceso, registros: x.registros, rc: x.rc, hoy: hoy.get(x.id) || 0, ultimo: x.ultimo || null }))
      .sort((a, b) => b.registros - a.registros);
  }

  // ------------------------------------------------------------------ exportar (por páginas)
  exportar(u, q) {
    const f = this.filtroRegistros(u, q);
    const desde = Number(q.desde) || 0, cuantos = this.env.PRUEBA_LOCAL && Number(q.cuantos) > 0 ? Number(q.cuantos) : 4000;
    if (!desde) this.bitacora(u, 'exportar', JSON.stringify(q).slice(0, 200));
    // Nombres de distritos federales en memoria (no se lee la tabla de secciones por cada fila)
    if (!this.memo.dfNombre) this.memo.dfNombre = new Map(this.q('SELECT seccion, df_nombre FROM secciones').map((x) => [x.seccion, x.df_nombre]));
    const dfN = this.memo.dfNombre;
    // Con cursor ("tras" = última fila de la página anterior) cada página lee solo sus filas; "desde" queda para versiones viejas de la app
    let tras = null;
    try { tras = q.tras ? JSON.parse(q.tras) : null; } catch { tras = null; }
    const conCursor = Array.isArray(tras) && tras.length === 4;
    // El total solo en la primera página (contarlo en cada una gasta lecturas)
    const total = conCursor ? Number(q.total) || 0 : this.totalRegistros(u, q);
    const filas = conCursor
      ? this.q(`SELECT r.*, c.ubicacion cu, c.domicilio cd FROM registros r
        LEFT JOIN casillas c ON c.id = r.casilla_id WHERE ${f.w} AND (r.distrito, r.municipio, r.seccion, r.folio) > (?, ?, ?, ?)
        ORDER BY r.distrito, r.municipio, r.seccion, r.folio LIMIT ?`, ...f.p, Number(tras[0]), String(tras[1]), Number(tras[2]), Number(tras[3]), cuantos)
      : this.q(`SELECT r.*, c.ubicacion cu, c.domicilio cd FROM registros r
        LEFT JOIN casillas c ON c.id = r.casilla_id WHERE ${f.w} ORDER BY r.distrito, r.municipio, r.seccion, r.folio LIMIT ? OFFSET ?`, ...f.p, cuantos, desde);
    for (const r of filas) r.df_nombre = dfN.get(r.seccion) || '';
    const ult = filas[filas.length - 1];
    return { total, sig: ult ? JSON.stringify([ult.distrito, ult.municipio, ult.seccion, ult.folio]) : null, filas: filas.map((r) => [r.folio, r.clave, r.paterno, r.materno, r.nombre, r.curp, r.telefono, String(r.rol).toUpperCase(),
      String(r.calidad || '').toUpperCase(), r.distrito, r.distrito_federal ? `${r.distrito_federal}) ${r.df_nombre || ''}` : '', r.municipio, sec4(r.seccion),
      tipoDeId(r.casilla_id), r.casilla_id ? `${seccionDeId(r.casilla_id)}-${tipoDeId(r.casilla_id)}` : '', r.casilla_id ? (PROCESOS[procesoDeId(r.casilla_id)] || procesoDeId(r.casilla_id)) : '',
      r.cu || '', r.cd || '', r.domicilio, r.capturador, String(r.capturado || '').replace('T', ' ').slice(0, 16), r.permiso || 'SÍ']) };
  }

  // ------------------------------------------------------------------ usuarios
  validarUsuario(u, d, ex) {
    const rol = d.rol || (ex && ex.rol);
    if (!['admin', 'estatal', 'distrito', 'federal', 'municipal', 'capturador', ...ASP].includes(rol)) return 'Rol inválido';
    if (ex && !this.gestiona(u, ex)) return 'No tiene permiso sobre este usuario';
    if (u.rol === 'estatal' && (rol !== 'capturador' || (ex && ex.rol !== 'capturador'))) return 'Solo puede crear y editar capturadores';
    // Aspiración: sus capturadores siempre quedan en su zona y en su estructura
    if (esAsp(u)) {
      if (rol !== 'capturador') return 'Solo puede crear capturadores';
      if (u.rol === 'asp_federal') return { rol, distrito: null, distrito_federal: u.distrito_federal, municipio: '', jefe: u.id };
      if (u.rol === 'asp_local') return { rol, distrito: u.distrito, distrito_federal: null, municipio: '', jefe: u.id };
      return { rol, distrito: null, distrito_federal: null, municipio: u.municipio, jefe: u.id };
    }
    // Perfil de aspiración: lo da el administrador o el responsable de distrito federal (dentro de su distrito federal)
    if (ASP.includes(rol)) {
      if (!['admin', 'federal'].includes(u.rol)) return 'Solo el administrador o el responsable de distrito federal pueden dar perfiles de aspiración';
      const mio = u.rol === 'federal' ? u.distrito_federal : null;
      const val = (k) => (d[k] !== undefined ? d[k] : ex ? ex[k] : '');
      if (rol === 'asp_federal') {
        const df = mio || parseInt(val('distrito_federal'), 10);
        if (!(df > 0) || !this.uno('SELECT 1 x FROM secciones WHERE distrito_federal = ? LIMIT 1', df)) return 'Seleccione el distrito federal';
        return { rol, distrito: null, distrito_federal: df, municipio: '' };
      }
      if (rol === 'asp_local') {
        const dl = parseInt(val('distrito'), 10);
        if (!(dl > 0) || !this.uno(`SELECT 1 x FROM secciones WHERE distrito = ?${mio ? ' AND distrito_federal = ?' : ''} LIMIT 1`, dl, ...(mio ? [mio] : []))) return mio ? 'Seleccione un distrito local de su distrito federal' : 'Seleccione el distrito local';
        return { rol, distrito: dl, distrito_federal: null, municipio: '' };
      }
      const mun = norm(val('municipio'));
      if (!mun || !this.uno(`SELECT 1 x FROM secciones WHERE municipio = ?${mio ? ' AND distrito_federal = ?' : ''} LIMIT 1`, mun, ...(mio ? [mio] : []))) return mio ? 'Seleccione un municipio de su distrito federal' : 'Seleccione el municipio';
      return { rol, distrito: null, distrito_federal: null, municipio: mun };
    }
    if (u.rol === 'municipal') {
      if (rol !== 'capturador') return 'Solo puede crear capturadores';
      if (ex && (ex.rol !== 'capturador' || ex.municipio !== u.municipio)) return 'No tiene permiso sobre este usuario';
      // Siempre en su municipio: un distrito de ese municipio, o vacío = todo el municipio
      const dm = d.distrito === undefined && ex ? ex.distrito : d.distrito;
      const nd = dm === '' || dm == null || /^MUNICIPIO|^TODO|^ESTADO|^PRESIDENCIA/.test(norm(dm)) ? null : parseInt(dm, 10);
      if (nd != null && !(nd > 0)) return `Solo puede asignar distritos de ${u.municipio} o todo el municipio`;
      if (nd != null && !this.uno('SELECT 1 x FROM secciones WHERE distrito = ? AND municipio = ? LIMIT 1', nd, u.municipio)) return `El distrito local ${dm} no tiene secciones de ${u.municipio}`;
      return { rol, distrito: nd, distrito_federal: null, municipio: u.municipio };
    }
    if (u.rol === 'distrito' || u.rol === 'federal') {
      if (rol !== 'capturador') return u.rol === 'federal' ? 'Solo puede crear capturadores y perfiles de aspiración' : 'Solo puede crear capturadores';
      if (ex && ex.rol !== 'capturador') return 'No tiene permiso sobre este usuario';
    }
    if (rol === 'federal') {
      const df = parseInt(d.distrito_federal === undefined && ex ? ex.distrito_federal : d.distrito_federal, 10);
      if (!(df > 0) || !this.uno('SELECT 1 x FROM secciones WHERE distrito_federal = ? LIMIT 1', df)) return 'Indique el distrito federal';
      return { rol, distrito: null, distrito_federal: df };
    }
    if (rol === 'estatal') return { rol, distrito: null, distrito_federal: null };
    if (rol === 'municipal') {
      const mun = norm(d.municipio !== undefined ? d.municipio : (ex ? ex.municipio : ''));
      if (!mun || !this.uno('SELECT 1 x FROM secciones WHERE municipio = ? LIMIT 1', mun)) return 'Seleccione el municipio';
      return { rol, distrito: null, distrito_federal: null, municipio: mun };
    }
    // Capturador de todo un municipio (sin distrito): lo crea el administrador o el coordinador estatal
    const munIn = norm(d.municipio !== undefined ? d.municipio : (ex ? ex.municipio : ''));
    const dIn0 = d.distrito === undefined && ex ? (ex.distrito == null && ex.rol === 'capturador' ? (ex.distrito_federal ? 'federal' : ex.municipio ? 'municipio' : 'estado') : ex.distrito) : d.distrito;
    // Capturador de la diputación federal: todo un distrito federal
    if (rol === 'capturador' && /^(FEDERAL|DISTRITO FEDERAL|DIPUTACION FEDERAL)$/.test(norm(dIn0))) {
      if (!['admin', 'estatal', 'federal'].includes(u.rol)) return 'No tiene permiso para asignar un distrito federal completo';
      const df = u.rol === 'federal' ? u.distrito_federal : parseInt(d.distrito_federal === undefined && ex ? ex.distrito_federal : d.distrito_federal, 10);
      if (!(df > 0) || !this.uno('SELECT 1 x FROM secciones WHERE distrito_federal = ? LIMIT 1', df)) return 'Seleccione el distrito federal';
      return { rol, distrito: null, distrito_federal: df, municipio: '' };
    }
    if (rol === 'capturador' && /^(MUNICIPIO|TODO EL MUNICIPIO)$/.test(norm(dIn0))) {
      if (!['admin', 'estatal'].includes(u.rol)) return 'No tiene permiso para asignar un municipio completo';
      if (!munIn || !this.uno('SELECT 1 x FROM secciones WHERE municipio = ? LIMIT 1', munIn)) return 'Seleccione el municipio';
      return { rol, distrito: null, distrito_federal: null, municipio: munIn };
    }
    // "estado" = capturador de todo Michoacán (solo lo pueden dar el administrador y el coordinador estatal)
    const dIn = dIn0;
    const todoEstado = rol === 'capturador' && /^(ESTADO|TODO EL ESTADO|TODOS|MICHOACAN)$/.test(norm(dIn));
    if (todoEstado) {
      if (!['admin', 'estatal'].includes(u.rol)) return 'Solo el administrador o el coordinador estatal pueden dar todo el estado';
      return { rol, distrito: null, distrito_federal: null, estado: true };
    }
    const distrito = u.rol === 'distrito' ? u.distrito : (dIn === '' || dIn == null ? null : parseInt(dIn, 10));
    if (rol !== 'admin' && !(distrito > 0)) return 'Indique el distrito local (o "estado" para todo Michoacán)';
    if (u.rol === 'federal') {
      const mun = d.municipio !== undefined ? (d.municipio ? norm(d.municipio) : '') : (ex ? ex.municipio : '');
      if (!mun) return 'Seleccione el municipio';
      if (!this.capturadorEnFederal({ distrito, municipio: mun }, u.distrito_federal)) return 'Ese distrito local y municipio no están en su distrito federal';
    }
    return { rol, distrito: rol === 'admin' ? null : distrito, distrito_federal: null, ...(rol === 'admin' ? { municipio: '' } : {}) };
  }
  async crearUsuario(u, d) {
    const v = this.validarUsuario(u, d);
    if (typeof v === 'string') throw fallo(400, v);
    const usuario = String(d.username || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,40}$/.test(usuario)) throw fallo(400, `Usuario inválido "${usuario}" (solo letras, números, punto o guion)`);
    if (this.uno('SELECT 1 x FROM usuarios WHERE usuario = ?', usuario)) throw fallo(409, `El usuario "${usuario}" ya existe`);
    const clave = this.claveUsuario(d.clave, v.rol);
    if (d.password) { const debil = passDebil(d.password, usuario, v.rol); if (debil) throw fallo(400, debil); }
    const pass = d.password ? String(d.password).slice(0, 200) : passAleatoria();
    const sal = crypto.randomUUID();
    try {
    this.run(`INSERT INTO usuarios (usuario, hash, sal, nombre, telefono, rol, distrito, municipio, secciones, distrito_federal, creado, clave, jefe) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      usuario, await hashPass(pass, sal), sal, limpio(d.nombre, 100), soloTel(d.telefono), v.rol, v.distrito, v.municipio !== undefined ? v.municipio : v.rol === 'capturador' && !v.estado && d.municipio ? norm(d.municipio) : '',
      v.rol === 'capturador' && !v.estado ? listaSecciones(d.secciones) : '', v.distrito_federal, ahora(), clave, v.jefe || 0);
    } catch (e) { if (clave && /UNIQUE/i.test(String(e.message))) throw this.claveRepetida(clave); throw e; }
    return { username: usuario, password: pass };
  }
  // Valida la clave de elector de un usuario y revisa que no la tenga otro (en cualquier distrito). Es opcional.
  claveUsuario(valor, rol, idPropio = 0) {
    const clave = String(valor || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!clave) return ''; // opcional; si se escribe, no puede repetirse
    if (!RE_CLAVE.test(clave)) throw fallo(400, `La clave de elector "${clave}" no es válida: son 6 letras, 8 números, H o M y 3 números (18 en total)`);
    if (this.uno('SELECT 1 x FROM usuarios WHERE clave = ? AND id <> ?', clave, idPropio)) throw this.claveRepetida(clave);
    return clave;
  }
  claveRepetida(clave) {
    const o = this.uno('SELECT usuario, rol, distrito, municipio, distrito_federal, activo FROM usuarios WHERE clave = ?', clave);
    if (!o) return fallo(409, 'Esa clave de elector ya está dada de alta');
    const zona = o.rol === 'asp_municipal' ? o.municipio : o.rol === 'federal' || o.rol === 'asp_federal' || (o.distrito_federal && o.distrito == null) ? `distrito federal ${o.distrito_federal}` : o.distrito ? `distrito local ${o.distrito}${o.municipio ? ' · ' + o.municipio : ''}`
      : o.municipio ? o.municipio : o.rol === 'capturador' ? 'todo el estado' : 'la coordinación';
    const puesto = o.rol === 'capturador' ? 'capturador' : 'responsable';
    return fallo(409, `Esa persona ya tiene perfil de ${puesto} (usuario "${o.usuario}", ${zona}${Number(o.activo) === 1 ? '' : ', desactivado'}). No puede repetirse en otro distrito.`);
  }
  federalesDeUsuarios() {
    if (!this.memo.fedUsuarios) this.memo.fedUsuarios = this.federalesDeUsuariosSQL();
    return this.memo.fedUsuarios;
  }
  federalesDeUsuariosSQL() {
    const sec = this.q('SELECT seccion, distrito, municipio, distrito_federal FROM secciones WHERE distrito_federal > 0');
    const porDist = new Map(), porMun = new Map(), porSec = new Map(), porMunSolo = new Map();
    for (const s of sec) {
      if (!porDist.has(s.distrito)) porDist.set(s.distrito, new Set()); porDist.get(s.distrito).add(s.distrito_federal);
      if (!porMunSolo.has(s.municipio)) porMunSolo.set(s.municipio, new Set()); porMunSolo.get(s.municipio).add(s.distrito_federal);
      const km = s.distrito + '|' + s.municipio; if (!porMun.has(km)) porMun.set(km, new Set()); porMun.get(km).add(s.distrito_federal);
      porSec.set(s.seccion, s.distrito_federal);
    }
    const lista = (set) => [...(set || [])].sort((a, b) => a - b);
    return (x) => {
      if (x.rol === 'admin') return [];
      if (x.rol === 'federal' || x.rol === 'asp_federal') return x.distrito_federal ? [x.distrito_federal] : [];
      if (x.rol === 'distrito' || x.rol === 'asp_local') return lista(porDist.get(x.distrito));
      if (x.rol === 'asp_municipal') return lista(porMunSolo.get(x.municipio));
      if (x.rol === 'capturador' && x.distrito_federal && x.distrito == null) return [x.distrito_federal];
      if (x.rol === 'municipal' || (x.distrito == null && x.municipio)) return lista(porMunSolo.get(x.municipio));
      const s = seccionesDe(x);
      if (s.length) return lista(new Set(s.map((n) => porSec.get(n)).filter(Boolean)));
      return lista(x.municipio ? porMun.get(x.distrito + '|' + x.municipio) : porDist.get(x.distrito));
    };
  }
  listaUsuarios(u) {
    const fed = this.federalesDeUsuarios();
    const todos = this.q('SELECT * FROM usuarios ORDER BY rol, distrito, nombre').map((x) => this.normUsuario(x));
    const jefes = new Map(todos.filter((x) => esAsp(x)).map((x) => [x.id, x]));
    return { lista: todos.filter((x) => this.gestiona(u, x, fed)).map((x) => {
      const j = x.jefe ? jefes.get(x.jefe) : null;
      return { id: x.id, username: x.usuario, nombre: x.nombre, telefono: x.telefono, rol: x.rol, distrito: x.distrito, municipio: x.municipio,
        distrito_federal: x.distrito_federal, federales: fed(x), secciones: x.secciones, activo: x.activo ? 1 : 0, last_login: x.ultimo_acceso,
        created_at: x.creado, acepto_compromiso_at: x.acepto_compromiso || '', clave: x.clave || '',
        jefe: x.jefe || 0, estructura: j ? (j.nombre || j.usuario) : '', estructura_rol: j ? j.rol : '' };
    }) };
  }
  // ¿Puede ver y administrar a este usuario? (lista de usuarios, editar, borrar, nueva contraseña)
  gestiona(u, x, fed = this.federalesDeUsuarios()) {
    if (u.rol === 'admin') return true;
    if (esAsp(u)) return x.rol === 'capturador' && x.jefe === u.id;
    if (u.rol === 'estatal') return x.rol === 'capturador';
    if (u.rol === 'municipal') return x.rol === 'capturador' && x.municipio === u.municipio;
    // El responsable de distrito federal (de la casa) ve todo su distrito federal, también las aspiraciones que hay en él y sus estructuras
    if (u.rol === 'federal') return (x.rol === 'capturador' && this.capturadorEnFederal(x, u.distrito_federal)) || (esAsp(x) && fed(x).includes(u.distrito_federal));
    if (u.rol === 'distrito') return x.rol === 'capturador' && x.distrito === u.distrito;
    return false;
  }
  // ------------------------------------------------------------------ referentes de firmas
  // Cada quien ve los capturadores que ya ve en Usuarios, con sus 3 referentes
  referentes(u) {
    const caps = this.listaUsuarios(u).lista.filter((x) => x.rol === 'capturador');
    const porCap = new Map();
    for (const r of this.q('SELECT id, capturador_id, tipo, nombre, telefono, clave, cumplio, cumplio_fecha, nota, actualizado, por FROM referentes')) {
      if (!porCap.has(r.capturador_id)) porCap.set(r.capturador_id, []);
      porCap.get(r.capturador_id).push({ ...r, cumplio: Number(r.cumplio) ? 1 : 0 });
    }
    return { lista: caps.map((c) => ({ id: c.id, username: c.username, nombre: c.nombre, telefono: c.telefono, distrito: c.distrito, municipio: c.municipio,
      distrito_federal: c.distrito_federal, federales: c.federales, activo: c.activo, referentes: porCap.get(c.id) || [] })) };
  }
  capturadorVisible(u, id) {
    const c = this.listaUsuarios(u).lista.find((x) => x.id === Number(id) && x.rol === 'capturador');
    if (!c) throw fallo(403, 'Ese capturador no está en su zona');
    return c;
  }
  referenteRepetido(r, tipo) {
    const c = this.uno('SELECT usuario, nombre FROM usuarios WHERE id = ?', r.capturador_id) || {};
    return fallo(409, `Esa persona ya fue usada: es referente de ${TIPO_REF[r.tipo] || r.tipo} del capturador "${c.usuario || '?'}"${c.nombre ? ' (' + c.nombre + ')' : ''}. No puede repetirse.`, 'REF_USADO');
  }
  guardarReferente(u, d) {
    const cap = this.capturadorVisible(u, d.capturador_id);
    const tipo = String(d.tipo || '');
    if (!TIPO_REF[tipo]) throw fallo(400, 'Elija para qué candidatura es el referente');
    const nombre = mayus(d.nombre, 120).replace(/\s+/g, ' ');
    if (nombre.length < 5 || !/[A-ZÑ]{2}/.test(norm(nombre))) throw fallo(400, 'Escriba el nombre completo del referente');
    const telefono = soloTel(d.telefono);
    if (d.telefono && telefono.length !== 10) throw fallo(400, 'El teléfono debe tener 10 números');
    const clave = String(d.clave || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clave && !RE_CLAVE.test(clave)) throw fallo(400, `La clave de elector "${clave}" no es válida: son 6 letras, 8 números, H o M y 3 números (18 en total)`);
    const ex = this.uno('SELECT * FROM referentes WHERE capturador_id = ? AND tipo = ?', cap.id, tipo);
    const idPropio = ex ? ex.id : 0;
    if (clave) {
      const otro = this.uno('SELECT * FROM referentes WHERE clave = ? AND id <> ?', clave, idPropio);
      if (otro) throw this.referenteRepetido(otro, tipo);
      const usr = this.uno("SELECT usuario FROM usuarios WHERE clave = ? AND rol = 'capturador'", clave);
      if (usr) throw fallo(409, `Esa persona es capturador (usuario "${usr.usuario}"). El referente debe ser otra persona dedicada a las firmas.`, 'REF_USADO');
    }
    const nombreN = norm(nombre);
    // Mismo nombre sin clave para distinguir: se avisa y se pide confirmar
    if (!d.confirmar) {
      const mismo = this.uno('SELECT * FROM referentes WHERE nombre_n = ? AND id <> ? AND (clave = \'\' OR ? = \'\' OR clave = ?)', nombreN, idPropio, clave, clave);
      if (mismo) { const e = this.referenteRepetido(mismo, tipo); e.code = 'REF_MISMO_NOMBRE'; e.message = e.message.replace('Esa persona ya fue usada', 'Ya hay un referente con ese mismo nombre').replace('No puede repetirse.', '¿Es otra persona?'); throw e; }
    }
    const cumplio = d.cumplio === undefined ? (ex ? Number(ex.cumplio) : 0) : (d.cumplio ? 1 : 0);
    const fechaC = cumplio ? (ex && Number(ex.cumplio) ? ex.cumplio_fecha : ahora()) : '';
    const nota = limpio(d.nota, 300);
    try {
      if (ex) this.run('UPDATE referentes SET nombre = ?, nombre_n = ?, telefono = ?, clave = ?, cumplio = ?, cumplio_fecha = ?, nota = ?, actualizado = ?, por = ? WHERE id = ?',
        nombre, nombreN, telefono, clave, cumplio, fechaC, nota, ahora(), u.usuario, ex.id);
      else this.run('INSERT INTO referentes (capturador_id, tipo, nombre, nombre_n, telefono, clave, cumplio, cumplio_fecha, nota, creado, actualizado, por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
        cap.id, tipo, nombre, nombreN, telefono, clave, cumplio, fechaC, nota, ahora(), ahora(), u.usuario);
    } catch (e) {
      if (/UNIQUE/i.test(String(e.message))) { const o = clave && this.uno('SELECT * FROM referentes WHERE clave = ?', clave); throw o ? this.referenteRepetido(o, tipo) : fallo(409, 'Ese capturador ya tiene referente de ' + TIPO_REF[tipo]); }
      throw e;
    }
    this.bitacora(u, 'referente', `${ex ? 'editó' : 'agregó'} ${TIPO_REF[tipo]} de ${cap.username}: ${nombre}`);
    return { ok: true };
  }
  cumplioReferente(u, d) {
    const r = this.uno('SELECT * FROM referentes WHERE id = ?', Number(d.id));
    if (!r) throw fallo(404, 'No encontrado');
    const cap = this.capturadorVisible(u, r.capturador_id);
    const c = d.cumplio ? 1 : 0;
    this.run('UPDATE referentes SET cumplio = ?, cumplio_fecha = ?, actualizado = ?, por = ? WHERE id = ?', c, c ? ahora() : '', ahora(), u.usuario, r.id);
    this.bitacora(u, 'referente', `${c ? 'marcó cumplido' : 'quitó cumplido'} ${TIPO_REF[r.tipo]} de ${cap.username}: ${r.nombre}`);
    return { ok: true, cumplio: c };
  }
  borrarReferente(u, d) {
    const r = this.uno('SELECT * FROM referentes WHERE id = ?', Number(d.id));
    if (!r) throw fallo(404, 'No encontrado');
    const cap = this.capturadorVisible(u, r.capturador_id);
    this.run('DELETE FROM referentes WHERE id = ?', r.id);
    this.bitacora(u, 'referente', `quitó ${TIPO_REF[r.tipo]} de ${cap.username}: ${r.nombre}`);
    return { ok: true };
  }
  parseCSV(text) {
    const first = text.split('\n')[0];
    const sep = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true; else if (c === sep) { row.push(cur); cur = ''; }
      else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; } else if (c !== '\r') cur += c;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }
  async importarUsuarios(u, d) {
    const rows = this.parseCSV(String(d.csv || '').replace(/^﻿/, ''));
    const head = (rows.shift() || []).map((h) => norm(h).toLowerCase());
    const idx = (re) => head.findIndex((h) => re.test(h));
    const dl = idx(/^distrito( local)?$/);
    const col = { username: idx(/usuario|user/), nombre: idx(/nombre/), rol: idx(/^rol/), distrito: dl >= 0 ? dl : idx(/^distrito(?!.*federal)/), distrito_federal: idx(/federal/),
      municipio: idx(/municipio/), secciones: idx(/seccion/), telefono: idx(/telefono|celular/), password: idx(/contrasena|password/), clave: idx(/clave|elector|^ine$/) };
    if (col.username < 0) throw fallo(400, 'El CSV debe tener la columna "usuario"');
    const creados = [], errores = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r.some((x) => String(x).trim())) continue;
      const dd = {}; for (const [k, j] of Object.entries(col)) if (j >= 0) dd[k] = r[j];
      dd.rol = String(dd.rol || 'capturador').trim().toLowerCase();
      try { const c = await this.crearUsuario(u, dd); c.nombre = dd.nombre || ''; creados.push(c); }
      catch (e) { errores.push(`Fila ${i + 2}: ${e.message}`); }
    }
    this.bitacora(u, 'importar_usuarios', creados.length + ' creados');
    return { creados, errores };
  }
  editarUsuario(u, d) {
    const ex = this.usuario(d.id);
    if (!ex) throw fallo(404, 'No encontrado');
    if (ex.id === u.id && d.activo === false) throw fallo(400, 'No puede desactivarse a sí mismo');
    const v = this.validarUsuario(u, d, ex);
    if (typeof v === 'string') throw fallo(400, v);
    const activo = d.activo === undefined ? (ex.activo ? 1 : 0) : (d.activo ? 1 : 0);
    const clave = d.clave !== undefined && String(d.clave || '').trim() ? this.claveUsuario(d.clave, v.rol, ex.id) : (ex.clave || '');
    const municipio = v.municipio !== undefined ? v.municipio : v.rol === 'capturador' && !v.estado ? (d.municipio !== undefined ? (d.municipio ? norm(d.municipio) : '') : ex.municipio) : '';
    const secciones = v.rol === 'capturador' && !v.estado ? (d.secciones !== undefined ? listaSecciones(d.secciones) : ex.secciones) : '';
    try {
    this.run(`UPDATE usuarios SET nombre = ?, telefono = ?, rol = ?, distrito = ?, distrito_federal = ?, municipio = ?, secciones = ?, activo = ?, tv = tv + ?, clave = ? WHERE id = ?`,
      d.nombre !== undefined ? limpio(d.nombre, 100) : ex.nombre, d.telefono !== undefined ? soloTel(d.telefono) : ex.telefono, v.rol, v.distrito, v.distrito_federal,
      municipio, secciones, activo, !activo && ex.activo ? 1 : 0, clave, ex.id);
    } catch (e) { if (clave && /UNIQUE/i.test(String(e.message))) throw this.claveRepetida(clave); throw e; }
    this.bitacora(u, 'editar_usuario', ex.usuario);
    return {};
  }
  borrarUsuario(u, d) {
    const ex = this.usuario(d.id);
    if (!ex) throw fallo(404, 'No encontrado');
    if (ex.id === u.id) throw fallo(400, 'No puede borrarse a sí mismo');
    if (!this.gestiona(u, ex)) throw fallo(403, 'No tiene permiso');
    if (ex.rol === 'admin' && !this.uno("SELECT 1 x FROM usuarios WHERE rol = 'admin' AND activo = 1 AND id <> ?", ex.id)) throw fallo(400, 'No se puede borrar al único administrador');
    this.run('DELETE FROM usuarios WHERE id = ?', ex.id);
    this.run('DELETE FROM referentes WHERE capturador_id = ?', ex.id);
    if (esAsp(ex)) this.run('UPDATE usuarios SET jefe = 0 WHERE jefe = ?', ex.id); // su estructura queda con la casa
    this.bitacora(u, 'borrar_usuario', `${ex.usuario} (${ex.rol})`);
    return {};
  }
  async resetUsuario(u, d) {
    const ex = this.usuario(d.id);
    if (!ex) throw fallo(404, 'No encontrado');
    if (!this.gestiona(u, ex)) throw fallo(403, 'No tiene permiso');
    const pass = passAleatoria(), sal = crypto.randomUUID();
    this.run('UPDATE usuarios SET hash = ?, sal = ?, debe_cambiar = 1, tv = tv + 1 WHERE id = ?', await hashPass(pass, sal), sal, ex.id);
    this.bitacora(u, 'reset_password', ex.usuario);
    return { username: ex.usuario, password: pass };
  }

  // ------------------------------------------------------------------ Google (expedientes y copia en la Hoja), en segundo plano
  // Turno para hablar con Google: Google atiende ~30 llamadas a la vez por cuenta y rechaza las demás.
  // Aquí se forman en fila (máximo LIMITE_GOOGLE a la vez); las lecturas de INE (alguien esperando) pasan antes que los envíos a la Hoja.
  turnoGoogle(prioridad, espera) {
    if (this.gActivos < LIMITE_GOOGLE) { this.gActivos++; return Promise.resolve(); }
    return new Promise((ok, no) => {
      const cola = prioridad ? this.gColaLeer : this.gColaFondo, yo = { ok, t: null };
      if (espera) yo.t = setTimeout(() => { const i = cola.indexOf(yo); if (i >= 0) cola.splice(i, 1); no(fallo(503, 'Google está ocupado; se lee en el celular')); }, espera);
      cola.push(yo);
    });
  }
  soltarGoogle() {
    const sig = this.gColaLeer.shift() || this.gColaFondo.shift();
    if (sig) { if (sig.t) clearTimeout(sig.t); sig.ok(); } else this.gActivos = Math.max(0, this.gActivos - 1);
  }
  async google(accion, datos, url, prioridad = false, espera = 0) {
    await this.turnoGoogle(prioridad, espera);
    try { return await this.googleDirecto(accion, datos, url); } finally { this.soltarGoogle(); }
  }
  async googleDirecto(accion, datos, url) {
    let r;
    try {
      r = await fetch(url || this.env.GOOGLE_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ accion, datos: { ...datos, secreto: this.env.GOOGLE_SECRETO } }), redirect: 'follow' });
    } catch (e) { throw fallo(504, 'No se pudo conectar con Google. Intente de nuevo.'); }
    let j;
    try { j = await r.json(); } catch { throw fallo(502, 'Google no respondió bien. Intente de nuevo.'); }
    if (!j.ok) throw fallo(j.status || 502, j.error || 'Error en Google', j.code);
    delete j.ok;
    return j;
  }
  // Lector de Google con un reintento: con mucha gente a la vez Google puede rechazar por un momento ("demasiadas a la vez")
  async leerGoogle(b64) {
    const t0 = Date.now();
    try { return await this.google('int_leerINE', { frente: b64, reverso: '' }, null, true, ESPERA_LECTURA); } catch (e) {
      if ((e.status && e.status < 500 && e.status !== 429) || e.status === 503 && /ocupado/.test(e.message)) throw e;
      await new Promise((r) => setTimeout(r, 700 + Math.random() * 1500));
      return this.google('int_leerINE', { frente: b64, reverso: '' }, null, true, Math.max(1000, ESPERA_LECTURA - (Date.now() - t0)));
    }
  }
  filaGoogle(r) {
    return { folio: r.folio, uuid: r.uuid, seccion: r.seccion, distrito: r.distrito, municipio: r.municipio, rol: r.rol, calidad: r.calidad || '', casilla_id: r.casilla_id || '',
      capturador_id: r.capturador_id, creado: r.creado, clave: r.clave, nombre: r.nombre, paterno: r.paterno || '', materno: r.materno || '', curp: r.curp || '',
      domicilio: r.domicilio || '', telefono: r.telefono || '', casilla: tipoDeId(r.casilla_id), capturador: r.capturador, capturado: r.capturado, permiso: r.permiso || 'SÍ',
      foto_frente: r.foto_frente || '', foto_reverso: r.foto_reverso || '', actualizado: r.actualizado || '', carpeta: r.carpeta || '',
      df_texto: r.distrito_federal ? `${r.distrito_federal}) ${r.df_nombre || ''}` : '' };
  }
  encolar(tipo, uuid, datos, fotos) {
    let f = this.fotosATarea(fotos);
    // Una fila aguanta 2 MB: si las fotos pasan de eso, van por pedazos en fotos_pend
    if (f && ((f.frente ? f.frente.length : 0) + (f.reverso ? f.reverso.length : 0)) > 1900000) {
      this.fotoPend(uuid, 'frente', fotos.frente); this.fotoPend(uuid, 'reverso', fotos.reverso); f = null;
    }
    this.run('INSERT INTO tareas (tipo, uuid, datos, proximo, frente, reverso) VALUES (?,?,?,?,?,?)', tipo, uuid, JSON.stringify(datos || {}), Date.now(),
      f && f.frente ? f.frente : null, f && f.reverso ? f.reverso : null);
    // Si Google está en descanso (no respondía), el registro espera en la fila a que termine el descanso
    if (this.descansoHasta === undefined) this.descansoHasta = Number((this.uno("SELECT v FROM meta WHERE k = 'descanso'") || { v: 0 }).v);
    this.programar(Math.max(Date.now() + 1500, this.descansoHasta || 0));
  }
  // Una sola alarma a la vez (cada alarma cuenta como petición): se juntan los envíos de varios segundos
  programar(cuando) {
    if (this.alarmaPara && this.alarmaPara <= cuando && this.alarmaPara > Date.now() - 60000) return;
    this.alarmaPara = cuando;
    this.ctx.storage.setAlarm(cuando);
  }
  async alarm() {
    this.alarmaPara = null;
    this.contarPeticion();
    this.lect = 0; this.escr = 0;
    const inicio = Date.now();
    // Envía a Google de 5 en 5 (cada envío tarda unos segundos), durante máximo 2 minutos por turno.
    // De cada registro solo va su tarea más vieja (guardar antes que actualizar o borrar).
    // La fila se lee UNA vez por turno (sin los datos ni las fotos): así, aunque haya miles en espera o Google
    // esté caído, no se gasta de más del plan gratis y no se queda revisando la fila sin parar.
    const vistos = new Map(), listas = [];
    let espera = Infinity, ultimo = 0, detras = false;
    for (const t of this.q('SELECT id, uuid, proximo FROM tareas ORDER BY id')) {
      ultimo = t.id;
      // Otra tarea del mismo registro (ej. una corrección): va en cuanto se envíe la primera
      if (vistos.has(t.uuid)) { if (vistos.get(t.uuid)) detras = true; continue; }
      const lista = t.proximo <= inicio;
      vistos.set(t.uuid, lista);
      if (lista) listas.push(t.id); else espera = Math.min(espera, t.proximo);
    }
    let i = 0, fallasSeguidas = 0;
    while (i < listas.length && Date.now() - inicio < 120000) {
      const lote = listas.slice(i, i + 5).map((id) => this.uno('SELECT id, tipo, uuid, datos, intentos, proximo FROM tareas WHERE id = ?', id)).filter(Boolean);
      i += 5;
      const res = await Promise.all(lote.map((t) => this.enviarTarea(t)));
      // Si fallan dos tandas completas seguidas, Google no está respondiendo: se deja descansar y se reintenta luego
      for (const x of res) if (x !== true) espera = Math.min(espera, x); // cuándo toca reintentar lo que falló
      fallasSeguidas = res.length && res.every((x) => x !== true) ? fallasSeguidas + 1 : 0;
      if (fallasSeguidas >= 2) break;
    }
    // Lo que quedó sin enviar en este turno sigue listo: el siguiente turno empieza enseguida
    if (i < listas.length) espera = Math.min(espera, Date.now());
    // Tareas que esperaban detrás de otra del mismo registro, o que llegaron mientras se enviaba: siguiente turno, enseguida
    if (detras && i > 0) espera = Math.min(espera, Date.now());
    if (this.uno('SELECT id FROM tareas WHERE id > ? LIMIT 1', ultimo)) espera = Math.min(espera, Date.now());
    // Google no responde: descanso de 30 s, 1, 2, 4 y hasta 5 min mientras siga así (nada se pierde: todo espera en la fila)
    // (se apunta en la base: el servidor puede reiniciarse entre turnos)
    const caidas = fallasSeguidas >= 2 ? Number((this.uno("SELECT v FROM meta WHERE k = 'caidas'") || { v: 0 }).v) + 1 : 0;
    if (caidas) {
      this.descansoHasta = Date.now() + Math.min(5 * 60000, 30000 * 2 ** Math.min(caidas - 1, 4));
      espera = this.descansoHasta;
      this.run("INSERT OR REPLACE INTO meta (k, v) VALUES ('caidas', ?), ('descanso', ?)", String(caidas), String(this.descansoHasta));
    } else if (i > 0 && this.descansoHasta !== 0) { this.descansoHasta = 0; this.run("DELETE FROM meta WHERE k IN ('caidas', 'descanso')"); }
    if (espera < Infinity) this.programar(Math.max(espera, Date.now() + 1500));
    if (this.env.MEDIR) console.log(`alarma: lecturas ${this.lect}, escrituras ${this.escr}, listas ${listas.length}, enviadas ${i}, siguiente en ${Math.round((espera - Date.now()) / 1000)} s`);
  }
  async enviarTarea(t) {
    try {
      const d = JSON.parse(t.datos || '{}');
      if (t.tipo === 'borrar') await this.google('int_borrar', { r: d.r });
      else {
        const r = this.uno('SELECT r.*, s.df_nombre FROM registros r LEFT JOIN secciones s ON s.seccion = r.seccion WHERE r.uuid = ?', t.uuid);
        if (r) {
          if (t.tipo === 'guardar') {
            // Se apunta ANTES de mandar: si el servidor se reinicia a media entrega, el siguiente intento ya no va como "nuevo"
            // (Google busca el renglón y lo actualiza en lugar de agregar otro: nunca queda repetido en la Hoja)
            if (t.intentos === 0) this.run('UPDATE tareas SET intentos = 1 WHERE id = ?', t.id);
            const res = await this.google('int_guardar', { r: this.filaGoogle(r), nuevo: t.intentos === 0 && !r.carpeta,
              frente: r.carpeta ? '' : (this.fotoDeTarea(t.uuid, 'frente', t.id) || d.frente || ''), reverso: r.carpeta ? '' : (this.fotoDeTarea(t.uuid, 'reverso', t.id) || d.reverso || '') });
            // El expediente se apunta aunque la Hoja haya fallado: así el reintento ya no lo vuelve a crear
            if (res.carpeta || res.foto_frente || res.foto_reverso || r.carpeta) {
              this.run('UPDATE registros SET carpeta = ?, foto_frente = ?, foto_reverso = ? WHERE uuid = ?', res.carpeta || r.carpeta || '', res.foto_frente || r.foto_frente || '', res.foto_reverso || r.foto_reverso || '', t.uuid);
              this.run('DELETE FROM fotos_pend WHERE uuid = ?', t.uuid);
            }
            if (res.hoja === false) throw new Error('Hoja: ' + (res.error_hoja || 'no se pudo escribir'));
          } else await this.google('int_actualizar', { r: this.filaGoogle(r) });
        }
      }
      this.run('DELETE FROM tareas WHERE id = ?', t.id);
      return true;
    } catch (e) {
      const intentos = t.intentos + 1;
      // Reintentos: 30 s, 1, 2, 4, 8 min… y como máximo cada 15 min
      const proximo = Date.now() + Math.min(15 * 60000, 15000 * 2 ** Math.min(intentos, 8));
      this.run('UPDATE tareas SET intentos = ?, proximo = ?, error = ? WHERE id = ?', intentos, proximo, String(e.message).slice(0, 300), t.id);
      return proximo;
    }
  }

  // ------------------------------------------------------------------ migración desde Google (protegida con clave)
  async migracion(a, d) {
    if (!this.env.PRUEBA_LOCAL && !this.env.PERMITIR_MIGRACION) throw fallo(404, 'Acción desconocida');
    if (!this.env.SECRETO_MIGRACION || String(this.env.SECRETO_MIGRACION).length < 3 || !iguales(String(d.clave || ''), this.env.SECRETO_MIGRACION)) throw fallo(403, 'No autorizado');
    if (a === 'mig_casillas') { this.insertarCasillas(d.filas || [], String(d.proceso || '2024')); return { n: (d.filas || []).length }; }
    if (a === 'mig_reconstruir') { this.reconstruir(); this.recontarTodo(); return this.resumenCatalogo(); }
    if (a === 'mig_usuarios') {
      this.ctx.storage.transactionSync(() => {
        for (const x of d.usuarios || []) {
          this.run(`INSERT OR REPLACE INTO usuarios (id, usuario, hash, sal, nombre, telefono, rol, distrito, municipio, secciones, distrito_federal, activo, tv, debe_cambiar,
            acepto_compromiso, ultimo_acceso, creado) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, Number(x.id), String(x.usuario).toLowerCase(), String(x.hash), String(x.sal),
            String(x.nombre || ''), String(x.telefono || ''), String(x.rol), x.distrito === '' || x.distrito == null ? null : Number(x.distrito), String(x.municipio || ''),
            listaSecciones(x.secciones), Number(x.distrito_federal) || null, Number(x.activo) === 1 ? 1 : 0, Number(x.tv) || 0, Number(x.debe_cambiar) === 1 ? 1 : 0,
            String(x.acepto_compromiso || ''), String(x.ultimo_acceso || ''), String(x.creado || ''));
        }
      });
      return { n: (d.usuarios || []).length };
    }
    if (a === 'mig_registros') {
      this.ctx.storage.transactionSync(() => {
        for (const x of d.registros || []) {
          const creado = String(x.creado || x.capturado || ahora());
          this.run(`INSERT OR REPLACE INTO registros (folio, uuid, clave, seccion, distrito, municipio, distrito_federal, rol, calidad, casilla_id, capturador_id, capturador, creado,
            creado_dia, capturado, nombre, paterno, materno, curp, domicilio, telefono, permiso, foto_frente, foto_reverso, carpeta, actualizado)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, Number(x.folio), String(x.uuid), String(x.clave), Number(x.seccion), Number(x.distrito), String(x.municipio),
            0, String(x.rol), String(x.calidad || ''), String(x.casilla_id || ''), Number(x.capturador_id), String(x.capturador || ''), creado, diaMX(creado),
            String(x.capturado || creado), String(x.nombre || ''), String(x.paterno || ''), String(x.materno || ''), String(x.curp || ''), String(x.domicilio || ''),
            soloTel(x.telefono), String(x.permiso || 'SÍ'), String(x.foto_frente || ''), String(x.foto_reverso || ''), String(x.carpeta || ''), String(x.actualizado || ''));
        }
      });
      return { n: (d.registros || []).length };
    }
    if (a === 'mig_bitacora') {
      for (const b of d.bitacora || []) this.run('INSERT INTO bitacora (fecha, usuario, accion, detalle) VALUES (?,?,?,?)', String(b.fecha), String(b.usuario), String(b.accion), String(b.detalle || ''));
      return { n: (d.bitacora || []).length };
    }
    if (a === 'mig_estado') {
      const c = (t) => this.uno(`SELECT COUNT(*) n FROM ${t}`).n;
      return { usuarios: c('usuarios'), registros: c('registros'), casillas: c('casillas'), secciones: c('secciones'), tareas: c('tareas'), bitacora: c('bitacora'),
        fotos_pend: this.uno("SELECT COUNT(DISTINCT uuid) n FROM (SELECT uuid FROM fotos_pend UNION SELECT uuid FROM tareas WHERE frente IS NOT NULL OR reverso IS NOT NULL)").n,
        google: this.env.GOOGLE_URL, uso: this.usoPublico(),
        errores: this.q('SELECT tipo, uuid, intentos, error FROM tareas WHERE intentos > 0 LIMIT 10'),
        muestra: this.q('SELECT folio, carpeta, foto_frente, foto_reverso FROM registros ORDER BY folio LIMIT 10') };
    }
    // Cambio de cuenta de Google: baja las fotos de la cuenta anterior y vuelve a mandar cada registro a la cuenta nueva,
    // que crea su expediente (carpeta, fotos, Datos.txt) y la copia en la Hoja. Por páginas (desde = último folio procesado).
    if (a === 'mig_reenviar') {
      const ant = String(d.anterior || '');
      if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(ant) && !(this.env.PRUEBA_LOCAL && /^http:\/\/localhost:\d+\/exec$/.test(ant))) throw fallo(400, 'Falta la dirección anterior');
      if (ant === this.env.GOOGLE_URL) throw fallo(400, 'La dirección anterior es la misma que la actual');
      const lista = this.q('SELECT folio, uuid, foto_frente, foto_reverso FROM registros WHERE folio > ? ORDER BY folio LIMIT ?', Number(d.desde) || 0, Math.min(Number(d.cuantos) || 10, 25));
      const hechos = [];
      for (const x of lista) {
        const fotos = {};
        for (const [lado, id] of [['frente', x.foto_frente], ['reverso', x.foto_reverso]]) {
          if (!id) continue;
          try { fotos[lado] = (await this.google('int_foto', { id }, ant)).data || ''; } catch (e) { fotos[lado] = ''; }
        }
        // Si alguna foto no se pudo bajar, el registro no se toca (conserva sus fotos en la cuenta anterior) y se reporta
        if ((x.foto_frente && !fotos.frente) || (x.foto_reverso && !fotos.reverso)) { hechos.push({ folio: x.folio, error: 'no se pudieron bajar sus fotos; no se tocó' }); continue; }
        this.ctx.storage.transactionSync(() => {
          this.run("DELETE FROM tareas WHERE uuid = ? AND tipo IN ('guardar','actualizar')", x.uuid);
          this.run('DELETE FROM fotos_pend WHERE uuid = ?', x.uuid);
          this.run("UPDATE registros SET carpeta = '', foto_frente = '', foto_reverso = '' WHERE uuid = ?", x.uuid);
          this.encolar('guardar', x.uuid, {}, (fotos.frente || fotos.reverso) ? { frente: fotos.frente || '', reverso: fotos.reverso || '' } : null);
        });
        hechos.push({ folio: x.folio, frente: !!fotos.frente, reverso: !!fotos.reverso });
      }
      return { hechos, ultimo: lista.length ? lista[lista.length - 1].folio : null, quedan: lista.length ? this.uno('SELECT COUNT(*) n FROM registros WHERE folio > ?', lista[lista.length - 1].folio).n : 0 };
    }
    throw fallo(404, 'Acción desconocida');
  }
}
