// Cámara dentro de la app con un recuadro verde del tamaño de la INE, para acomodar bien la credencial.
// La foto que sale es la de la cámara a su mayor resolución; después pasa por el mismo proceso de siempre
// (mismo tamaño y calidad de envío). Si el celular no deja usarla, se ofrece la cámara normal.

export const camaraDisponible = () => !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

const conLimite = (promesa, ms) => Promise.race([promesa, new Promise((r) => setTimeout(() => r(null), ms))]);
const ladoMayor = async (blob) => {
  try { const b = await createImageBitmap(blob); const m = Math.max(b.width, b.height); b.close && b.close(); return m; } catch { return 0; }
};

// ---------------------------------------------------------------------------------------------
// Revisión en vivo: ¿la credencial está bien acomodada, enfocada, con luz y sin reflejo?
// No lee los datos (eso lo hace Google después); revisa que la foto vaya a salir como para leerse bien.
const LADO_ENVIO = 2000; // la foto se manda con su lado mayor a 2000 px: la nitidez se mide a ese tamaño
const UMBRAL_NITIDEZ = 10; // calibrado con fotos de prueba (la menor de las dos direcciones): nítida ≈ 40–75, poco borrosa o con poca luz ≈ 13–35 (se lee), borrosa o movida ≈ 0–6 (no)

const gris = (d, n) => { const g = new Float32Array(n); for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = d[j] * 0.299 + d[j + 1] * 0.587 + d[j + 2] * 0.114; return g; };

// Bordes de la credencial cerca de cada lado del recuadro. m = recuadro dentro de la imagen (x, y, w, h)
function ladosEncontrados(g, w, h, m) {
  const banda = (lado) => {
    const vertical = lado === 'arriba' || lado === 'abajo';
    const largo = vertical ? m.w : m.h, ancho = Math.max(4, Math.round((vertical ? m.h : m.w) * 0.13));
    const linea = lado === 'arriba' ? m.y : lado === 'abajo' ? m.y + m.h : lado === 'izq' ? m.x : m.x + m.w;
    // Mapa de "orilla" (cambio de claro a oscuro) en la franja alrededor del lado del recuadro
    const ts = [];
    for (let t = Math.round(largo * 0.12); t < largo * 0.88; t += 3) ts.push(t);
    const N = 2 * ancho + 1, G = new Uint8Array(ts.length * N);
    ts.forEach((t, i) => {
      for (let k = -ancho; k <= ancho; k++) {
        const p = Math.round(linea + k);
        const x = vertical ? Math.round(m.x + t) : p, y = vertical ? p : Math.round(m.y + t);
        if (x < 2 || y < 2 || x >= w - 2 || y >= h - 2) continue;
        const gr = vertical ? Math.abs(g[(y + 2) * w + x] - g[(y - 2) * w + x]) : Math.abs(g[y * w + x + 2] - g[y * w + x - 2]);
        if (gr > 8) G[i * N + k + ancho] = 1;
      }
    });
    if (!ts.length) return 0;
    // La orilla de la credencial es una línea recta y continua (se permite poco giro, hasta ~7°).
    // Las letras cerca de la orilla tienen huecos, por eso ganan las líneas continuas.
    const medio = (ts[0] + ts[ts.length - 1]) / 2;
    let mejor = 0;
    for (let pend = -0.12; pend <= 0.1201; pend += 0.03) {
      for (let k0 = -ancho; k0 <= ancho; k0++) {
        let n = 0;
        for (let i = 0; i < ts.length; i++) {
          const k = Math.round(k0 + pend * (ts[i] - medio)) + ancho;
          if ((k >= 0 && k < N && G[i * N + k]) || (k > 0 && k - 1 < N && G[i * N + k - 1]) || (k + 1 >= 0 && k + 1 < N && G[i * N + k + 1])) n++;
        }
        if (n > mejor) mejor = n;
      }
    }
    return mejor / ts.length;
  };
  return ['arriba', 'abajo', 'izq', 'der'].map(banda);
}

