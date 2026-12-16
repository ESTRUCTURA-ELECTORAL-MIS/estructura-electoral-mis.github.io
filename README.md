# Estructura Electoral del MIS

Sistema para capturar y organizar la estructura electoral (RC, RG, firmas y apoyos) del Movimiento Independiente del Sombrero en Michoacán.
Los capturadores registran personas desde el celular (foto de la INE, lectura automática, sección y casilla), también **sin internet**;
los responsables ven avance por distrito, municipio, sección y casilla, administran usuarios y exportan a Excel.

- **Producción:** https://app.estructura-electoral-mis.workers.dev
- La dirección vieja (`estructura-electoral-mis.github.io`) solo redirige a la nueva (`config.js`).

> Documentos para quien recibe el proyecto: [`docs/TOMA-DE-CONTROL.md`](docs/TOMA-DE-CONTROL.md) y [`docs/AUDITORIA.md`](docs/AUDITORIA.md).

## Arquitectura

```
Celular / PC (PWA, JS sin framework)
   │  POST /api/exec  {accion, token, datos}
   ▼
Cloudflare Worker  (servidor/index.js, export default)
   │  todo va a UN Durable Object: "principal"
   ▼
Durable Object "Base" con SQLite  ← fuente de verdad (usuarios, registros, casillas, conteos, bitácora)
   │  cola "tareas" + alarma (en segundo plano, máx. 20 llamadas a la vez)
   ▼
Google Apps Script (GOOGLE_URL)  → Drive: expediente con fotos de INE · Hoja: copia de cada registro · lector de INE
```

| Pieza | Dónde | Notas |
|---|---|---|
| Frontend | archivos en la raíz | Módulos ES sin compilar. Se sirven como *assets* del Worker |
| Service worker | `sw.js` | Abre la app sin internet. **Subir `VERSION` en cada publicación** |
| Datos en el celular | `store.js` (IndexedDB) | Token, catálogo de casillas, registros por enviar |
| Envío sin internet | `sync.js` | Reintenta cada 45 s y al recuperar señal |
| Rutas → acciones | `google.js` (`traducir`) | Traduce rutas tipo REST a acciones del servidor |
| Servidor | `servidor/index.js` | Worker + Durable Object; todas las acciones en `acciones()` |
| Lector de INE local | `ocr.js`, `ine.js`, `tesseract*`, `spa.traineddata.gz` | Tesseract.js 5.1.1 (respaldo si Google no contesta) |
| Excel | `exceljs.min.js`, `catalogo.js` | ExcelJS 4.4.0; el catálogo oficial de casillas se lee en el navegador |
| Cabeceras de seguridad | `_headers` | CSP estricta, HSTS, etc. |
| Apps Script | **no está en este repo** | Ver `docs/TOMA-DE-CONTROL.md` |

## Roles

`admin` (todo) · `estatal` (todo Michoacán; solo administra capturadores) · `federal` (un distrito federal) · `distrito` (un distrito local) ·
`municipal` (un municipio) · `capturador` (su candidatura: distrito federal, distrito local o municipio, y opcionalmente secciones; solo ve lo que él capturó).
El filtro de zona se aplica en el servidor: `alcance()` y `enAlcance()` en `servidor/index.js`.

## Configuración (Cloudflare)

Variables en `wrangler.jsonc`: `GOOGLE_URL`. Límite por conexión: binding `LIMITE` (600 peticiones por minuto) en `ratelimits`.

Secretos (`wrangler secret put NOMBRE`; **nunca** en el repo):

| Nombre | Para qué | Si se cambia |
|---|---|---|
| `SECRETO_SESION` | Firma las sesiones (HMAC) | Todos los usuarios tienen que volver a entrar |
| `GOOGLE_SECRETO` | El servidor se identifica con el Apps Script | Cambiarlo también en el Apps Script |
| `SECRETO_MIGRACION` | Clave de las acciones `mig_*` | — |
| `PERMITIR_MIGRACION` | Si existe, activa `mig_*`. **Debe estar apagado** en producción | — |
| `PRUEBA_LOCAL`, `MEDIR` | Solo para pruebas locales y medición | No usar en producción |

## Trabajar en local

```bash
npm i -g wrangler
```

```bash
printf 'SECRETO_SESION=cualquier-texto-largo\nGOOGLE_SECRETO=x\nPRUEBA_LOCAL=1\n' > .dev.vars
```

```bash
wrangler dev
```

## Publicar

```bash
wrangler deploy
```

Antes de publicar: subir `VERSION` en `sw.js` si cambió algún archivo del frontend, para que los celulares tomen la versión nueva.

## Respaldos

- El SQLite del Durable Object tiene recuperación a un punto en el tiempo (30 días) en Cloudflare.
- Cada registro se copia a la Hoja de Google. **Usuarios y bitácora no se copian**.
