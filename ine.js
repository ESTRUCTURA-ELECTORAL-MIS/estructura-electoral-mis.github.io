// Interpreta el texto leído (OCR) de una credencial INE, frente y reverso.
// Extrae: nombre, apellidos, clave de elector (18), CURP (18), sección (4 dígitos) y domicilio.

export const RE_CLAVE = /^[A-Z]{6}\d{8}[HMX]\d{3}$/;
export const RE_CURP = /^[A-Z][AEIOUX][A-Z]{2}\d{6}[HMX][A-Z]{2}[B-DF-HJ-NP-TV-Z]{3}[A-Z\d]\d$/;

export function curpDigito(curp17) {
  const dic = '0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ';
  let suma = 0;
  for (let i = 0; i < 17; i++) suma += dic.indexOf(curp17[i]) * (18 - i);
  const d = 10 - (suma % 10);
  return d === 10 ? '0' : String(d);
}
export const claveValida = (c) => RE_CLAVE.test(c || '');
export const curpValida = (c) => RE_CURP.test(c || '') && curpDigito(c.slice(0, 17)) === c[17];

const sinAcentos = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

// Correcciones típicas del OCR según la posición espere letra o número
const A_NUM = { O: '0', Q: '0', D: '0', U: '0', I: '1', L: '1', T: '1', J: '1', Z: '2', E: '3', A: '4', S: '5', G: '6', B: '8', '|': '1' };
const A_LET = { '0': 'O', '1': 'I', '2': 'Z', '3': 'E', '4': 'A', '5': 'S', '6': 'G', '7': 'T', '8': 'B' };
function ajustar(s, patron) { // patron: 'L' letra, 'N' número, 'S' sexo H/M, 'X' cualquiera
  let out = '';
  for (let i = 0; i < patron.length; i++) {
    let c = s[i] || '';
    const p = patron[i];
    if (p === 'N') c = /\d/.test(c) ? c : (A_NUM[c] || c);
    else if (p === 'L') c = /[A-Z]/.test(c) ? c : (A_LET[c] || c);
    else if (p === 'S') c = c === 'N' || c === 'W' ? 'M' : (c === '4' ? 'H' : c);
    out += c;
  }
  return out;
}
const PAT_CLAVE = 'LLLLLLNNNNNNNNSNNN';
const PAT_CURP = 'LLLLNNNNNNSLLLLLXN';

// Letras que el OCR confunde entre sí
const CONF = { I: 'J1L', J: 'I', L: 'I1', '1': 'IL', O: '0QD', '0': 'OQD', Q: 'O0', D: '0O', S: '58', '5': 'S8', B: '8', '8': 'BS5', Z: '2', '2': 'Z', G: '6', '6': 'G', U: 'V', V: 'U', N: 'M', M: 'N' };
function variantes(code, max = 2) {
  const out = [code];
  let capa = [code];
  for (let k = 0; k < max; k++) {
    const sig = [];
    for (const c of capa) for (let i = 0; i < c.length; i++) for (const alt of CONF[c[i]] || '') sig.push(c.slice(0, i) + alt + c.slice(i + 1));
    out.push(...sig); capa = sig;
  }
  return out;
}

// Reglas de formación: la clave y la CURP salen del nombre
const PARTICULAS = /^(DE|DEL|LA|LAS|LOS|Y|MC|MAC|VAN|VON|DA|DI|DAS|DOS)$/;
const palabra = (s) => (sinAcentos(s || '').toUpperCase().replace(/Ñ/g, 'X').split(/\s+/).filter((w) => w && !PARTICULAS.test(w))[0] || '');
const consInterna = (w) => (w.slice(1).match(/[B-DF-HJ-NP-TV-Z]/) || ['X'])[0];
const vocalInterna = (w) => (w.slice(1).match(/[AEIOU]/) || ['X'])[0];
function nombrePila(n) {
  const ws = sinAcentos(n || '').toUpperCase().split(/\s+/).filter(Boolean);
  return ws.length > 1 && /^(JOSE|J|MARIA|MA|MA\.)$/.test(ws[0]) ? ws[1] : ws[0] || '';
}
export function letrasClave(paterno, materno, nombre) {
  const p = palabra(paterno), m = palabra(materno), n = palabra(nombre);
  if (!p || !n) return '';
  return p[0] + consInterna(p) + (m ? m[0] + consInterna(m) : 'XX') + n[0] + consInterna(n);
}
export function letrasCurp(paterno, materno, nombre) {
  const p = palabra(paterno), m = palabra(materno), n = palabra(nombrePila(nombre));
  if (!p || !n) return null;
  return { ini: p[0] + vocalInterna(p) + (m ? m[0] : 'X') + n[0], cons: consInterna(p) + (m ? consInterna(m) : 'X') + consInterna(n) };
}
const coincide = (a, b) => [...a].reduce((s, c, i) => s + (c === b[i] ? 1 : 0), 0);

