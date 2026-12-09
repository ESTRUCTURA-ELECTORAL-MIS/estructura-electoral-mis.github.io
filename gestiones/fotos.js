// Prepara fotos y documentos en el celular: las fotos se reducen (se ven bien y pesan poco) y se hace una miniatura.
const MAX_LADO = 1600;
const MAX_PDF = 12 * 1024 * 1024;

async function cargarImagen(file) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* se intenta con <img> */ }
  }
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('No se pudo abrir la imagen')); };
    img.src = url;
  });
}
function dibujar(img, max, calidad) {
  const w0 = img.width || img.naturalWidth, h0 = img.height || img.naturalHeight;
  const k = Math.min(1, max / Math.max(w0, h0));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('No se pudo preparar la foto'))), 'image/jpeg', calidad));
}

// Regresa { blob, mini, nombre, tipo } listo para guardar y enviar
export async function prepararArchivo(file) {
  const tipo = String(file.type || '').toLowerCase();
  const nombre = String(file.name || '').slice(0, 120);
  if (tipo === 'application/pdf' || /\.pdf$/i.test(nombre)) {
    if (file.size > MAX_PDF) throw new Error(`"${nombre}" pesa más de 12 MB`);
    return { blob: file, mini: null, nombre: nombre || 'documento.pdf', tipo: 'application/pdf' };
  }
  if (!tipo.startsWith('image/') && !/\.(jpe?g|png|webp|heic|heif|gif)$/i.test(nombre)) throw new Error(`"${nombre || 'archivo'}" no es foto ni PDF`);
  const img = await cargarImagen(file);
  const blob = await dibujar(img, MAX_LADO, 0.82);
  const mini = await dibujar(img, 260, 0.6);
  if (img.close) img.close();
  const base = nombre.replace(/\.[^.]+$/, '') || 'foto';
  return { blob, mini, nombre: base + '.jpg', tipo: 'image/jpeg' };
}

export const tamTxt = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
