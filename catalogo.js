// Lee el Excel oficial "Listado de ubicación de casillas" y detecta sus columnas
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

function cellText(v) {
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((t) => t.text).join('');
    if (v.text != null) return String(v.text);
    if (v.result != null) return String(v.result);
    return '';
  }
  return String(v);
}

export function detectarColumnas(headers) {
  const reglas = {
    distrito_federal: [/^DISTRITO FEDERAL$/, /^DTTO\.? FEDERAL$/],
    distrito: [/^DISTRITO( LOCAL)?$/, /DISTRITO/],
    distrito_nombre: [/CABECERA/],
    municipio_num: [/^(ID|NUM|NO|CLAVE|CVE)[\s_.]*MUNICIPIO|MUNICIPIO[\s_.]*(ID|NUM)/],
    municipio: [/^MUNICIPIO$/, /^NOMBRE.*MUNICIPIO/],
    seccion: [/^SECCION$/, /^SECCION ELECTORAL$/],
    tipo: [/^TIPO( DE)? CASILLA$/, /^CASILLA$/],
    domicilio: [/^DOMICILIO$/, /^DIRECCION$/, /^DOMICILIO( DE LA)? CASILLA/],
    ubicacion: [/^UBICACION$/, /^LUGAR$/, /INMUEBLE|INSTITUCION/],
    referencia: [/^REFERENCIA/, /LOCALIDAD/],
  };
  const hs = headers.map(norm);
  const map = {};
  for (const [campo, pats] of Object.entries(reglas)) {
    for (const re of pats) {
      const i = hs.findIndex((h, j) => h && re.test(h) && !Object.values(map).includes(j));
      if (i >= 0) { map[campo] = i; break; }
    }
  }
  return map;
}

function normTipo(t) {
  return norm(t).replace(/\s+/g, '').replace(/^BASICA$/, 'B1').replace(/^B$/, 'B1').replace(/^C$/, 'C1')
    .replace(/^EXTRAORDINARIA(\d+)CONTIGUA(\d+)$/, 'E$1C$2').replace(/^CONTIGUA(\d+)$/, 'C$1')
    .replace(/^EXTRAORDINARIA(\d+)$/, 'E$1').replace(/^ESPECIAL(\d+)$/, 'S$1');
}

// ---- Lector de respaldo: saca solo el texto de las celdas de un .xlsx (ignora logos, imágenes y formatos)
async function descomprimir(datos, metodo) {
  if (metodo === 0) return datos;
  const s = new Blob([datos]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function abrirZip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(buf);
  let fin = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 70000); i--) if (dv.getUint32(i, true) === 0x06054b50) { fin = i; break; }
  if (fin < 0) throw new Error('El archivo no es un Excel .xlsx válido.');
  const total = dv.getUint16(fin + 10, true);
  let p = dv.getUint32(fin + 16, true);
  const archivos = {};
  const td = new TextDecoder();
  for (let k = 0; k < total; k++) {
    const metodo = dv.getUint16(p + 10, true), comp = dv.getUint32(p + 20, true);
    const ln = dv.getUint16(p + 28, true), le = dv.getUint16(p + 30, true), lc = dv.getUint16(p + 32, true), local = dv.getUint32(p + 42, true);
    const nombre = td.decode(u8.subarray(p + 46, p + 46 + ln));
    archivos[nombre] = { metodo, comp, local };
    p += 46 + ln + le + lc;
  }
  return async (nombre) => {
    const a = archivos[nombre]; if (!a) return null;
    const ini = a.local + 30 + dv.getUint16(a.local + 26, true) + dv.getUint16(a.local + 28, true);
    return td.decode(await descomprimir(u8.slice(ini, ini + a.comp), a.metodo));
  };
}
async function hojasXlsxSimple(buf) {
  const leer = await abrirZip(buf);
  const xml = (t) => new DOMParser().parseFromString(t, 'application/xml');
  const ss = await leer('xl/sharedStrings.xml');
  const compartidos = ss ? [...xml(ss).getElementsByTagName('si')].map((si) => [...si.getElementsByTagName('t')].map((t) => t.textContent).join('')) : [];
  const rels = xml(await leer('xl/_rels/workbook.xml.rels') || '<r/>');
  const destino = {}; for (const r of rels.getElementsByTagName('Relationship')) destino[r.getAttribute('Id')] = r.getAttribute('Target').replace(/^\/?(xl\/)?/, 'xl/');
  const libro = xml(await leer('xl/workbook.xml'));
  const hojas = [];
  for (const h of libro.getElementsByTagName('sheet')) {
    const id = h.getAttribute('r:id') || h.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    const txt = await leer(destino[id] || ''); if (!txt) continue;
    const rows = [];
    for (const row of xml(txt).getElementsByTagName('row')) {
      const vals = [];
      for (const c of row.getElementsByTagName('c')) {
        const col = (c.getAttribute('r') || '').replace(/\d+/g, '').split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        const tipo = c.getAttribute('t'), v = c.getElementsByTagName('v')[0];
        let val = tipo === 's' ? compartidos[Number(v && v.textContent)] : tipo === 'inlineStr' ? [...c.getElementsByTagName('t')].map((t) => t.textContent).join('') : (v ? v.textContent : '');
        vals[col >= 0 ? col : vals.length] = val ?? '';
      }
      rows[Number(row.getAttribute('r') || rows.length + 1) - 1] = Array.from(vals, (x) => x ?? '');
    }
    hojas.push(Array.from(rows, (x) => x || []));
  }
  return hojas;
}
// CSV (por si el listado llega así): separador , o ; y acentos en UTF-8 o Windows
function hojaCsv(buf) {
  let t = new TextDecoder('utf-8').decode(buf);
  if (t.includes('�')) t = new TextDecoder('windows-1252').decode(buf);
  t = t.replace(/^﻿/, '');
  const sep = (t.split('\n')[0].match(/;/g) || []).length > (t.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cel = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { cel += '"'; i++; } else q = false; } else cel += ch; continue; }
    if (ch === '"') q = true; else if (ch === sep) { row.push(cel); cel = ''; } else if (ch === '\n') { row.push(cel.replace(/\r$/, '')); rows.push(row); row = []; cel = ''; } else cel += ch;
  }
  if (cel || row.length) { row.push(cel); rows.push(row); }
  return [rows];
}
async function hojasDe(ExcelJS, archivo) {
  const buf = await archivo.arrayBuffer();
  if (/\.csv$/i.test(archivo.name || '')) return hojaCsv(buf);
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const hojas = [];
    wb.eachSheet((ws) => {
      const rows = [];
      ws.eachRow({ includeEmpty: true }, (r) => {
        const vals = [];
        for (let c = 1; c <= ws.columnCount; c++) vals.push(cellText(r.getCell(c).value));
        rows.push(vals);
      });
      hojas.push(rows);
    });
    return hojas;
  } catch (e) {
    // Algunos Excel (con logos o hechos por otros programas) no abren con el lector normal: se leen solo las celdas
    try { return await hojasXlsxSimple(buf); } catch (e2) { throw new Error('No se pudo leer el archivo (' + e.message + '). Ábralo en Excel y guárdelo otra vez como .xlsx.'); }
  }
}

