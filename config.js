// En Cloudflare la app habla con su propio puente (/api/exec), que reenvía a Google.
// En cualquier otro lugar (por ejemplo GitHub Pages) habla directo con Google.
const GOOGLE = 'https://script.google.com/macros/s/AKfycbyUQC2iGjUgYfRQv9ZcZ8V1Y15NRO-cKgA7-A1ho0eErgPAfQC2FcHZ5B-ZvCJbyfdx/exec';
export const API_URL = /\.workers\.dev$/.test(location.hostname) ? new URL('/api/exec', location.origin).href : GOOGLE;