// Busca el código de 18 caracteres más probable. puntuar(c) da puntos extra por coherencia con el nombre/fecha.
function buscarCodigo(texto, etiquetaRe, patron, validar, puntuar = () => 0) {
  const t = texto.replace(/[^A-Z0-9\n| ]/g, '');
  const crudos = [];
  const reG = new RegExp(etiquetaRe.source, 'g');
  for (const m of t.matchAll(reG)) {
    const resto = t.slice(m.index + m[0].length).replace(/\s+/g, '');
    for (let i = 0; i < 3; i++) crudos.push([resto.slice(i, i + 18), 10 - i * 3]);
    // El OCR a veces mete un carácter de más: probar quitando uno
    const r19 = resto.slice(0, 19);
    if (r19.length === 19) for (let i = 0; i < 19; i++) crudos.push([r19.slice(0, i) + r19.slice(i + 1), 7]);
  }
  const compacto = t.replace(/[ |]/g, '');
  for (const linea of compacto.split('\n')) for (let i = 0; i + 18 <= linea.length; i++) crudos.push([linea.slice(i, i + 18), 0]);
  let mejor = null;
  const vistos = new Set();
  for (const [c, base] of crudos) {
    let a = ajustar(c, patron);
    if (patron === PAT_CURP && /^\d\d$/.test(a.slice(4, 6))) { // posición 17 según siglo de nacimiento
      const yy = +a.slice(4, 6);
      if (yy >= 30) a = a.slice(0, 16) + (A_NUM[a[16]] || a[16]) + a[17];
      else if (yy <= 10) a = a.slice(0, 16) + (A_LET[a[16]] || a[16]) + a[17];
    }
    for (const [j, v] of variantes(a).entries()) {
      if (vistos.has(v) || !validar(v)) continue;
      vistos.add(v);
      const subs = j === 0 ? 0 : [...v].reduce((s, ch, i) => s + (ch !== a[i] ? 1 : 0), 0);
      const pts = base + puntuar(v) - subs * 2;
      if (!mejor || pts > mejor.pts) mejor = { v, pts };
    }
  }
  return mejor ? mejor.v : '';
}

// MRZ del reverso (modelos E, F, G, H):
// IDMEX<CIC 9><dígito><<<SECCIÓN 4><ID 9>   /   AAMMDD...   /   PATERNO<MATERNO<<NOMBRE<NOMBRE
function leerMRZ(lineas) {
  const r = {};
  const l = lineas.map((x) => x.replace(/\s+/g, '').replace(/[«‹]/g, '<').replace(/[^A-Z0-9<]/g, ''));
  const i1 = l.findIndex((x) => /^[I1][DO0]MEX/.test(x));
  if (i1 >= 0) {
    const m = l[i1].replace(/^[I1][DO0]MEX/, '').match(/^[0-9OIL]{9,10}<+([0-9OISBZ]{13})/);
    if (m) {
      const num = ajustar(m[1], 'NNNNNNNNNNNNN');
      if (/^\d{13}$/.test(num)) r.seccion = num.slice(0, 4);
    }
  }
  // Línea del nombre: PATERNO<MATERNO<<NOMBRE<NOMBRE. El OCR a veces mete espacios o la junta con la línea anterior.
  for (const crudo of lineas) {
    const x = crudo.replace(/[«‹]/g, '<').replace(/[^A-Z<\s]/g, ' ');
    const m = x.match(/([A-Z][A-Z]+(?:[\s<]+[A-Z]+)*)\s*<<+\s*([A-Z]+(?:[\s<]+[A-Z]+)*)[\s<]*$/);
    if (!m || /^\s*[I1][DO0]MEX/.test(crudo)) continue;
    const ap = m[1].split(/[\s<]+/).filter((w) => w && !/^(MEX|INE)$/.test(w));
    const nm = m[2].split(/[\s<]+/).filter(Boolean);
    if (ap.length && ap.length <= 4 && nm.length) {
      r.paterno = ap[0]; r.materno = ap.slice(1).join(' '); r.nombre = nm.join(' ');
      break;
    }
  }
  return r;
}

const ETIQUETAS = /^(NOMBRE|DOMICILIO|CLAVE|CURP|ANO|AÑO|SECCION|VIGENCIA|FECHA|SEXO|EDAD|REGISTRO|ESTADO|MUNICIPIO|LOCALIDAD|EMISION|INSTITUTO|MEXICO|CREDENCIAL|PARA VOTAR)\b/;

function bloqueTras(lineas, etiquetaRe, max, saltar) {
  const i = lineas.findIndex((x) => etiquetaRe.test(x));
  if (i < 0) return [];
  const out = [];
  const enMisma = lineas[i].replace(etiquetaRe, '').replace(/^[^A-Z0-9]+/, '').trim();
  if (enMisma.length > 2 && !ETIQUETAS.test(enMisma)) out.push(enMisma);
  for (let j = i + 1; j < lineas.length && out.length < max; j++) {
    const x = lineas[j].trim();
    if (!x || (saltar && saltar.test(x))) continue;
    if (ETIQUETAS.test(x) || /CLAVE DE ELECTOR|CURP|SECCI/.test(x)) break;
    out.push(x);
  }
  return out;
}

