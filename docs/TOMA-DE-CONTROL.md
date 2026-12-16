# Toma de control del proyecto

Lista para que la organización quede como dueña de todo lo que hace funcionar el sistema, sin depender de una sola persona.

## 1. Inventario de cuentas (pedir al responsable actual)

| Recurso | Qué pedir | Quién debe quedar como dueño |
|---|---|---|
| GitHub: organización `estructura-electoral-mis` | Rol **Owner** en la organización | Al menos 2 personas de confianza |
| Cloudflare: cuenta del Worker `app` | Invitación como **Super Administrator** (Manage Account → Members) | La organización, no una cuenta personal |
| Google: Apps Script, carpeta de Drive con expedientes y Hoja | Ser **propietario** o editor del proyecto de Apps Script, la carpeta y la Hoja | Cuenta de Google de la organización |
| Secretos (`SECRETO_SESION`, `GOOGLE_SECRETO`, `SECRETO_MIGRACION`) | Pasarlos por un gestor de contraseñas, **nunca por WhatsApp ni correo** | Bóveda de la organización |
| Usuario `admin` de la app | Que le creen **su propio** admin; no compartir el de otra persona | — |
| Dominio (si se compra uno) | Registrador a nombre de la organización | — |

## 2. Primeras 48 horas

1. Activar la verificación en dos pasos en GitHub, Cloudflare y Google para todos los que tengan acceso.
2. Quitar los accesos de quien ya no participa (GitHub, Cloudflare, Google y usuarios de la app).
3. **Cambiar los secretos** si alguien que se va los conoció. Ojo: cambiar `SECRETO_SESION` cierra la sesión de todos, así que hacerlo fuera de horas de captura. `GOOGLE_SECRETO` se cambia a la vez en Cloudflare y en el Apps Script.
4. Confirmar que `PERMITIR_MIGRACION` no existe en producción (hoy está apagado: verificado).
5. Subir el código del Apps Script a este repo (carpeta `apps-script/`), **sin el valor del secreto**: que se lea de *Propiedades del script*.
6. Proteger la rama `main`: cambios solo por pull request.
7. Saber cómo se publica hoy: ¿`wrangler deploy` manual o Workers Builds conectado a `main`?

## 3. Plan de trabajo propuesto

| Fase | Qué | Por qué |
|---|---|---|
| 0 | Documentación (este archivo, README, auditoría) | Que cualquiera pueda entender y operar el sistema |
| 1 | Arreglos 1-4 y 10-11 de la auditoría | Que nadie pueda tumbar el sistema ni bloquear cuentas antes de la elección |
| 2 | Entorno de pruebas separado (otro Worker, otro Durable Object) y pruebas automáticas del servidor | Hoy todo cambio se prueba directo en producción |
| 3 | CI en GitHub Actions: revisión de sintaxis, pruebas y publicación automática desde `main` | Publicar sin depender de una computadora en particular |
| 4 | Arreglos medios restantes, respaldo diario de usuarios y bitácora, aviso de privacidad | Cumplimiento y recuperación ante desastres |
| 5 | Capacidad para la jornada: Workers Paid, prueba de carga, plan de contingencia | El día de la elección no hay segunda oportunidad |

## 4. Accesos que ocupa Claude para ejecutar el plan

- **GitHub:** ya tiene acceso de escritura a su rama de trabajo. Para pasar cambios a `main` necesita su aprobación (pull request).
- **Cloudflare:** un token de API con *Workers Scripts: Edit* y *Account Settings: Read*, guardado por el formulario seguro de la sesión (nunca pegado en el chat).
- **Apps Script:** el código fuente, sin el secreto.
- No necesita contraseñas de Google, de los secretos ni de usuarios de la app.
