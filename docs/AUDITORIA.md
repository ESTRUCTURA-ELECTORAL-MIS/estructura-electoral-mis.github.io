# Auditoría técnica — 16 de diciembre de 2026

Alcance: `servidor/index.js`, todo el frontend, `wrangler.jsonc`, `_headers`, `sw.js`, historial de git (55 commits) y pruebas sin sesión contra producción.
No se auditó el Apps Script porque no está en el repo.

## Resumen

El código está razonablemente bien hecho para haberse construido con IA: consultas SQL con parámetros, interfaz que escapa todo lo que muestra,
sesiones firmadas, PBKDF2 y control de zona en el servidor. Los riesgos están en **disponibilidad** (un solo Durable Object en plan gratis,
sin límite de peticiones), en el **proceso** (sin pruebas, sin CI, despliegue manual, sin documentación hasta ahora) y en que **la mitad del
backend (Apps Script) no está versionada**.

Verificado en producción: cabeceras de seguridad correctas; `/api/exec` responde 401 sin sesión; las acciones `mig_*` están apagadas (404);
no hay CORS abierto; el código del servidor no se sirve; el Apps Script rechaza todo lo que llega sin el secreto (403/410); no hay secretos en el historial.

## Hallazgos

| # | Gravedad | Hallazgo | Dónde | Arreglo |
|---|---|---|---|---|
| 1 | Alta | Sin límite de peticiones antes del Durable Object: cualquiera puede agotar la cuota diaria del plan gratis (100 mil peticiones y 100 mil escrituras) y tumbar el sistema hasta las 18:00 (hora de Michoacán). Cada login fallido gasta ~3 escrituras más PBKDF2 | `index.js` 11-27, 340-343 | Límite en el Worker (binding de rate limit), rechazar cuerpos no-JSON o enormes antes del DO, Workers Paid para la jornada |
| 2 | Alta | Bloqueo de cuentas a voluntad: 10 fallos bloquean al usuario 15 min, renovable sin fin; usuarios predecibles | `index.js` 330-331 | Bloquear por usuario más IP, espera creciente o Turnstile |
| 3 | Alta | El límite por IP se evade con IPv6 (cada dirección cuenta por separado) | `index.js` 332 | Agrupar IPv6 por /64 |
| 4 | Alta | Bitácora borrable por inundación: tope de 5000 filas y los logins fallidos también escriben ahí | `index.js` 286-287 | Fallidos en otra tabla o agregados, retención mayor, copia externa |
| 5 | Media | Repo público: el código, la URL del Apps Script y toda la historia son visibles | GitHub | Hacerlo privado (la redirección de github.io dejaría de servirse) |
| 6 | Media | "Cerrar sesión" no invalida el token en el servidor; dura 30 días | `index.js` 313, `app.js` 83 | Acción `logout` que suba `tv`; sesiones más cortas |
| 7 | Media | En el celular quedan sin cifrar las fotos de INE pendientes y los últimos 50 enviados | `store.js`, `sync.js` 26-29 | Caducar el historial, reducir lo que se guarda |
| 8 | Media | Cualquier capturador puede preguntar si cualquier clave de elector del estado está registrada | `index.js` 257 (`existe`) | Límite por usuario y registro en bitácora |
| 9 | Media | El Apps Script no está versionado ni auditado | — | Subirlo al repo sin el secreto |
| 10 | Media | Se puede dejar el sistema sin administrador (desactivar al último admin o cambiarse el rol a sí mismo) | `index.js` 1125-1151 | Misma protección que `borrarUsuario` |
| 11 | Media | La cola a Google se atora si las primeras 300 tareas fallan; no hay tope de reintentos | `index.js` 1241 | Filtrar `proximo <= ahora` en SQL; tope y aviso |
| 12 | Baja | CSP dentro de `index.html` desactualizada (permite `script.google.com`) | `index.html` 7 | Quitarla o igualarla a `_headers` |
| 13 | Baja | Si se crea el mismo usuario dos veces a la vez, la segunda da error 500 en vez de "ya existe" | `index.js` 1027-1036 | Atrapar el error UNIQUE |
| 14 | Baja | Importar cientos de usuarios puede pasar el límite de CPU (PBKDF2 en serie) | `index.js` 1105 | Partir la importación |
| 15 | Baja | Usuarios que nunca volvieron a entrar conservan el hash viejo (200× SHA-256) | `index.js` 70 | Forzar reseteo |
| 16 | Baja | `leerINE` sin límite por usuario; los errores de Google llegan tal cual | `index.js` 274, 1196 | Límite y mensajes genéricos |

## Proceso y repositorio

- Sin pruebas, CI, linter ni `package.json`; despliegue manual con wrangler sin versión fija.
- `main` sin protección de rama; existe la rama vieja `claude/amazing-brown-oowp79`.
- Librerías copiadas a mano: Tesseract.js 5.1.1, ExcelJS 4.4.0 (octubre de 2023).
- Toda la app depende de un único Durable Object (`principal`): no hay entorno de pruebas separado de producción.

## Datos personales

Se guardan nombre, clave de elector, CURP, domicilio, teléfono y fotos de INE. De la persona registrada solo queda la casilla
"me dio permiso" (el campo `permiso` siempre es "SÍ"). No hay aviso de privacidad versionado ni regla de cuánto tiempo se guardan los datos.
Revisar con un abogado.

## Estado de los arreglos (fase 1)

Hechos en la rama `claude/funny-planck-1ax5w6` y probados con el servidor corriendo en local (11 pruebas y la prueba del límite pasan).
**Todavía no están publicados en producción.**

| # | Arreglo |
|---|---|
| 1 | El Worker rechaza cuerpos de más de 20 MB y aplica un límite de 600 peticiones por minuto por conexión (binding `LIMITE` en `wrangler.jsonc`) **antes** de llegar a la base. Ojo: las peticiones rechazadas por el Worker siguen contando para la cuota diaria de Workers. La protección completa de la cuota requiere Workers Paid o un dominio propio con reglas WAF |
| 2 | El bloqueo de login ahora es por usuario más conexión (10 intentos). Un extraño ya no deja fuera al dueño de la cuenta desde otra conexión. Hay un bloqueo general por usuario solo con 100 fallos repartidos |
| 3 | IPv6 se agrupa por /64 |
| 4 | Ya no se escribe cada intento fallido en la bitácora, solo los bloqueos (`login_bloqueado`). La bitácora conserva 50 mil filas en lugar de 5 mil |
| 6 | Acción `salir`: cerrar sesión invalida el token también en el servidor |
| 10 | No se puede desactivar ni cambiar de rol al último administrador activo |
| 11 | La cola hacia Google revisa hasta 3000 tareas (antes 300) y lee solo columnas ligeras |
| 12 | Se quitó la CSP desactualizada de `index.html` |
| 13 | Crear el mismo usuario dos veces a la vez da "ya existe" (409) en lugar de error 500 |
