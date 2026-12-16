# Traspaso de accesos al programador

Guía para que el programador quede con el control total del sistema **Estructura Electoral del MIS**.
Estado al 16 de diciembre de 2026. Este repo es **público**: aquí no hay correos, contraseñas ni secretos.

## Dónde vive cada parte del sistema

| Parte | Dónde | Cuenta dueña hoy |
|---|---|---|
| Código de la app y del servidor | GitHub: organización `ESTRUCTURA-ELECTORAL-MIS`, repo `estructura-electoral-mis.github.io` | Organización |
| Servidor y base de datos (producción) | Cloudflare, cuenta "Default account", Worker **`app`** → https://app.estructura-electoral-mis.workers.dev | Cloudflare del dueño |
| Otros Workers en esa cuenta | `gestiones` (app de Gestiones) y `bot-mis` (con KV `MEMORIA`). **Su código no está en GitHub** | Cloudflare del dueño |
| Apps Script **en uso** | Proyecto **"Estructura Electoral MIS – Base de datos"** (vive dentro de la Hoja con ese nombre). Implementación activa: `AKfycbx8sA-Dvuie4u…` (la misma que `GOOGLE_URL` en Cloudflare) | Google **"Jurídico Sombrero"** |
| Hoja de registros | Hoja "Estructura Electoral MIS – Base de datos" | Google "Jurídico Sombrero" |
| Fotos de INE | Carpeta **"Sistema Electoral – Fotos INE (PRIVADO)"** | Google "Jurídico Sombrero" (15 GB, 1.8 GB usados) |
| Versión anterior (no en uso) | Proyecto "Proyecto sin título" (implementación `AKfycbyUQC2iGj…`) y otra carpeta "Sistema Electoral – Fotos INE (PRIVADO)" | Google personal del dueño |

Secretos del Worker `app` (Cloudflare → Workers → app → Settings → Variables and Secrets): `SECRETO_SESION`, `GOOGLE_SECRETO`.
Variable: `GOOGLE_URL`. **No existen** `PERMITIR_MIGRACION` ni `SECRETO_MIGRACION` (correcto: la migración está cerrada).

## ✅ Ya hecho

| Acceso | Cómo entra el programador |
|---|---|
| GitHub, Owner de la organización | Su cuenta de GitHub |
| App del sistema, rol Admin | Su propio usuario de la app |
| Carpeta de fotos INE (cuenta Jurídico Sombrero), Editor | Su Google → Drive → Compartidos conmigo |
| Hoja y Apps Script "Estructura Electoral MIS – Base de datos", Editor | Su Google → Drive → Compartidos conmigo → abrir la Hoja → Extensiones → Apps Script |
| Cloudflare: invitación como Super Administrator enviada | Falta aceptarla (paso 7) |

## 🖥️ Pendiente en la PC del DUEÑO

1. **Cloudflare del dueño** → Manage account → Members: confirmar que el correo del programador dice **Super Administrator** y no *Pending*.
2. **Copiar a USB** las carpetas de esa PC: `app-mis`, `gestiones`, `Publicar Gestiones en Cloudflare`. Pueden tener el código de `bot-mis` y `gestiones`, y archivos con secretos (`.dev.vars`). Tratar la USB como confidencial.
3. **Cloudflare del dueño** → Profile → Authentication → activar verificación en dos pasos.
4. **Google personal del dueño** → myaccount.google.com → Seguridad → Verificación en 2 pasos.
5. **Google Jurídico Sombrero** → lo mismo.
6. (Para control definitivo) En **Google Jurídico Sombrero**, en la Hoja y en la carpeta de fotos: Compartir → junto al correo del programador → **Transferir propiedad**.
7. Si el dueño ya no usará Claude para esto: quitar la extensión de Claude en Chrome de esa PC.

## 💻 Pendiente en la PC del PROGRAMADOR (con sus cuentas)

8. **Aceptar la invitación de Cloudflare** desde su correo. Entrar a dash.cloudflare.com y comprobar que ve `app`, `gestiones` y `bot-mis`.
9. **Verificación en dos pasos** en su GitHub, su Cloudflare y su Google.
10. **Respaldar el Apps Script:** Drive → Compartidos conmigo → la Hoja → Extensiones → Apps Script → copiar cada archivo `.gs`. Idealmente subirlo a este repo en `apps-script/`, **sin el valor del secreto**.
11. **Guardar el secreto de Google:** en el Apps Script, ⚙ Configuración del proyecto → Propiedades del script. Guardarlo en un gestor de contraseñas (Bitwarden, 1Password). Nunca por WhatsApp, correo o chat.
12. **Token de Cloudflare** (para publicar desde una herramienta o con Claude): Cloudflare → Manage account → Account API tokens → Create Token → plantilla "Edit Cloudflare Workers". Se muestra una sola vez.

## ⚠️ Cuidado

- **No crear "Nueva implementación"** en el Apps Script: cambia la dirección y el sistema deja de guardar fotos y registros. Si se cambia a propósito, actualizar `GOOGLE_URL` en Cloudflare al mismo tiempo.
- **Cambiar `SECRETO_SESION`** cierra la sesión de todos los usuarios de la app. Hacerlo fuera de horario de captura.
- **Cambiar `GOOGLE_SECRETO`**: hacerlo a la vez en Cloudflare y en las Propiedades del script.
- La carpeta de fotos y la Hoja deben quedar con Acceso general **Restringido** (son datos personales y credenciales INE).
- El espacio de la cuenta Jurídico Sombrero es de 15 GB: si la captura crece mucho, ampliar el espacio o mover las fotos.

## Trabajo técnico ya preparado (rama `claude/funny-planck-1ax5w6`)

- `README.md`: cómo está armado el sistema, cómo probar y publicar.
- `docs/AUDITORIA.md`: 16 hallazgos de seguridad y cuáles ya se corrigieron.
- `docs/TOMA-DE-CONTROL.md`: plan de trabajo por fases.
- Arreglos de seguridad del servidor (límite de peticiones, bloqueo de cuentas, bitácora, cerrar sesión, último admin), probados en local. **No están publicados en producción.** Para publicarlos: revisar, unir a `main` y ejecutar `wrangler deploy`.
