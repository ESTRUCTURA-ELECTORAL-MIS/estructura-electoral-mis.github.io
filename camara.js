// Cámara dentro de la app con un recuadro verde del tamaño de la INE, para acomodar bien la credencial.
// La foto que sale es la de la cámara a su mayor resolución; después pasa por el mismo proceso de siempre
// (mismo tamaño y calidad de envío). Si el celular no deja usarla, se ofrece la cámara normal.

export const camaraDisponible = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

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
    let stream = null, terminado = false;

    const cerrar = (valor) => {
      if (terminado) return;
      terminado = true;
      if (stream) stream.getTracks().forEach((t) => t.stop());
      window.removeEventListener('pagehide', alSalir);
      document.removeEventListener('visibilitychange', alOcultar);
      document.documentElement.classList.remove('con-camara');
      cap.remove();
      resolver(valor);
    };
    const alSalir = () => cerrar(null);
    // Si la persona cambia de app, se apaga la cámara para no gastar batería; al volver se reabre
    const alOcultar = () => { if (document.hidden && stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; } else if (!document.hidden && !stream) iniciar(); };
    window.addEventListener('pagehide', alSalir);
    document.addEventListener('visibilitychange', alOcultar);
    const mostrarAviso = (txt) => { aviso.textContent = txt; aviso.hidden = false; };

    async function iniciar() {
      disparo.disabled = true;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
        });
        if (terminado) { stream.getTracks().forEach((t) => t.stop()); return; }
        const pista = stream.getVideoTracks()[0];
        try { await pista.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch { /* no todos los celulares lo permiten */ }
        video.srcObject = stream;
        await video.play().catch(() => {});
        if (!video.videoWidth) await new Promise((r) => video.addEventListener('loadedmetadata', r, { once: true }));
        // Con poca resolución el lector fallaría: mejor la cámara normal
        if (Math.max(video.videoWidth, video.videoHeight) < 1900 && !('ImageCapture' in window)) {
          mostrarAviso('Aquí su celular toma fotos con poca resolución. Use “Cámara normal” para que se lean bien los datos.');
        }
        disparo.disabled = false;
      } catch (e) {
        const negado = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
        mostrarAviso(negado
          ? 'No se dio permiso para usar la cámara. Toque “Cámara normal” para tomar la foto como siempre.'
          : 'No se pudo abrir la cámara aquí. Toque “Cámara normal” para tomar la foto como siempre.');
      }
    }

    async function tomar() {
      if (!stream || disparo.disabled) return;
      disparo.disabled = true;
      cap.classList.add('flash');
      const pista = stream.getVideoTracks()[0];
      let foto = null;
      // Android (Chrome): foto completa del sensor, igual que la cámara normal
      if ('ImageCapture' in window) {
        try { foto = await new window.ImageCapture(pista).takePhoto(); } catch { foto = null; }
      }
      // iPhone y otros: el cuadro de la cámara a su mayor resolución
      if (!foto || !foto.size) {
        const c = document.createElement('canvas');
        c.width = video.videoWidth; c.height = video.videoHeight;
        c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
        foto = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
      }
      if (!foto) { cap.classList.remove('flash'); disparo.disabled = false; mostrarAviso('No se pudo tomar la foto. Intente otra vez.'); return; }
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
