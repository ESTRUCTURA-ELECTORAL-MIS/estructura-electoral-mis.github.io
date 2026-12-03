// Puente: la app habla con Cloudflare y Cloudflare habla con Google (más estable que conectarse directo desde el celular).
const GOOGLE = 'https://script.google.com/macros/s/AKfycbyUQC2iGjUgYfRQv9ZcZ8V1Y15NRO-cKgA7-A1ho0eErgPAfQC2FcHZ5B-ZvCJbyfdx/exec';
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/api/exec') {
      if (req.method !== 'POST') return json({ ok: false, status: 405, error: 'Método no permitido' }, 405);
      const body = await req.text();
      if (body.length > 25 * 1024 * 1024) return json({ ok: false, status: 413, error: 'Archivo demasiado grande' }, 413);
      try {
        const r = await fetch(GOOGLE, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body, redirect: 'follow' });
        const txt = await r.text();
        if (txt.trim().startsWith('{')) return new Response(txt, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
        return json({ ok: false, status: 502, error: 'Google no respondió bien. Intente de nuevo.' });
      } catch (e) {
        return json({ ok: false, status: 504, error: 'No se pudo conectar con Google. Intente de nuevo.' });
      }
    }
    return env.ASSETS.fetch(req);
  },
};