const limpiaNombre = (s) => (s || '').replace(/[^A-ZÑ ]/g, ' ').replace(/\b(SEXO|EDAD|FECHA|NACIMIENTO)\b.*$/, '').replace(/\s+/g, ' ').trim();

export function parseINE(textoFrente = '', textoReverso = '') {
  const prep = (s) => sinAcentos(String(s).toUpperCase()).replace(/[ \t]+/g, ' ');
  const F = prep(textoFrente);
  const R = prep(textoReverso);
  const lineasF = F.split('\n').map((x) => x.trim()).filter(Boolean);
  const lineasR = R.split('\n').map((x) => x.trim()).filter(Boolean);
  const todo = F + '\n' + R;

  const out = { nombre: '', paterno: '', materno: '', clave: '', curp: '', seccion: '', domicilio: '', avisos: [] };

  // Sección: junto a la palabra SECCIÓN, o en la MRZ
  const mrz = leerMRZ(lineasR.length ? lineasR : lineasF);
  const ms = F.match(/SECCI[O0]N\s*[:.]?\s*([0-9OISBZ]{3,4})\b/) || F.match(/SECCI[O0]N[^\n]*\n\s*([0-9OISBZ]{4})\b/);
  if (ms) {
    const s = ajustar(ms[1].padStart(4, '0'), 'NNNN');
    if (/^\d{4}$/.test(s)) out.seccion = s;
  }
  if (!out.seccion && mrz.seccion) out.seccion = mrz.seccion;
  if (out.seccion && mrz.seccion && out.seccion !== mrz.seccion) out.avisos.push(`Sección: el frente dice ${out.seccion} y el reverso ${mrz.seccion}. Revise.`);

  // Nombre: del frente (3 líneas tras NOMBRE) o de la MRZ del reverso
  const bn = bloqueTras(lineasF, /^NOMBRE\b/, 4, /^(SEXO|EDAD)\b\s*\S{0,2}$/).map(limpiaNombre).filter((x) => x.length > 1);
  if (bn.length >= 3) { out.paterno = bn[0]; out.materno = bn[1]; out.nombre = bn.slice(2).join(' '); }
  else if (bn.length === 2) { out.paterno = bn[0]; out.nombre = bn[1]; }
  // Si el frente no trae las 3 líneas (o vienen juntas), el reverso dice exactamente cuáles son apellidos y cuál el nombre
  if (mrz.paterno && (bn.length < 3 || !out.nombre)) { out.paterno = mrz.paterno; out.materno = mrz.materno; out.nombre = mrz.nombre; }

  // CURP (tiene dígito verificador) y clave de elector, comparando con las letras del nombre
  const lc = letrasCurp(out.paterno, out.materno, out.nombre);
  const lk = letrasClave(out.paterno, out.materno, out.nombre);
  const RE_ET_CURP = /C\s*U\s*R+\s*P/;
  const RE_ET_CLAVE = /CLAVE\s*DE\s*ELEC\w*/;
  // Posición 17: dígito = nacido en 1900s, letra = 2000s
  const siglo = (c) => { const yy = +c.slice(4, 6); const dig = /\d/.test(c[16]); return (yy >= 30 && dig) || (yy <= 10 && !dig) ? 1 : 0; };
  const ptsCurp = (c) => siglo(c) * 3 + (lc ? coincide(c.slice(0, 4), lc.ini) * 3 + coincide(c.slice(13, 16), lc.cons) * 3 : 0);
  out.curp = buscarCodigo(F, RE_ET_CURP, PAT_CURP, curpValida, ptsCurp) || buscarCodigo(todo, RE_ET_CURP, PAT_CURP, curpValida, ptsCurp);
  if (!out.curp) {
    out.curp = buscarCodigo(F, RE_ET_CURP, PAT_CURP, (c) => RE_CURP.test(c), ptsCurp);
    if (out.curp) out.avisos.push('Revise la CURP: un carácter parece mal leído.');
  }
  const ptsClave = (c) => (lk ? coincide(c.slice(0, 6), lk) * 3 : 0) + (out.curp && c.slice(6, 12) === out.curp.slice(4, 10) ? 6 : 0) + (c.slice(12, 14) === '16' ? 2 : 0);
  out.clave = buscarCodigo(F, RE_ET_CLAVE, PAT_CLAVE, claveValida, ptsClave) || buscarCodigo(todo, RE_ET_CLAVE, PAT_CLAVE, claveValida, ptsClave);

  const bd = bloqueTras(lineasF, /^DOMICILIO\b/, 4);
  out.domicilio = bd.join(' ').replace(/\s+/g, ' ').trim();

  // Revisiones cruzadas
  if (out.clave && out.curp && out.clave.slice(6, 12) !== out.curp.slice(4, 10)) out.avisos.push('La fecha de nacimiento de la clave y la CURP no coinciden. Revise ambas.');
  if (out.clave && lk && out.clave.slice(0, 6) !== lk) out.avisos.push(`Revise la clave: sus primeras letras (${out.clave.slice(0, 6)}) no corresponden al nombre (${lk}).`);
  return out;
}

export const nombreCompleto = (d) => [d.nombre, d.paterno, d.materno].filter(Boolean).join(' ');
