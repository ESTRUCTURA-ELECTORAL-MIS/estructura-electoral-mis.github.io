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

export async function leerCatalogoExcel(ExcelJS, archivo) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await archivo.arrayBuffer());
  let mejor = null;
  wb.eachSheet((ws) => {
    const rows = [];
    ws.eachRow({ includeEmpty: true }, (r) => {
      const vals = [];
      for (let c = 1; c <= ws.columnCount; c++) vals.push(cellText(r.getCell(c).value));
      rows.push(vals);
    });
    for (let i = 0; i < Math.min(rows.length, 30); i++) {
      const map = detectarColumnas(rows[i]);
      const ok = ['distrito', 'municipio', 'seccion', 'tipo'].filter((k) => map[k] != null).length;
      if (ok >= 4 && !mejor) mejor = { rows, headerRow: i, map };
    }
  });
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