// Luz, contraste y reflejo dentro del recuadro (en la imagen chica). m = recuadro dentro de la imagen
function luzYReflejo(g, w, m) {
  const x0 = Math.round(m.x + m.w * 0.06), x1 = Math.round(m.x + m.w * 0.94), y0 = Math.round(m.y + m.h * 0.08), y1 = Math.round(m.y + m.h * 0.92);
  let suma = 0, suma2 = 0, n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const v = g[y * w + x]; suma += v; suma2 += v * v; n++; }
  // Reflejo = manchas blancas grandes (bloques casi todos "quemados"); las letras o partes claras de la credencial no cuentan
  const B = 6; let bloques = 0, quemados = 0;
  for (let by = y0; by + B <= y1; by += B) for (let bx = x0; bx + B <= x1; bx += B) {
    let q = 0;
    for (let y = by; y < by + B; y++) for (let x = bx; x < bx + B; x++) if (g[y * w + x] >= 248) q++;
    bloques++; if (q >= B * B * 0.85) quemados++;
  }
  const media = n ? suma / n : 0;
  return { media, desv: n ? Math.sqrt(Math.max(0, suma2 / n - media * media)) : 0, reflejo: bloques ? quemados / bloques : 0 };
}
// Nitidez: qué tan marcadas están las orillas de letras y figuras (solo donde hay orillas; no depende de cuánto texto haya).
// Se mide a lo ancho y a lo alto por separado: si la mano tembló, las orillas se borran en una dirección aunque en la otra se vean bien.
function nitidezDe(g, w, h, acum) {
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, v2 = 2 * g[i];
    const gx = Math.abs(g[i + 1] - g[i - 1]), gy = Math.abs(g[i + w] - g[i - w]);
    if (gx > 24) { acum.lx += Math.abs(v2 - g[i - 1] - g[i + 1]); acum.nx++; }
    if (gy > 24) { acum.ly += Math.abs(v2 - g[i - w] - g[i + w]); acum.ny++; }
  }
}

// Decide el estado: { ok, motivo }
export function evaluarCuadro(lados, centro, movimiento) {
  if (centro.media < 45) return { ok: false, motivo: 'Falta luz: busque un lugar más iluminado' };
  if (centro.desv < 12) return { ok: false, motivo: 'Ponga la credencial dentro del recuadro' };
  // Al menos 3 orillas rectas y claras y la cuarta algo visible (un dedo o el fondo pueden tapar una).
  // Si la credencial está chueca o inclinada, sus orillas no siguen al recuadro y no cuentan.
  const bien = lados.filter((x) => x >= 0.85).length, minimo = Math.min(...lados);
  if (bien < 3 || minimo < 0.3) return { ok: false, motivo: bien >= 2 ? 'Acomode la credencial justo a las orillas del recuadro' : 'Ponga la credencial dentro del recuadro, llenándolo' };
  if (movimiento > 10) return { ok: false, motivo: 'Sostenga quieto el celular' };
  if (centro.reflejo > 0.05) return { ok: false, motivo: 'Hay reflejo: incline un poco la credencial' };
  if (centro.nitidez < UMBRAL_NITIDEZ) return { ok: false, motivo: 'Está borrosa: sostenga quieto, enfocando…' };
  return { ok: true, motivo: '¡Bien! Ya puede tomar la foto' };
}

