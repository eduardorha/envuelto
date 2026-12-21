<p align="center">
  <img src="public/github-cover.jpg" alt="ENVuelto · Environment Manager" width="880">
</p>

# ENVuelto · Gestor de entorno

Un gestor de variables de entorno server-rendered para espacios de trabajo, proyectos, ambientes y variables de entorno cifradas.

La aplicación usa **SQLite en un único archivo**, por lo que toda la base de datos viaja con el proyecto y no necesita un servidor PostgreSQL externo.

Repositorio: [github.com/eduardorha/envuelto](https://github.com/eduardorha/envuelto) · Licencia: [MIT](LICENSE).

## 🚀 Características principales

- 📁 **Espacios de trabajo** que agrupan proyectos.
- 📁 **Ambientes configurables** por proyecto, heredados de las plantillas del espacio de trabajo: `develop`, `staging` y `production` por defecto, más ambientes propios como `pre-production`.
- 🔒 **Variables cifradas en reposo**; los valores nunca se muestran en los listados.
- 📋 **Catálogo de variables** canónicas, reglas y valores por ambiente.
- 📜 **Historial de versiones** restaurable y auditoría de operaciones.
- 📥 **Importación, descarga y copia al portapapeles** de archivos `.env`.
- 🔄 **Operaciones masivas** con previsualización.
- 📝 **Solicitudes de cambio** con flujo de aprobación.
- 🛰️ **Integraciones multi-instancia** con S3, Google Drive, SMTP, Webhook, Slack y Microsoft Teams, con destinos por proyecto y ambiente.
- 🏷️ **Etiquetas** por proyecto y en variables de entorno.
- 🏗️ **Eliminación** de proyectos y espacios de trabajo con confirmación y borrado en cascada.
- 👤 **Perfil de usuario** con cambio de contraseña y gestión de sesiones.
- 💾 **Respaldo completo** descargable y restauración desde la interfaz de administración.
- 📱 **Interfaz responsive** con modo claro/oscuro y navegación persistente entre ambientes.

## 🛠️ Stack

- Node.js 22.12+
- NestJS 11
- Prisma 7 + SQLite con `@prisma/adapter-better-sqlite3`
- TypeScript 6
- Handlebars (renderizado del lado del servidor)
- Compresión HTTP (`compression`) y cabeceras de seguridad con Helmet

> NestJS 12, TypeScript 7 y `express-handlebars@10` quedan pendientes por requisitos de runtime y tooling: Nest 12 con Jest requiere Node 24.9+, TypeScript 7 aún no es compatible con `ts-jest`, y `express-handlebars@10` exige Node 26.14+.

## ⚙️ Inicio rápido

Clona el repositorio si todavía no lo tienes:

```bash
git clone https://github.com/eduardorha/envuelto.git
cd envuelto
```

1. Copia el archivo de ejemplo y ajusta los valores:

```bash
cp .env.example .env
```

En PowerShell:

```powershell
Copy-Item .env.example .env
```

Genera una `MASTER_ENCRYPTION_KEY` nueva (64 caracteres hexadecimales), cambia `SEED_ADMIN_PASSWORD` y, para producción, define `CSRF_SECRET` y `MFA_RECOVERY_PEPPER`.

2. Instala dependencias y prepara la base de datos:

```bash
npm ci
npm run prisma:generate
npm run db:setup
```

`db:setup` aplica las migraciones, ejecuta los backfills y crea el usuario administrador, el espacio **General** y el proyecto de demostración.

3. Inicia la aplicación:

```bash
npm run start:dev
```

La aplicación queda disponible en <http://localhost:3020>. El puerto se controla con `PORT` en `.env` (si no se define, el valor por defecto es `3000`).

### Credenciales del seed

El seed crea el administrador indicado por `SEED_ADMIN_EMAIL` y `SEED_ADMIN_PASSWORD`, el espacio de trabajo **General** y un proyecto `demo-project` con los tres ambientes por defecto.

`.env.example` incluye `SEED_ADMIN_EMAIL=admin@example.com` y `SEED_ADMIN_PASSWORD=ChangeMe123!`, pero el seed se niega a ejecutarse mientras la contraseña siga siendo el valor de ejemplo: define una propia antes de ejecutar `db:setup` o `prisma:seed`.

Cambia estas credenciales antes de usar la aplicación fuera de desarrollo.

> **No ejecutes `prisma:seed` en producción.** El seed restablece la contraseña del administrador al valor de `SEED_ADMIN_PASSWORD` y está deshabilitado cuando `NODE_ENV=production`. Crea administradores desde **Administración → Usuarios**.

## 📁 Espacios de trabajo, proyectos y ambientes

La jerarquía de la aplicación es:

```text
Espacio de trabajo (Personal)
└── Proyecto (ENVuelto)
    └── Ambiente (develop, staging, production, pre-production…)
        └── Variables
```

- Un **espacio de trabajo** agrupa proyectos por contexto: personal, trabajo, clientes, etc.
- Cada **proyecto** pertenece a un espacio y se puede mover entre espacios desde **Configurar proyecto**.
- Los proyectos nuevos heredan las plantillas de ambientes de su espacio de trabajo (`develop`, `staging` y `production` por defecto). Desde la página del proyecto puedes crear ambientes adicionales con el identificador y la etiqueta que quieras (por ejemplo `pre-production`). Un `ADMIN` puede añadir plantillas en la página del espacio; se copian a los proyectos existentes y las heredan los nuevos.
- El identificador del ambiente se usa en URLs y reglas del catálogo; la etiqueta es solo para mostrar. Los ambientes se ordenan por su posición y las transferencias rápidas avanzan al siguiente ambiente.
- Un ambiente solo se puede eliminar si no tiene variables y si el proyecto conserva al menos otro ambiente.
- Cada ambiente tiene un indicador explícito **protegido** (`isProtected`), editable solo por `ADMIN`. Los usuarios `EDITOR` no pueden leer ni modificar variables, versiones, importaciones, comparaciones ni operaciones masivas en ambientes protegidos (por defecto: `production`). Las comprobaciones de acceso usan solo ese indicador, nunca el nombre o la etiqueta.
- La comparación de variables usa los dos primeros ambientes del proyecto según su posición.
- **Eliminar un proyecto** borra también sus ambientes, variables, historial de versiones, microservicios, etiquetas, miembros, importaciones y solicitudes de cambio.
- **Eliminar un espacio de trabajo** borra en cascada todos sus proyectos y los datos asociados.

Los proyectos que ya existían antes de esta jerarquía se asignan automáticamente al espacio **General** durante la migración.

## 🗑️ Eliminación y advertencias

Las acciones de borrado están disponibles únicamente para usuarios `ADMIN`:

- **Proyecto:** desde `Configurar proyecto` → `Eliminar proyecto`. La pantalla muestra cuántos ambientes, variables y microservicios se perderán.
- **Espacio de trabajo:** desde la página del espacio → `Eliminar espacio de trabajo`. La pantalla muestra cuántos proyectos, ambientes y variables se perderán.

Ambas acciones piden confirmación explícita, indican que no se pueden deshacer y dejan un registro `PROJECT_DELETED` o `WORKSPACE_DELETED` en la auditoría.

## 👤 Perfil y cambio de contraseña

Cada usuario autenticado puede abrir su perfil desde la tarjeta de usuario de la barra lateral o directamente en <http://localhost:3020/profile>.

El formulario `POST /profile/password` exige:

- La contraseña actual para confirmar la identidad.
- Una nueva contraseña de entre 12 y 128 caracteres, con al menos una letra mayúscula, una minúscula, un dígito y un símbolo.
- Una confirmación que coincida exactamente.
- Que la nueva contraseña sea diferente de la actual.

La contraseña se guarda como hash Argon2id. Al actualizarla:

- Se cierran las demás sesiones activas del usuario; la sesión actual se mantiene abierta.
- Se registra el evento `PASSWORD_CHANGED` en la auditoría.
- Se muestra una confirmación al volver a `/profile`.

El perfil también muestra el correo, rol, estado y fechas de la cuenta. No permite cambiar el correo ni el rol del usuario.

### MFA TOTP

Desde **Mi perfil → Verificación en dos pasos** cada usuario puede activar MFA con una aplicación autenticadora compatible con TOTP:

1. La app genera un secreto y muestra un QR y la clave manual.
2. El usuario confirma con un código de 6 dígitos.
3. Se muestran **10 códigos de recuperación** de un solo uso. Solo se muestran una vez.

El secreto TOTP se guarda cifrado con `MASTER_ENCRYPTION_KEY`. Los códigos de recuperación se guardan como hashes con sal por código y pepper (`MFA_RECOVERY_PEPPER`), y se marcan como usados al consumirlos.

Con MFA activo:

- El login pide el código después de validar la contraseña. El desafío caduca en `MFA_CHALLENGE_TTL_MINUTES` y se bloquea tras `MFA_MAX_ATTEMPTS` intentos.
- Los fallos de MFA se cuentan por cuenta de usuario (no solo por IP) y alimentan el mismo bloqueo progresivo que los fallos de login (umbrales derivados de `LOGIN_MAX_FAILURES`).
- Cambiar la contraseña exige un código MFA.
- Descargar o importar respaldos exige un código MFA además de la contraseña actual.
- Regenerar o desactivar MFA exige la contraseña actual y un código MFA.
- Los eventos `MFA_ENABLED`, `MFA_DISABLED`, `MFA_CHALLENGE`, `MFA_FAILED` y `MFA_RECOVERY_REGENERATED` aparecen en la auditoría de acceso.

La rotación de claves del keyring también re-cifra los secretos MFA.

Con `MFA_REQUIRED_FOR_ADMINS=true`, un administrador sin MFA solo puede acceder a `/profile` para configurarlo; el resto de rutas lo redirigen al perfil. Es recomendable activarlo en producción.

Con `MFA_REQUIRED_FOR_SSO_ADMINS=true`, un administrador que inicia sesión por SSO pero no ha configurado MFA local solo puede acceder a `/profile` (además de la gestión de sesiones, el cierre de sesión, el idioma y los endpoints de health) hasta que configure MFA.

## 🔐 SSO OIDC

Un `ADMIN` puede configurar un proveedor OpenID Connect en **Administración → SSO**:

- **Issuer:** URL del emisor OIDC; se descubre en `/.well-known/openid-configuration`.
- **Client ID / Client Secret:** credenciales de la aplicación en el IdP.
- **Redirect URI:** normalmente `https://tu-dominio/auth/oidc/callback`. Si se deja vacío se usa `APP_BASE_URL`.
- **Scopes:** por defecto `openid profile email`.
- **Permitir login local:** mantiene el formulario de contraseña como fallback.
- **Auto-provisionamiento:** crea el usuario si el correo está verificado y no existe localmente.
- **Claim y valor de grupo admin:** promueve a `ADMIN` cuando el claim contiene el valor configurado.

El flujo usa Authorization Code + PKCE (S256), `state` y `nonce`. El `state` se liga a una cookie httpOnly, se guarda como hash y es de un solo uso. Solo se vinculan cuentas o se crean usuarios si el IdP devuelve `email_verified=true`.

Las sesiones iniciadas por SSO se marcan como `authMethod=sso` y no se ven afectadas por `MFA_REQUIRED_FOR_ADMINS`; se asume que el proveedor aplica su propia política de autenticación. El MFA local sigue aplicando al login con contraseña.

Ejemplo para Keycloak:

```text
Issuer:       https://keycloak.example.com/realms/envuelto
Client ID:    envuelto
Redirect URI: https://envuelto.example.com/auth/oidc/callback
```

> Configura `APP_BASE_URL` en producción para que el callback no dependa del header `Host` y añade la misma Redirect URI en el proveedor.

## 🌍 Variables de entorno

| Variable | Descripción | Ejemplo | Actualizado |
| --- | --- | --- | --- |
| `NODE_ENV` | Entorno de ejecución | `development` | |
| `PORT` | Puerto HTTP | `3020` | |
| `APP_BASE_URL` | URL pública absoluta para callbacks de SSO | `https://envuelto.example.com` | |
| `DATABASE_URL` | Ruta del archivo SQLite, relativa a `prisma/schema.prisma` | `file:../data/environment.db` | |
| `SESSION_TTL_DAYS` | Duración de la sesión en días | `7` | |
| `SESSION_COOKIE_NAME` | Nombre de la cookie de sesión | `env_session` | |
| `CSRF_COOKIE_NAME` | Cookie httpOnly de binding para firmar el token CSRF | `env_csrf` | |
| `CSRF_SECRET` | Clave hexadecimal de 64 caracteres dedicada a firmar los tokens CSRF; separada de `MASTER_ENCRYPTION_KEY` | `cambiar-por-clave-csrf-de-64-hex` | |
| `COOKIE_SECURE` | Exige HTTPS para las cookies | `false` en desarrollo ✅ `true` en producción | |
| `TRUST_PROXY` | Confianza en cabeceras del reverse proxy: `false`, número de saltos o lista de IP/CIDR | `false` en local; `1` con un proxy | |
| `RATE_LIMIT_MAX` | Peticiones por IP permitidas por el rate limit global (todas las rutas) | `200` | |
| `RATE_LIMIT_WINDOW_MINUTES` | Ventana del rate limit global, en minutos | `15` | |
| `ALLOW_PRIVATE_INTEGRATION_TARGETS` | Permite conexiones de integraciones a direcciones loopback/privadas/link-local (S3 local/LocalStack, SMTP local). Mantenlo en `false` en producción para bloquear SSRF | `false` | |
| `LOGIN_RATE_LIMIT_MAX` | Intentos de `POST /login` y `POST /login/mfa` permitidos por IP y ventana | `10` | |
| `LOGIN_RATE_LIMIT_WINDOW_MINUTES` | Ventana del rate limit de login, en minutos | `15` | |
| `LOGIN_MAX_FAILURES` | Fallos por IP + correo antes del bloqueo progresivo | `5` | |
| `LOGIN_FAILURE_WINDOW_MINUTES` | Ventana para contar fallos de login, en minutos | `15` | |
| `AUTH_EVENT_RETENTION_DAYS` | Días de retención de `AuthEvent`; `0` desactiva la limpieza | `90` | |
| `AUDIT_LOG_RETENTION_DAYS` | Días de retención de `AuditLog`; `0` desactiva la poda. La verificación de la cadena tolera un prefijo podado | `0` | |
| `MFA_COOKIE_NAME` | Cookie httpOnly del desafío MFA | `env_mfa` | |
| `MFA_CHALLENGE_TTL_MINUTES` | Vigencia del desafío MFA al iniciar sesión | `10` | |
| `MFA_PENDING_TTL_MINUTES` | Vigencia de la configuración MFA pendiente | `15` | |
| `MFA_MAX_ATTEMPTS` | Intentos permitidos en el desafío MFA | `5` | |
| `MFA_REQUIRED_FOR_ADMINS` | Obliga a los administradores a configurar MFA antes de usar la app | `false` | |
| `MFA_REQUIRED_FOR_SSO_ADMINS` | Obliga a los administradores autenticados por SSO a configurar también MFA local | `false` | |
| `MFA_RECOVERY_PEPPER` | Pepper (64 caracteres hex) usado para hashear los códigos de recuperación MFA; obligatorio en producción | `cambiar-por-pepper-de-64-caracteres` | |
| `SSO_COOKIE_NAME` | Cookie httpOnly para el `state` de OIDC | `env_oidc` | |
| `SSO_STATE_TTL_MINUTES` | Vigencia del `state` de OIDC | `10` | |
| `MASTER_ENCRYPTION_KEY` | Clave actual de 64 caracteres hex para cifrar secretos | Obligatoria en `KEY_PROVIDER=local` | ✅ Generar con `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `MASTER_ENCRYPTION_KEY_ID` | Identificador de la clave actual (`keyId` del payload) | `k1` | |
| `MASTER_ENCRYPTION_KEYS` | JSON con claves antiguas solo para descifrar | `{"k0":"<64 hex>"}` | |
| `FINGERPRINT_KEY` | Clave estable para fingerprints; no cambiarla al rotar la de cifrado | Igual a la clave anterior | |
| `KEY_PROVIDER` | Proveedor de clave: `local`, `vault` o `aws-kms` | `local` | |
| `VAULT_ADDR`, `VAULT_TOKEN`, `VAULT_TRANSIT_KEY`, `VAULT_WRAPPED_DEK` | Configuración de Vault Transit | Solo con `KEY_PROVIDER=vault` | |
| `AWS_KMS_KEY_ID`, `AWS_KMS_WRAPPED_DEK`, `AWS_REGION` | Configuración de AWS KMS | Solo con `KEY_PROVIDER=aws-kms` | |
| `BACKUP_MAX_SIZE_MB` | Tamaño máximo del archivo de respaldo que se puede importar (máx. 2048) | `512` | |
| `BACKUP_PASSPHRASE` | Contraseña de los scripts CLI de backup/restore (mín. 12) | Solo CLI, no la usa la web | |
| `SEED_ADMIN_EMAIL` | Correo del administrador del seed | `admin@example.com` | |
| `SEED_ADMIN_PASSWORD` | Contraseña del administrador del seed | No puede ser `ChangeMe123!` | ✅ Eliminar en producción |

### Rotación de claves (keyring)

Los payloads nuevos usan `keyId` (`v2`). La app puede descifrar:

- Payloads `v2` con la clave actual o cualquier clave de `MASTER_ENCRYPTION_KEYS`.
- Payloads `v1` antiguos con la clave actual o las claves del keyring.

Procedimiento recomendado:

1. Genera una clave nueva de 64 hex y un identificador, por ejemplo `2027-06`.
2. Detén la aplicación y actualiza `.env`:

```env
MASTER_ENCRYPTION_KEY_ID=2027-06
MASTER_ENCRYPTION_KEY=<clave-nueva-64-hex>
MASTER_ENCRYPTION_KEYS={"2026-12":"<clave-anterior-64-hex>"}
FINGERPRINT_KEY=<clave-estable-64-hex>
```

`FINGERPRINT_KEY` debe ser la misma que se usaba antes. Si no se define, se usa `MASTER_ENCRYPTION_KEY`; al migrar a KMS/Vault conviene fijarla a la clave anterior para que los fingerprints no cambien.

3. Arranca la aplicación.
4. Comprueba el estado:

```bash
npm run keys:reencrypt -- --dry-run
```

5. Ejecuta el re-cifrado real. El script pide confirmación (escribe `REENCIFRAR`), crea un backup en `backups/`, re-cifra y verifica todo:

```bash
npm run keys:reencrypt
```

6. Revisa **Administración → Claves**, prueba login, variables, integraciones, MFA y SSO.
7. Cuando todo funcione, elimina la clave antigua de `MASTER_ENCRYPTION_KEYS`.

También puedes revisar el estado en **Administración → Claves**, que muestra el proveedor, la clave actual, el keyring y cuántos payloads siguen pendientes.

### KMS / Vault

La DEK puede obtenerse de un proveedor externo al arrancar:

```env
# Vault Transit
KEY_PROVIDER=vault
VAULT_ADDR=https://vault.example.com
VAULT_TOKEN=<token>
VAULT_TRANSIT_KEY=envuelto
VAULT_WRAPPED_DEK=vault:v1:<ciphertext>

# AWS KMS
KEY_PROVIDER=aws-kms
AWS_KMS_KEY_ID=arn:aws:kms:us-east-1:123456789012:key/...
AWS_KMS_WRAPPED_DEK=<ciphertext-base64>
AWS_REGION=us-east-1
```

En ambos casos la DEK se desenvuelve al arrancar y no se muestra en la interfaz. Las claves antiguas siguen en `MASTER_ENCRYPTION_KEYS` para descifrar datos históricos; ejecuta `keys:reencrypt` antes de retirarlas.

### Rotación programada

El re-cifrado puede programarse con cron o un systemd timer **después** de añadir la clave nueva y reiniciar la app:

```cron
0 3 * * 0 cd /opt/envuelto && npm run keys:reencrypt -- --yes >> logs/key-rotation.log 2>&1
```

La generación y el cambio de claves en `.env` deben ser una operación controlada; no se automatiza desde la aplicación para evitar perder acceso si el proceso falla.

### Auditoría de acceso y bloqueo progresivo

Cada login correcto, login fallido y cierre de sesión se guarda en la tabla `AuthEvent` con correo, IP, `user-agent` y `X-Request-Id`. La app reutiliza el `X-Request-Id` entrante solo si tiene un formato seguro; si no, genera uno nuevo y lo devuelve en la respuesta.

El rate limit de `POST /login` se aplica por IP. Además, tras `LOGIN_MAX_FAILURES` fallos para el mismo par IP + correo dentro de la ventana configurada, el login responde `429` con `Retry-After` y un bloqueo progresivo (1, 5 y 15 minutos). Los fallos caducan solos, así que una cuenta nunca queda bloqueada de forma permanente. Un login correcto no borra los eventos de auditoría.

Los administradores pueden revisar los eventos en **Administración → Auditoría**, filtrarlos por tipo, correo, IP y fechas, y exportarlos a CSV. La exportación neutraliza fórmulas y queda registrada en la auditoría. Los eventos más antiguos que `AUTH_EVENT_RETENTION_DAYS` se eliminan al arrancar y cada 24 horas; `0` desactiva esa limpieza.

Detrás de nginx, Traefik o un balanceador, configura `TRUST_PROXY` con el número de saltos o con las IP/CIDR del proxy. No uses `TRUST_PROXY=true`: permitiría falsear `X-Forwarded-For` y saltar el rate limit.

### Protección CSRF

Los formularios envían un token firmado con HMAC-SHA256 y ligado a la sesión actual. El token se acepta solo en el cuerpo del formulario o en la cabecera `X-CSRF-Token`; ya no se acepta en la URL. La cookie `env_csrf` es `httpOnly` y solo guarda el binding anónimo previo al login. Al iniciar y cerrar sesión se rota el binding, por lo que los tokens anteriores dejan de ser válidos.

Los formularios multipart (importar `.env` y analizar respaldos) se validan con un interceptor después de Multer. Solo esas dos rutas pueden diferir la validación; cualquier otra petición multipart se rechaza.

## 🗄️ Base de datos SQLite

La URL `file:../data/environment.db` es relativa a `prisma/schema.prisma`, así que el archivo real vive en:

```text
data/environment.db
```

Prisma 7 usa `prisma.config.ts`, el generador `prisma-client` en modo CommonJS y el adaptador `@prisma/adapter-better-sqlite3`. El cliente generado vive en `src/generated/prisma` y no se versiona: ejecuta `npm run prisma:generate` después de `npm ci` o al cambiar el esquema.

La aplicación crea el directorio si no existe y aplica estos PRAGMAs al conectar:

- `journal_mode = WAL` para permitir lecturas concurrentes durante escrituras.
- `busy_timeout = 5000` para tolerar bloqueos breves.
- `foreign_keys = ON` para mantener la integridad referencial.
- `synchronous = NORMAL`, el ajuste recomendado con WAL (un fsync por checkpoint, no por commit).
- `cache_size = -64000` (64 MiB) y `mmap_size = 268435456` (256 MiB) para reducir la E/S de lectura.

Con WAL pueden aparecer archivos auxiliares `environment.db-wal` y `environment.db-shm`. Forman parte de la base de datos mientras la aplicación está en ejecución.

### Mover la base de datos a otro equipo

1. Detén la aplicación para que WAL se consolide.
2. Copia el directorio `data/` completo.
3. Copia el `.env` con las mismas claves (`MASTER_ENCRYPTION_KEY`, `MASTER_ENCRYPTION_KEY_ID`, `MASTER_ENCRYPTION_KEYS` y `FINGERPRINT_KEY`).
4. Ejecuta `npm run prisma:generate`, `npm run prisma:deploy` y arranca la aplicación.

Las claves no se guardan en la base de datos. Sin el keyring y la `FINGERPRINT_KEY` correctos, los valores cifrados no se pueden descifrar y los fingerprints dejan de coincidir.

### Reiniciar la base de datos

> Esto elimina todos los espacios de trabajo, proyectos, ambientes, variables, usuarios e historial.

Detén la aplicación, elimina los archivos de `data/` y vuelve a preparar la base:

```bash
rm -f data/environment.db data/environment.db-wal data/environment.db-shm
npm run db:setup
```

En PowerShell:

```powershell
Remove-Item data\environment.db* -Force -ErrorAction SilentlyContinue
npm run db:setup
```

## 📦 Scripts disponibles

| Comando | Descripción |
| --- | --- |
| `npm run start:dev` | Servidor de desarrollo con recarga |
| `npm run start:debug` | Servidor de desarrollo con depurador y recarga |
| `npm run build` | Compila la aplicación |
| `npm run start` | Ejecuta la compilación |
| `npm run typecheck` | Comprueba tipos con TypeScript |
| `npm test` | Ejecuta las pruebas |
| `npm run test:watch` | Ejecuta las pruebas en modo watch |
| `npm run bench:load` | Ejecuta el benchmark de carga contra un servidor en marcha y valida presupuestos de latencia |
| `npm run prisma:generate` | Genera Prisma Client en `src/generated/prisma` |
| `npm run prisma:migrate` | Crea y aplica una migración (pide un nombre) y regenera el cliente |
| `npm run prisma:deploy` | Aplica migraciones pendientes |
| `npm run db:setup` | Genera cliente + migraciones + backfills + seed |
| `npm run db:backup` | Crea un backup SQLite cifrado |
| `npm run db:restore -- ruta` | Restaura un backup cifrado o un `.db` antiguo |
| `npm run rotate:master-key` | Rotación legacy de una clave única (bases antiguas) |
| `npm run keys:reencrypt` | Re-cifra con el keyring actual y verifica los valores |
| `npm run prisma:seed` | Crea o actualiza el administrador y el proyecto demo |
| `npm run prisma:catalog-backfill` | Recalcula datos derivados del catálogo |
| `npm run prisma:variables-fingerprint-backfill` | Regenera los fingerprints de variables |

## 💾 Backups y restauración

El backup usa `VACUUM INTO`, por lo que obtiene una copia íntegra y consistente incluso con la aplicación en ejecución y la base en modo WAL. No requiere `sqlite3` ni Docker.

### Respaldos desde la interfaz

Un usuario `ADMIN` puede abrir <http://localhost:3020/admin/backups> para:

- Descargar un respaldo cifrado de la base SQLite.
- Subir un `.envuelto-backup` cifrado (o un `.db` antiguo), revisar su contenido y reemplazar por completo el sistema.

La descarga se hace por `POST` y exige:

- La contraseña actual de la cuenta (o un código MFA válido para cuentas iniciadas por SSO), para re-autenticar la operación.
- Una contraseña de respaldo de al menos 12 caracteres, repetida para evitar errores.

El archivo se cifra con AES-256-GCM y una clave derivada con scrypt. La contraseña del respaldo no se guarda en la base ni en la sesión; sin ella el archivo no se puede recuperar. El respaldo se crea con `VACUUM INTO`, se cifra y el archivo plano temporal se elimina inmediatamente.

La importación valida la cabecera, la integridad, las referencias foráneas, las migraciones, la estructura de tablas, la `MASTER_ENCRYPTION_KEY` y que exista al menos un administrador activo. Si el respaldo está cifrado, se descifra a un temporal con permisos `600` que se elimina al terminar el análisis o la importación. Los `.db` antiguos se aceptan con un aviso de que no están cifrados.

Al confirmar la importación:

- Se reemplazan todos los datos actuales, incluidos usuarios, contraseñas hasheadas, variables cifradas e integraciones.
- Se exige escribir `REEMPLAZAR`, la contraseña actual del administrador (o un código MFA para cuentas SSO) y, si el respaldo está cifrado, la contraseña del respaldo.
- Se guarda automáticamente una copia local de la base anterior como `data/environment.db.before-import-<fecha>` (con la extensión `.envuelto-backup` cuando está cifrada con la misma contraseña del respaldo). En importaciones sin contraseña, la copia queda sin cifrar con permisos `600`.
- Se registra la operación en `data/restore.log` y, si el usuario existe en el respaldo, en la auditoría.
- Se cierran todas las sesiones y se redirige al inicio de sesión.

El archivo subido se guarda temporalmente en `data/backup-imports/` y se elimina al completar la importación o después de 24 horas. El tamaño máximo se controla con `BACKUP_MAX_SIZE_MB`.

> La restauración desde la interfaz solo acepta respaldos de la misma versión de esquema. Para respaldos antiguos, detén la aplicación y usa `npm run db:restore` seguido de `npm run prisma:deploy`.

### Respaldo por consola

Los scripts también generan archivos cifrados. La contraseña se pasa por `BACKUP_PASSPHRASE`:

```bash
BACKUP_PASSPHRASE="una-contraseña-larga" npm run db:backup
```

Los archivos se guardan en `backups/` con un nombre similar a `environment-2026-10-21T14-15-12-279Z.envuelto-backup`. Puedes cambiar el destino con `BACKUP_DIR`:

```bash
BACKUP_DIR=/secure/backups BACKUP_PASSPHRASE="..." npm run db:backup
```

En PowerShell:

```powershell
$env:BACKUP_DIR = "D:\backups\envuelto"
$env:BACKUP_PASSPHRASE = "una-contraseña-larga"
npm run db:backup
```

### Restaurar un backup por consola

1. Detén la aplicación y el contenedor si está en Docker.
2. Restaura el archivo:

```bash
BACKUP_PASSPHRASE="una-contraseña-larga" npm run db:restore -- backups/environment-2026-10-21T14-15-12-279Z.envuelto-backup
```

El script detecta si el archivo está cifrado. También acepta `.db` antiguos sin contraseña, pero muestra un aviso. Conserva la base actual como `data/environment.db.before-restore` y elimina los archivos `-wal` y `-shm` para evitar estados inconsistentes.

3. Vuelve a iniciar la aplicación.

Los backups contienen secretos cifrados y datos personales. Guárdalos con permisos restringidos, conserva la contraseña del respaldo por separado y conserva también la `MASTER_ENCRYPTION_KEY`: sin ambas no se pueden recuperar los secretos.

## 🐳 Docker Compose

El `docker-compose.yml` define el servicio `environment-manager`, publica la aplicación en <http://localhost:3020> (ligada a `127.0.0.1`, así que usa un reverse proxy con TLS para acceso externo) y comparte la base SQLite mediante el bind mount `./data:/app/data`.

### Preparar y arrancar

1. Crea el `.env` y configura `PORT=3020`, `MASTER_ENCRYPTION_KEY` y las credenciales del seed. Para un despliegue en producción define además `NODE_ENV=production`, `COOKIE_SECURE=true`, `TRUST_PROXY`, `CSRF_SECRET` y `MFA_RECOVERY_PEPPER` (ver Seguridad en producción).
2. Prepara la base desde el host (las migraciones no se ejecutan durante el build):

```bash
npm ci
npm run prisma:generate
npm run prisma:deploy
npm run prisma:catalog-backfill
npm run prisma:variables-fingerprint-backfill
npm run prisma:seed
```

En una instalación nueva, `npm run db:setup` hace lo mismo en un solo paso. En una base existente, ejecuta solo `npm run prisma:deploy`; evita el seed si no quieres restablecer la contraseña del administrador con el valor de `SEED_ADMIN_PASSWORD`.

3. Construye y arranca el contenedor:

```bash
docker compose up --build -d
```

El contenedor se llama `envuelto-environment-manager`. El healthcheck consulta `GET /health` cada 30 segundos.

### Recompilar tras cambios

```bash
docker compose up --build -d --force-recreate environment-manager
```

Para ignorar la caché de build:

```bash
docker compose build --no-cache environment-manager
docker compose up -d --force-recreate environment-manager
```

### Logs y estado

```bash
docker compose ps
docker compose logs -f environment-manager
```

También puedes consultar el contenedor directamente:

```bash
docker logs -f envuelto-environment-manager
```

### Puerto 3020 ocupado

Si Docker muestra `bind: address already in use`, identifica el proceso:

```bash
# Linux
sudo ss -ltnp | grep ':3020'
docker ps --filter publish=3020
```

```powershell
# Windows
Get-NetTCPConnection -LocalPort 3020
```

Detén únicamente la instancia anterior de ENVuelto y vuelve a ejecutar `docker compose up --build -d --force-recreate environment-manager`.

### Notas sobre el bind mount

- El contenedor escribe en `./data`; en Linux, si los archivos quedan propiedad de `root`, ajusta el propietario para poder ejecutar backups y migraciones desde el host.
- Ejecuta **una sola instancia** de la aplicación sobre el archivo SQLite. No escales réplicas compartiendo la misma base.
- El healthcheck del compose asume `PORT=3020`. Si cambias el puerto en `.env`, actualiza también `ports` y el healthcheck en `docker-compose.yml`.

## 📦 Migraciones

Las migraciones SQLite están en `prisma/migrations`. La inicial es `20261021141324_init`; las más recientes incorporan los ambientes protegidos (`20261218170000_environment_is_protected`), la sal de los códigos de recuperación MFA, la cadena de hashes de la auditoría y su índice `createdAt`. Las migraciones antiguas de PostgreSQL se conservaron en `prisma/legacy-postgresql/migrations` únicamente como referencia histórica; **no se aplican** con Prisma.

Para crear una migración nueva en desarrollo (Prisma pide un nombre y el cliente se regenera):

```bash
npm run prisma:migrate
```

Para pasar el nombre de forma no interactiva, llama directamente a Prisma y regenera después:

```bash
npx prisma migrate dev --name descripcion_del_cambio
npm run prisma:generate
```

Para aplicar migraciones en un entorno desplegado:

```bash
npm run prisma:deploy
```

Aplica las migraciones antes de arrancar una versión nueva de la aplicación.

## 📊 Reporte de variables con valores repetidos

Disponible para usuarios `ADMIN` desde la página de proyectos o directamente en:

```text
/reports/duplicate-variables
```

Permite seleccionar un espacio de trabajo y cualquiera de los ambientes configurados (`develop`, `staging`, `production`, `pre-production`, etc.), además de buscar por nombre de proyecto, slug o variable. Agrupa variables con el mismo valor en al menos dos proyectos y nombres distintos. La pantalla y el CSV no muestran valores, valores enmascarados ni fingerprints.

### Backfill de fingerprints

Las variables existentes deben tener `valueFingerprint` para que el reporte sea completo. Tras actualizar una base antigua:

```bash
npm run prisma:deploy
npm run prisma:variables-fingerprint-backfill
npm run prisma:generate
npm run build
```

El backfill descifra cada valor solo en memoria para calcular un HMAC con `FINGERPRINT_KEY` (o `MASTER_ENCRYPTION_KEY` si no se define); no imprime ni persiste valores planos. Las variables nuevas, editadas, importadas, transferidas, propagadas desde catálogo o restauradas mantienen su fingerprint automáticamente.

No cambies `FINGERPRINT_KEY`: los fingerprints deben permanecer estables. Para rotar la clave de cifrado usa el keyring y `npm run keys:reencrypt`.

## 🔌 Integraciones

Se configuran desde `/admin/integrations` con un usuario `ADMIN`. Las credenciales y configuraciones se cifran antes de guardarse, y se pueden crear **varias instancias del mismo tipo**.

### Tipos implementados

| Tipo | Uso | Configuración principal |
| --- | --- | --- |
| **S3 / S3-compatible** | Entrega archivos `.env` | `region`, `bucket`, `prefix`, credenciales opcionales, `endpoint` para MinIO/LocalStack |
| **Google Drive** | Entrega archivos `.env` | `mode` (`service_account` u `oauth`), `folderId` y credenciales OAuth |
| **SMTP** | Entrega archivos `.env` por email | `host`, `port`, `secure`, `user`, `password`, `from` |
| **Webhook** | Notificaciones de eventos | `url`, `secret` HMAC opcional, `events`, `timeoutMs` |
| **Slack** | Notificaciones en Slack | `webhookUrl`, `events`, `channel` opcional |
| **Microsoft Teams** | Notificaciones en Teams | `webhookUrl`, `events` |

### Destinos por proyecto y ambiente

S3 y Google Drive admiten destinos con alcance:

- `GLOBAL`: configuración por defecto.
- `PROJECT`: configuración específica de un proyecto.
- `ENVIRONMENT`: configuración específica de un ambiente.

La prioridad es `ENVIRONMENT > PROJECT > GLOBAL`. Los destinos se administran desde `/admin/integrations/:id/targets`. Ejemplos:

```json
{"prefix":"envuelto/mi-proyecto/develop"}
{"folderId":"google-drive-folder-id"}
```

Si no se define un destino específico, se usa la configuración principal de la integración.

### Notificaciones

Webhook, Slack y Teams envían eventos del sistema sin incluir valores de variables:

- `change_request.created`
- `change_request.approved`
- `change_request.rejected`
- `change_request.applied`

El webhook genérico puede firmar el payload con HMAC mediante `secret`. Los eventos se configuran en el campo `events`.

### Ejemplos de configuración

#### S3

```json
{"region":"us-east-1","bucket":"private-env-files","prefix":"environment-files"}
```

Para LocalStack u otro S3 compatible:

```json
{
  "region": "us-east-1",
  "bucket": "envuelto-env",
  "prefix": "environment-files",
  "endpoint": "http://localhost:4566",
  "forcePathStyle": true,
  "accessKeyId": "test",
  "secretAccessKey": "test",
  "serverSideEncryption": false
}
```

#### Google Drive

```json
{"mode":"service_account","folderId":"<folder-id>","serviceAccountJson":{"client_email":"<service-account-email>","private_key":"<private-key>"}}
```

```json
{"mode":"oauth","folderId":"<folder-id>","clientId":"<client-id>","clientSecret":"<client-secret>","redirectUri":"https://<host>/admin/integrations/google-drive/oauth/callback"}
```

#### SMTP

```json
{"host":"smtp.example.com","port":587,"secure":false,"user":"<user>","password":"<password>","from":"environment@example.com"}
```

#### Webhook genérico

```json
{"url":"https://example.com/hooks/envuelto","secret":"<hmac-secret>","events":["change_request.created","change_request.applied"],"timeoutMs":5000}
```

#### Slack

```json
{"webhookUrl":"https://hooks.slack.com/services/...","events":["change_request.created","change_request.applied"],"channel":"#envuelto"}
```

#### Microsoft Teams

```json
{"webhookUrl":"https://outlook.office.com/webhook/...","events":["change_request.created","change_request.applied"]}
```

> Los tipos de integración adicionales (SFTP, WebDAV, Vault, AWS Secrets Manager/SSM, GitHub Actions, GitLab CI)
> están planificados en `docs/integrations-multi-provider-plan.md`, pero no implementados en la interfaz.
> OIDC/SSO y MFA, también mencionados en ese plan, ya están disponibles desde **Administración → SSO**
> y **Mi perfil**.

## 🔒 Seguridad en producción

### Variables de entorno obligatorias

Las siguientes variables son **obligatorias** cuando `NODE_ENV=production`; la aplicación se niega a arrancar si faltan o son inseguras:

| Variable | Requisito |
|----------|-------------|
| `NODE_ENV` | Debe ser `production` |
| `COOKIE_SECURE` | Debe ser `true` |
| `TRUST_PROXY` | Debe indicar los saltos o IP/CIDR reales del proxy; nunca `true` |
| `CSRF_SECRET` | 64 caracteres hexadecimales; clave dedicada a firmar los tokens CSRF |
| `MFA_RECOVERY_PEPPER` | 64 caracteres hexadecimales; pepper para hashear los códigos de recuperación MFA |
| `MASTER_ENCRYPTION_KEY` | No puede ser la clave de ejemplo |
| `FINGERPRINT_KEY` | No puede ser la clave de ejemplo |
| `SEED_ADMIN_PASSWORD` | No puede ser la contraseña de ejemplo |

### Checklist de seguridad

- ✅ Usa `NODE_ENV=production`, `COOKIE_SECURE=true` y HTTPS detrás de un reverse proxy.
- ✅ Configura `TRUST_PROXY` con los saltos o IP/CIDR reales del proxy; nunca `true`. Obligatorio en producción.
- ✅ Mantén `RATE_LIMIT_MAX`, `LOGIN_RATE_LIMIT_MAX` y `LOGIN_MAX_FAILURES` en valores razonables y revisa `AuthEvent` ante picos de fallos.
- ✅ Cambia `MASTER_ENCRYPTION_KEY`, `MASTER_ENCRYPTION_KEY_ID`, `FINGERPRINT_KEY`, `CSRF_SECRET`, `MFA_RECOVERY_PEPPER`, `SEED_ADMIN_PASSWORD` y cualquier credencial de integración.
- ✅ Rota claves con el keyring y `npm run keys:reencrypt`; mantén `FINGERPRINT_KEY` estable y revisa **Administración → Claves**.
- ✅ Restringe permisos del archivo y del directorio de la base:

```bash
chmod 700 data
chmod 600 data/environment.db
```

- ✅ Mantén los backups fuera del repositorio y con permisos restringidos. Respalda el directorio `data/` completo (incluidos `-wal` y `-shm` cuando WAL está activo).
- ✅ Ejecuta `npm run prisma:deploy` antes de arrancar una versión nueva.
- ✅ Ejecuta una sola instancia sobre el archivo SQLite; para alta disponibilidad o múltiples réplicas se necesitaría migrar a un motor cliente-servidor.
- ✅ Revisa permisos del bucket S3 y de la carpeta/Shared Drive de Google.
- ✅ No desactives CSRF, Helmet ni rate limiting.
- ✅ Los tokens CSRF están firmados con un `CSRF_SECRET` dedicado, ligados a la sesión y nunca viajan en la URL.
- ✅ Los respaldos descargables se cifran con AES-256-GCM y una contraseña independiente.
- ✅ Activa MFA TOTP en las cuentas administradoras y guarda los códigos de recuperación fuera del servidor.
- ✅ Usa SSO OIDC con PKCE, `state` ligado al navegador y `email_verified`; conserva el login local como fallback.
- ✅ No ejecutes `npm audit fix --force` automáticamente en producción; revisa las actualizaciones de Prisma y dependencias.
- ✅ `npm audit --omit=dev` queda en 0 vulnerabilidades. El audit completo mantiene 19 moderadas de tooling (`@nestjs/cli`/Jest coverage) que se resuelven al migrar a Nest 12.

### Ambientes protegidos

Los ambientes se pueden marcar como **protegidos** (`isProtected = true`). Por defecto, `production` está protegido. Los editores no pueden leer ni modificar variables, versiones, importaciones, operaciones masivas ni solicitudes de cambio en ambientes protegidos. Solo los usuarios `ADMIN` pueden crear, editar o eliminar ambientes y gestionar solicitudes de cambio en ambientes protegidos.

### Gestión de sesiones

- Los usuarios pueden ver y revocar sus sesiones activas en `/auth/sessions`.
- Cambiar la contraseña revoca las demás sesiones del usuario; cambiar el rol de un usuario o desactivar la cuenta revoca todas sus sesiones.
- Las sesiones expiran por inactividad (`SESSION_TTL_DAYS`).
- A los administradores autenticados por SSO se les puede exigir configurar MFA local (`MFA_REQUIRED_FOR_SSO_ADMINS`).

### Integridad de la cadena de auditoría

Cada registro de auditoría está encadenado criptográficamente (`previousHash`/`chainHash`) para detectar manipulaciones. Verifica la integridad de la cadena con `GET /admin/audit/verify-chain` (respuesta JSON). Los registros más antiguos que `AUDIT_LOG_RETENTION_DAYS` se podan, y la verificación de la cadena tolera el prefijo podado.

## 🔧 Solución de problemas

### `database is locked` o `SQLITE_BUSY`

Suele indicar más de una instancia escribiendo en el mismo archivo. Detén procesos duplicados, contenedores huérfanos o servidores de desarrollo antiguos. La aplicación ya configura `busy_timeout = 5000`.

### La aplicación no encuentra las tablas

Aplica las migraciones:

```bash
npm run prisma:deploy
```

### Error con `MASTER_ENCRYPTION_KEY` o el keyring

La clave actual debe tener exactamente 64 caracteres hexadecimales (32 bytes). Si un payload usa un `keyId` desconocido, añade esa clave a `MASTER_ENCRYPTION_KEYS` antes de arrancar. Para migrar valores antiguos a la clave actual ejecuta `npm run keys:reencrypt -- --dry-run` y después `npm run keys:reencrypt`. No cambies `FINGERPRINT_KEY` durante la rotación.

### Prisma Client no encontrado

Prisma 7 ya no genera el cliente en `node_modules/@prisma/client`. Ejecuta:

```bash
npm run prisma:generate
```

Si el error aparece al arrancar o al compilar, confirma que existe `src/generated/prisma/client.ts` y que `prisma.config.ts` está en la raíz del proyecto.

### El contenedor no responde en 3020

Comprueba que `PORT=3020` en `.env`, que el puerto no esté ocupado y que el healthcheck devuelva `{"status":"ok","database":"sqlite"}`:

```bash
curl http://localhost:3020/health
```

### Necesito recuperar una base dañada

Detén la aplicación y restaura el backup más reciente:

```bash
npm run db:restore -- backups/<archivo>.db
```

### `chmod` no funciona en Windows

Usa comandos de PowerShell como se muestran en las secciones de scripts.

## 📂 Estructura del proyecto

```text
prisma/
  schema.prisma
  migrations/                 Migraciones SQLite
  legacy-postgresql/          Migraciones PostgreSQL archivadas
  seed.ts
src/                          Módulos NestJS
views/                        Plantillas Handlebars
public/                       CSS, JavaScript e iconos
scripts/                      Backup y restauración SQLite y rotación de claves
bench/                        Benchmark de carga (autocannon)
docs/locale/                  Diccionarios i18n cargados en runtime
data/                         Base SQLite (ignorada por Git)
backups/                      Backups (ignorado por Git)
LICENSE                       Licencia MIT
```

## 📜 Licencia

Este proyecto se distribuye bajo la **licencia MIT**. Consulta [LICENSE](LICENSE) para el texto completo.

Copyright (c) 2026 Eduardo Hernandez.