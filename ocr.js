// Lectura de la INE dentro del celular (funciona sin internet una vez descargado).
let workerP = null;
const V = new URL('./', document.baseURI).href;

function cargarScript(src) {
  return new Promise((res, rej) => {
    if (window.Tesseract) return res();
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('No se pudo cargar el lector'));
    document.head.appendChild(s);
  });
}

let progresoCb = null;
async function worker() {
  if (!workerP) {
    workerP = (async () => {
      await cargarScript(V + 'tesseract.min.js');
      const w = await window.Tesseract.createWorker('spa', 1, {
        workerPath: V + 'worker.min.js',
        corePath: V,
        langPath: V.replace(/\/$/, ''),
        gzip: true,
        workerBlobURL: false,
        cacheMethod: 'none',
        logger: (m) => { if (progresoCb && m.status === 'recognizing text') progresoCb(m.progress); },
      });
      await w.setParameters({ preserve_interword_spaces: '1' });
      return w;
    })().catch((e) => { workerP = null; throw e; });
  }
  return workerP;
}

export function precargarLector() { worker().catch(() => {}); }

async function cargarImagen(blob) {
  if ('createImageBitmap' in window) {
    try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch { /* respaldo */ }
  }
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = URL.createObjectURL(blob);
  });
}

// Reduce la foto para guardarla/enviarla (ahorra datos y espacio)
export async function comprimir(blob, max = 1400, calidad = 0.78) {
  const img = await cargarImagen(blob);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', calidad));
}

// Escala de grises + contraste para que el OCR lea mejor
async function preparar(blob) {
  const img = await cargarImagen(blob);
  const k = Math.min(2, 2400 / Math.max(img.width, img.height)); // resolución alta: letras más legibles
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const d = ctx.getImageData(0, 0, c.width, c.height);
  const p = d.data;
  let min = 255, max = 0;
  for (let i = 0; i < p.length; i += 4) {
    const g = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
    p[i] = g; if (g < min) min = g; if (g > max) max = g;
  }
  const rango = Math.max(1, max - min);
  for (let i = 0; i < p.length; i += 4) {
    const v = Math.max(0, Math.min(255, ((p[i] - min) / rango) * 255 * 1.15 - 10));
    p[i] = p[i + 1] = p[i + 2] = v;
  }
  ctx.putImageData(d, 0, 0);
  return c;
}

export async function leerImagen(blob, onProgreso, mejorar = true) {
  const w = await worker();
  progresoCb = onProgreso;
  try {
    const canvas = mejorar ? await preparar(blob) : await cargarImagen(blob);
    const { data } = await w.recognize(canvas);
    return data.text || '';
  } finally { progresoCb = null; }
}