export async function leerCatalogoExcel(ExcelJS, archivo) {
  let mejor = null;
  for (const rows of await hojasDe(ExcelJS, archivo)) {
    for (let i = 0; i < Math.min(rows.length, 30); i++) {
      const map = detectarColumnas(rows[i] || []);
      const ok = ['distrito', 'municipio', 'seccion', 'tipo'].filter((k) => map[k] != null).length;
      if (ok >= 4 && !mejor) mejor = { rows, headerRow: i, map };
    }
  }
  if (!mejor) throw new Error('No encontré las columnas DISTRITO, MUNICIPIO, SECCIÓN y TIPO DE CASILLA en el archivo.');
  const { rows, headerRow, map } = mejor;
  const get = (r, k) => (map[k] != null ? String(r[map[k]] ?? '').trim() : '');
  const out = [];
  let prev = { distrito: null, distrito_nombre: '', municipio: '' };
  for (let i = headerRow + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.every((v) => !String(v ?? '').trim())) continue;
    const dRaw = get(r, 'distrito');
    const dm = dRaw.match(/(\d+)/);
    const distrito = dm ? parseInt(dm[1], 10) : prev.distrito;
    const distrito_nombre = get(r, 'distrito_nombre') || dRaw.replace(/^[^A-Za-zÁÉÍÓÚÑáéíóúñ]*/, '').trim() || prev.distrito_nombre;
    const municipio = norm(get(r, 'municipio')).replace(/^\d+\s*[-.]?\s*/, '') || prev.municipio;
    const seccion = parseInt(get(r, 'seccion').replace(/\D/g, ''), 10);
    const tipo = normTipo(get(r, 'tipo'));
    if (!distrito || !municipio || !seccion || !tipo) continue;
    const dfm = get(r, 'distrito_federal').match(/^(\d+)\)?\s*(.*)$/);
    out.push({ distrito, distrito_nombre: norm(distrito_nombre), municipio, seccion, tipo,
      distrito_federal: dfm ? parseInt(dfm[1], 10) : null, distrito_federal_nombre: dfm ? norm(dfm[2]) : '',
      domicilio: get(r, 'domicilio'), ubicacion: get(r, 'ubicacion'), referencia: get(r, 'referencia') });
    prev = { distrito, distrito_nombre, municipio };
  }
  return out;
}