// Analiza el cuadro actual del video. marcoEl = recuadro en pantalla. Devuelve { ok, motivo } o null si aún no hay imagen
export function crearRevisor(video, marcoEl) {
  const c1 = document.createElement('canvas'), c2 = document.createElement('canvas');
  const x1 = c1.getContext('2d', { willReadFrequently: true }), x2 = c2.getContext('2d', { willReadFrequently: true });
  let previo = null;
  return () => {
    const iw = video.videoWidth, ih = video.videoHeight;
    if (!iw || !ih || video.readyState < 2) return null;
    const vr = video.getBoundingClientRect(), mr = marcoEl.getBoundingClientRect();
    // object-fit: cover → de pantalla a pixeles del video
    const esc = Math.max(vr.width / iw, vr.height / ih), ox = (vr.width - iw * esc) / 2, oy = (vr.height - ih * esc) / 2;
    const mx = (mr.left - vr.left - ox) / esc, my = (mr.top - vr.top - oy) / esc, mw = mr.width / esc, mh = mr.height / esc;
    if (!(mw > 20 && mh > 20)) return null;
    // 1) Recuadro y alrededor, chico (para buscar las orillas de la credencial)
    const pad = 0.2, sx = Math.max(0, mx - mw * pad), sy = Math.max(0, my - mh * pad);
    const sw = Math.min(iw - sx, mw * (1 + 2 * pad)), sh = Math.min(ih - sy, mh * (1 + 2 * pad));
    const W = 320, H = Math.max(40, Math.round(W * sh / sw)), k = W / sw;
    if (c1.width !== W || c1.height !== H) { c1.width = W; c1.height = H; }
    // Achicar promediando (calidad alta): así no se pierde la línea fina de la orilla de la credencial
    x1.imageSmoothingEnabled = true; x1.imageSmoothingQuality = 'high';
    x1.drawImage(video, sx, sy, sw, sh, 0, 0, W, H);
    const g1 = gris(x1.getImageData(0, 0, W, H).data, W * H);
    const lados = ladosEncontrados(g1, W, H, { x: (mx - sx) * k, y: (my - sy) * k, w: mw * k, h: mh * k });
    let movimiento = 0;
    if (previo && previo.length === g1.length) { let s = 0; for (let i = 0; i < g1.length; i += 7) s += Math.abs(g1[i] - previo[i]); movimiento = s / (g1.length / 7); }
    previo = g1;
    const centro = luzYReflejo(g1, W, { x: (mx - sx) * k, y: (my - sy) * k, w: mw * k, h: mh * k });
    // 2) Nitidez al tamaño en que se envía la foto, en 6 pedacitos repartidos por la credencial (rápido aun en celulares sencillos)
    const ke = Math.min(1, LADO_ENVIO / Math.max(iw, ih));
    const TW = 128, TH = 80, tw = TW / ke, th = TH / ke;
    // Los 6 pedacitos en un solo lienzo (una sola lectura de pixeles)
    const zonas = [[0.2, 0.3], [0.5, 0.3], [0.8, 0.3], [0.2, 0.72], [0.5, 0.72], [0.8, 0.72]];
    if (c2.width !== TW * 3) { c2.width = TW * 3; c2.height = TH * 2; }
    zonas.forEach(([fx, fy], j) => {
      const px = Math.max(0, Math.min(iw - tw, mx + mw * fx - tw / 2)), py = Math.max(0, Math.min(ih - th, my + mh * fy - th / 2));
      x2.drawImage(video, px, py, Math.min(tw, iw), Math.min(th, ih), (j % 3) * TW, Math.floor(j / 3) * TH, TW, TH);
    });
    const gt = gris(x2.getImageData(0, 0, TW * 3, TH * 2).data, TW * 3 * TH * 2), acum = { lx: 0, nx: 0, ly: 0, ny: 0 }, total = TW * TH * 6;
    for (let j = 0; j < 6; j++) {
      const sub = new Float32Array(TW * TH), ox2 = (j % 3) * TW, oy2 = Math.floor(j / 3) * TH;
      for (let y = 0; y < TH; y++) sub.set(gt.subarray((oy2 + y) * TW * 3 + ox2, (oy2 + y) * TW * 3 + ox2 + TW), y * TW);
      nitidezDe(sub, TW, TH, acum);
    }
    const nx = acum.nx > total * 0.002 ? acum.lx / acum.nx : 0, ny = acum.ny > total * 0.002 ? acum.ly / acum.ny : 0;
    centro.nitidez = Math.min(nx, ny); centro.nitAncho = nx; centro.nitAlto = ny;
    const r = evaluarCuadro(lados, centro, movimiento);
    r.detalle = { lados: lados.map((x) => Math.round(x * 100) / 100), ...centro, movimiento };
    return r;
  };
}

