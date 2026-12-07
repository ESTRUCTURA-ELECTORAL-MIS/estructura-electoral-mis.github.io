// Traduce las rutas de la app a acciones de Google Apps Script
import { leerCatalogoExcel } from './catalogo.js';
import { llamar } from './api.js';

const blobBase64 = (blob) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(',')[1] || '');
  r.onerror = () => rej(r.error);
  r.readAsDataURL(blob);
});

export async function traducir(method, path, body, form) {
  const [p, qs] = path.split('?');
  const q = Object.fromEntries(new URLSearchParams(qs || ''));
  const seg = p.split('/').filter(Boolean);
  const M = method.toUpperCase();
  const lista = (r) => r.lista;

  if (p === '/login') return { accion: 'login', datos: body };
  if (p === '/me') return { accion: 'me' };
  if (p === '/compromiso') return { accion: 'compromiso', datos: body };
  if (p === '/password') return { accion: 'password', datos: body };
  if (p === '/bootstrap') return { accion: 'bootstrap', datos: q };
  if (p === '/mis-numeros') return { accion: 'misNumeros' };
  if (p === '/registros/existe') return { accion: 'existe', datos: q };
  if (p === '/registros' && M === 'POST') {
    const datos = JSON.parse(form.get('datos'));
    const f = form.get('frente'), r = form.get('reverso');
    if (f) datos.frente = await blobBase64(f);
    if (r) datos.reverso = await blobBase64(r);
    return { accion: 'guardar', datos };
  }
  if (p === '/registros') return { accion: 'registros', datos: q };
  if (seg[0] === 'registros' && seg.length === 2 && M === 'PATCH') return { accion: 'editarRegistro', datos: { ...body, id: decodeURIComponent(seg[1]) } };
  if (seg[0] === 'registros' && seg.length === 2 && M === 'DELETE') return { accion: 'borrarRegistro', datos: { id: decodeURIComponent(seg[1]) } };
  if (seg[0] === 'panel') return { accion: 'panel', datos: { ...q, nivel: seg[1] }, respuesta: lista };
  if (p === '/catalogo/opciones') return { accion: 'opciones' };
  if (p === '/catalogo' && M === 'POST') return { local: () => importarCatalogoExcel(form.get('archivo'), form.get('proceso'), form.get('revisar') === '1') };
  if (p === '/catalogo/aplicar' && M === 'POST') return { accion: 'catalogoAplicar', datos: body };
  if (p === '/usuarios' && M === 'GET') return { accion: 'usuarios', respuesta: (r) => r.lista || r };
  if (p === '/usuarios' && M === 'POST') return { accion: 'crearUsuario', datos: body };
  if (p === '/usuarios/importar') return { accion: 'importarUsuarios', datos: { csv: await form.get('archivo').text() } };
  if (seg[0] === 'usuarios' && seg[2] === 'reset') return { accion: 'resetUsuario', datos: { id: Number(seg[1]) } };
  if (seg[0] === 'usuarios' && M === 'PATCH') return { accion: 'editarUsuario', datos: { ...body, id: Number(seg[1]) } };
  if (seg[0] === 'usuarios' && M === 'DELETE') return { accion: 'borrarUsuario', datos: { id: Number(seg[1]) } };
  if (p === '/bitacora') return { accion: 'bitacora', respuesta: lista };
  throw new Error('Ruta no reconocida: ' + path);
}

let excelP = null;
function cargarExcelJS() {
  if (!excelP) excelP = new Promise((res, rej) => {
    if (window.ExcelJS) return res(window.ExcelJS);
    const s = document.createElement('script');
    s.src = new URL('exceljs.min.js', document.baseURI).href;
    s.onload = () => res(window.ExcelJS); s.onerror = () => { excelP = null; rej(new Error('No se pudo cargar el lector de Excel')); };
    document.head.appendChild(s);
  });
  return excelP;
}

// Lee el Excel oficial en el navegador y lo manda a Google por partes
// revisar: se sube aparte y regresa la revisión (no cambia nada hasta confirmar con /catalogo/aplicar)
export async function importarCatalogoExcel(archivo, proceso = '2024', revisar = false) {
  const ExcelJS = await cargarExcelJS();
  const filas = await leerCatalogoExcel(ExcelJS, archivo);
  if (!filas.length) throw new Error('El archivo no trae casillas reconocibles.');
  const PARTE = 1500;
  let r = null;
  for (let i = 0; i < filas.length; i += PARTE) {
    r = await llamar('catalogoImportar', { filas: filas.slice(i, i + PARTE), primero: i === 0, ultimo: i + PARTE >= filas.length, proceso, revisar });
  }
  return { ...r, insertadas: filas.length, errores: [] };
}

const COLUMNAS = ['Folio', 'Clave de elector', 'Apellido paterno', 'Apellido materno', 'Nombre(s)', 'CURP', 'Teléfono', 'Rol', 'Propietario/Suplente',
  'Distrito local', 'Distrito federal', 'Municipio', 'Sección', 'Casilla', 'Casilla (sección-tipo)', 'Proceso de la casilla', 'Ubicación casilla', 'Domicilio casilla', 'Domicilio de la persona',
  'Capturador', 'Fecha de captura', 'Permiso'];
const ANCHOS = [8, 22, 18, 18, 22, 22, 13, 8, 14, 8, 22, 20, 8, 8, 14, 22, 30, 40, 45, 18, 18, 8];

function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export async function armarExportacion(formato, filas) {
  const fecha = new Date().toISOString().slice(0, 10);
  if (formato === 'csv') {
    const txt = '﻿' + [COLUMNAS, ...filas].map((r) => r.map(csvCell).join(',')).join('\r\n');
    return { blob: new Blob([txt], { type: 'text/csv;charset=utf-8' }), archivo: `registros-${fecha}.csv` };
  }
  const ExcelJS = await cargarExcelJS();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Registros', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = COLUMNAS.map((h, i) => ({ header: h, width: ANCHOS[i] }));
  ws.getRow(1).font = { bold: true };
  filas.forEach((f) => ws.addRow(f));
  const buf = await wb.xlsx.writeBuffer();
  return { blob: new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), archivo: `registros-${fecha}.xlsx` };
}
