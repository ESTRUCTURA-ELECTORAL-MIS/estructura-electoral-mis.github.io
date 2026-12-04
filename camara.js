// Cámara dentro de la app con un recuadro verde del tamaño de la INE, para acomodar bien la credencial.
// La foto que sale es la de la cámara a su mayor resolución; después pasa por el mismo proceso de siempre
// (mismo tamaño y calidad de envío). Si el celular no deja usarla, se ofrece la cámara normal.

export const camaraDisponible = () => !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

const conLimite = (promesa, ms) => Promise.race([promesa, new Promise((r) => setTimeout(() => r(null), ms))]);
const ladoMayor = async (blob) => {
  try { const b = await createImageBitmap(blob); const m = Math.max(b.width, b.height); b.close && b.close(); return m; } catch { return 0; }
};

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
        <p class="cam-ayuda"></p>
      </div>
      <p class="cam-aviso" hidden></p>
      <div class="cam-barra">
        <button type="button" class="cam-btn" data-a="cancelar">Cancelar</button>
        <button type="button" class="cam-disparo" data-a="tomar" aria-label="Tomar foto" disabled></button>
        <button type="button" class="cam-btn" data-a="normal">Cámara normal</button>
      </div>`;
    cap.querySelector('.cam-titulo').textContent = titulo;
    cap.querySelector('.cam-ayuda').textContent = ayuda;
    document.body.appendChild(cap);
    document.documentElement.classList.add('con-camara');
    const video = cap.querySelector('video');
    const disparo = cap.querySelector('.cam-disparo');
    const aviso = cap.querySelector('.cam-aviso');
    let stream = null, terminado = false, tomando = false;

    const apagar = () => { if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; video.srcObject = null; };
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