// Abre la cámara. Resuelve con un Blob (la foto) o null si cancela. alNormal() se llama en el mismo toque
// (así el iPhone deja abrir la cámara normal).
export function abrirCamara({ titulo, ayuda, alNormal }) {
  return new Promise((resolver) => {
    const cap = document.createElement('div');
    cap.className = 'camara';
    cap.innerHTML = `
      <video playsinline muted autoplay></video>
      <div class="cam-guia">
        <p class="cam-titulo"></p>
        <div class="cam-marco"><i></i><i></i><i></i><i></i></div>
        <p class="cam-ayuda" aria-live="polite"></p>
      </div>
      <p class="cam-aviso" hidden></p>
      <div class="cam-barra">
        <button type="button" class="cam-btn" data-a="cancelar">Cancelar</button>
        <button type="button" class="cam-disparo" data-a="tomar" aria-label="Tomar foto" disabled></button>
        <button type="button" class="cam-btn" data-a="normal">Cámara normal</button>
      </div>`;
    cap.querySelector('.cam-titulo').textContent = titulo;
    cap.querySelector('.cam-ayuda').textContent = ayuda;
    // Si se abre desde una ventana (ej. formulario de usuario), va dentro de ella y en la capa superior para quedar encima
    const ventana = [...document.querySelectorAll('dialog[open]')].pop();
    if (ventana && cap.showPopover) { cap.setAttribute('popover', 'manual'); ventana.appendChild(cap); try { cap.showPopover(); } catch { /* sin popover */ } }
    else document.body.appendChild(cap);
    document.documentElement.classList.add('con-camara');
    const video = cap.querySelector('video');
    const disparo = cap.querySelector('.cam-disparo');
    const aviso = cap.querySelector('.cam-aviso');
    let stream = null, terminado = false, tomando = false;

    // Revisión en vivo: recuadro rojo mientras no está lista, verde cuando ya se puede tomar
    const ayudaEl = cap.querySelector('.cam-ayuda');
    const revisar = crearRevisor(video, cap.querySelector('.cam-marco'));
    let reloj = null, buenos = 0, malos = 0, verde = false;
    const pintar = (ok, motivo) => {
      if (ok !== verde && ok && navigator.vibrate) { try { navigator.vibrate(40); } catch { /* */ } }
      verde = ok;
      cap.classList.toggle('lista', ok); cap.classList.toggle('no-lista', !ok);
      if (motivo) ayudaEl.textContent = motivo;
    };
    const paso = () => {
      if (terminado || !stream || tomando) return;
      let r = null;
      const t0 = performance.now();
      try { r = revisar(); } catch { r = null; }
      if (r) {
        cap.dataset.revision = JSON.stringify({ ...r.detalle, ms: Math.round(performance.now() - t0) });
        // Dos revisiones seguidas para cambiar de color (que no parpadee)
        if (r.ok) { buenos++; malos = 0; } else { malos++; buenos = 0; }
        if (r.ok && buenos >= 2) pintar(true, r.motivo);
        else if (!r.ok && (malos >= 2 || !verde)) pintar(false, r.motivo);
      }
    };
    // Ritmo: cada ~0.2 s; si el celular es lento, se espera más (que la cámara no se alente)
    const ciclo = () => { const t0 = performance.now(); paso(); const dur = performance.now() - t0; if (reloj) reloj = setTimeout(ciclo, Math.max(180, dur * 4)); };
    const prenderRevision = () => { if (!reloj) reloj = setTimeout(ciclo, 180); };
    const apagarRevision = () => { if (reloj) clearTimeout(reloj); reloj = null; };
    pintar(false, ayuda);
    const apagar = () => { apagarRevision(); if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; video.srcObject = null; };
    const cerrar = (valor) => {
      if (terminado) return;
      terminado = true;
      apagar();
      window.removeEventListener('pagehide', alSalir);
      window.removeEventListener('hashchange', alSalir);
      window.removeEventListener('popstate', alSalir);
      document.removeEventListener('visibilitychange', alOcultar);
      document.documentElement.classList.remove('con-camara');
      cap.remove();
      resolver(valor);
    };
    // Si la persona sale de la página o usa el botón "atrás" del celular, la cámara se cierra
    const alSalir = () => cerrar(null);
    // Si cambia de app, se apaga la cámara (batería); al volver se vuelve a prender
    const alOcultar = () => {
      if (document.hidden) { if (!tomando) { apagar(); disparo.disabled = true; } }
      else if (!stream && !tomando) iniciar();
    };
    window.addEventListener('pagehide', alSalir);
    window.addEventListener('hashchange', alSalir);
    window.addEventListener('popstate', alSalir);
    document.addEventListener('visibilitychange', alOcultar);
    const mostrarAviso = (txt) => { aviso.textContent = txt; aviso.hidden = false; };

    let intento = 0;
    async function iniciar() {
      const mio = ++intento;
      disparo.disabled = true;
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
        });
        // Se cerró, se salió de la app o hubo otro intento mientras se pedía la cámara: no dejarla prendida
        if (terminado || document.hidden || mio !== intento) { s.getTracks().forEach((t) => t.stop()); return; }
        stream = s;
        const pista = stream.getVideoTracks()[0];
        try { await pista.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch { /* no todos los celulares lo permiten */ }
        video.srcObject = stream;
        await video.play().catch(() => {});
        if (!video.videoWidth) await conLimite(new Promise((r) => video.addEventListener('loadedmetadata', r, { once: true })), 5000);
        if (terminado || !stream) return;
        aviso.hidden = true;
        // Con poca resolución el lector fallaría: mejor la cámara normal
        if (Math.max(video.videoWidth, video.videoHeight) < 1900 && !('ImageCapture' in window)) {
          mostrarAviso('Aquí su celular toma fotos con poca resolución. Use “Cámara normal” para que se lean bien los datos.');
        }
        disparo.disabled = false;
        prenderRevision();
      } catch (e) {
        if (terminado || mio !== intento) return;
        const negado = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
        mostrarAviso(negado
          ? 'No se dio permiso para usar la cámara. Toque “Cámara normal” para tomar la foto como siempre.'
          : 'No se pudo abrir la cámara aquí. Toque “Cámara normal” para tomar la foto como siempre.');
      }
    }

    // Cuadro de la cámara a su resolución completa
    const cuadro = () => {
      if (!video.videoWidth) return Promise.resolve(null);
      const c = document.createElement('canvas');
      c.width = video.videoWidth; c.height = video.videoHeight;
      c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
      return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
    };

    async function tomar() {
      if (!stream || disparo.disabled || tomando) return;
      tomando = true;
      disparo.disabled = true;
      cap.classList.add('flash');
      const pista = stream.getVideoTracks()[0];
      // 1) El cuadro de este instante (siempre funciona: iPhone y todos)
      let foto = await cuadro();
      // 2) En Android: la foto completa del sensor (como la cámara normal), sin flash para que no haya reflejos.
      //    Si tarda o falla, se queda el cuadro del paso 1.
      if ('ImageCapture' in window && pista && pista.readyState === 'live') {
        try {
          const ic = new window.ImageCapture(pista);
          const ajustes = {};
          try { const cap2 = await conLimite(ic.getPhotoCapabilities(), 2000); if (cap2 && (cap2.fillLightMode || []).includes('off')) ajustes.fillLightMode = 'off'; } catch { /* */ }
          const completa = await conLimite(ic.takePhoto(ajustes).catch(() => null), 6000);
          if (completa && completa.size && (!foto || (await ladoMayor(completa)) >= (await ladoMayor(foto)))) foto = completa;
        } catch { /* se queda el cuadro */ }
      }
      tomando = false;
      if (terminado) return;
      if (!foto) { cap.classList.remove('flash'); disparo.disabled = !stream; mostrarAviso('No se pudo tomar la foto. Intente otra vez o use “Cámara normal”.'); return; }
      cerrar(foto);
    }

    cap.addEventListener('click', (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      if (a.dataset.a === 'cancelar') cerrar(null);
      else if (a.dataset.a === 'normal') { cerrar(null); if (alNormal) alNormal(); }
      else if (a.dataset.a === 'tomar') tomar();
    });
    iniciar();
  });
}
