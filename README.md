<p align="center">
  <img src="public/github-cover.jpg" alt="ENVuelto · Environment Manager" width="880">
</p>

# ENVuelto · Environment Manager

Administrador server-rendered de espacios de trabajo, proyectos, ambientes y variables de entorno cifradas.

La aplicación usa **SQLite en un único archivo**, por lo que toda la base de datos viaja con el proyecto y no necesita un servidor PostgreSQL externo.

Repositorio: [github.com/eduardorha/envuelto](https://github.com/eduardorha/envuelto) · Licencia: [MIT](LICENSE).

## Características principales

- Espacios de trabajo que agrupan proyectos.
- Ambientes configurables por proyecto: `develop`, `staging` y `production` por defecto, más ambientes propios como `pre-production`.
- Variables cifradas en reposo; los valores nunca se muestran en los listados.
- Catálogo de variables canónicas, reglas y valores por ambiente.
- Historial de versiones restaurable y auditoría de operaciones.
- Importación, descarga y copia al portapapeles de archivos `.env`.
- Operaciones masivas con previsualización.
- Solicitudes de cambio con flujo de aprobación.
- Etiquetas por proyecto, microservicios e integraciones S3, Google Drive y SMTP.
- Eliminación de proyectos y espacios de trabajo con confirmación y borrado en cascada.
- Perfil de usuario con cambio de contraseña y cierre de las demás sesiones.
- Respaldo completo descargable y restauración desde la interfaz de administración.
- Interfaz responsive con modo claro/oscuro y navegación persistente entre ambientes.

## Stack

- Node.js 22+
- NestJS 11
- Prisma 6 + SQLite
- Handlebars (server-side rendering)

## Inicio rápido

Clona el repositorio si todavía no lo tienes:

```bash
git clone git@github.com:eduardorha/envuelto.git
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

Genera una `MASTER_ENCRYPTION_KEY` nueva (64 caracteres hexadecimales) y cambia `SEED_ADMIN_PASSWORD`.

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

Con `.env.example`:

- Usuario: `admin@example.com`
- Contraseña: `ChangeMe123!`

Cambia estas credenciales antes de usar la aplicación fuera de desarrollo.

## Espacios de trabajo, proyectos y ambientes

La jerarquía de la aplicación es:

```text
Espacio de trabajo (Personal)
└── Proyecto (ENVuelto)
    └── Ambiente (develop, staging, production, pre-production…)
        └── Variables
```

- Un **espacio de trabajo** agrupa proyectos por contexto: personal, trabajo, clientes, etc.
- Cada **proyecto** pertenece a un espacio y se puede mover entre espacios desde **Configurar proyecto**.
- Cada proyecto nace con `develop`, `staging` y `production`. Desde la página del proyecto puedes crear ambientes adicionales con el identificador y la etiqueta que quieras (por ejemplo `pre-production`).
- El identificador del ambiente se usa en URLs y reglas del catálogo; la etiqueta es solo para mostrar. Los ambientes se ordenan por su posición y las transferencias rápidas avanzan al siguiente ambiente.
- Un ambiente solo se puede eliminar si no tiene variables y si el proyecto conserva al menos otro ambiente.
- La comparación de variables usa los dos primeros ambientes del proyecto según su posición.
- **Eliminar un proyecto** borra también sus ambientes, variables, historial de versiones, microservicios, etiquetas, miembros, importaciones y solicitudes de cambio.
- **Eliminar un espacio de trabajo** borra en cascada todos sus proyectos y los datos asociados.

Los proyectos que ya existían antes de esta jerarquía se asignan automáticamente al espacio **General** durante la migración.

### Eliminación y advertencias

Las acciones de borrado están disponibles únicamente para usuarios `ADMIN`:

- **Proyecto:** desde `Configurar proyecto` → `Eliminar proyecto`. La pantalla muestra cuántos ambientes, variables y microservicios se perderán.
- **Espacio de trabajo:** desde la página del espacio → `Eliminar espacio de trabajo`. La pantalla muestra cuántos proyectos, ambientes y variables se perderán.

Ambas acciones piden confirmación explícita, indican que no se pueden deshacer y dejan un registro `PROJECT_DELETED` o `WORKSPACE_DELETED` en la auditoría.

## Perfil y cambio de contraseña

Cada usuario autenticado puede abrir su perfil desde la tarjeta de usuario de la barra lateral o directamente en <http://localhost:3020/profile>.

El formulario `POST /profile/password` exige:

- La contraseña actual para confirmar la identidad.
- Una nueva contraseña de entre 8 y 128 caracteres.
- Una confirmación que coincida exactamente.
- Que la nueva contraseña sea diferente de la actual.

La contraseña se guarda como hash Argon2id. Al actualizarla:

- Se cierran las demás sesiones activas del usuario; la sesión actual se mantiene abierta.
- Se registra el evento `PASSWORD_CHANGED` en la auditoría.
- Se muestra una confirmación al volver a `/profile`.

El perfil también muestra el correo, rol, estado y fechas de la cuenta. No permite cambiar el correo ni el rol del usuario.

## Variables de entorno

| Variable | Descripción | Ejemplo |
| --- | --- | --- |
| `NODE_ENV` | Entorno de ejecución | `development` |
| `PORT` | Puerto HTTP | `3020` |
| `DATABASE_URL` | Ruta del archivo SQLite, relativa a `prisma/schema.prisma` | `file:../data/environment.db` |
| `SESSION_TTL_DAYS` | Duración de la sesión en días | `7` |
| `SESSION_COOKIE_NAME` | Nombre de la cookie de sesión | `env_session` |
| `CSRF_COOKIE_NAME` | Nombre de la cookie CSRF | `env_csrf` |
| `COOKIE_SECURE` | Exige HTTPS para las cookies | `false` en desarrollo |
| `MASTER_ENCRYPTION_KEY` | Clave de 64 caracteres hex para cifrar secretos | Obligatoria |
| `BACKUP_MAX_SIZE_MB` | Tamaño máximo del archivo `.db` que se puede importar (máx. 2048) | `512` |
| `SEED_ADMIN_EMAIL` | Correo del administrador del seed | `admin@example.com` |
| `SEED_ADMIN_PASSWORD` | Contraseña del administrador del seed | Cambiar |

## Base de datos SQLite

La URL `file:../data/environment.db` es relativa a `prisma/schema.prisma`, así que el archivo real vive en:

```text
data/environment.db
```

La aplicación crea el directorio si no existe y aplica estos PRAGMAs al conectar:

- `journal_mode = WAL` para permitir lecturas concurrentes durante escrituras.
- `busy_timeout = 5000` para tolerar bloqueos breves.
- `foreign_keys = ON` para mantener la integridad referencial.

Con WAL pueden aparecer archivos auxiliares `environment.db-wal` y `environment.db-shm`. Forman parte de la base de datos mientras la aplicación está en ejecución.

### Mover la base de datos a otro equipo

1. Detén la aplicación para que WAL se consolide.
2. Copia el directorio `data/` completo.
3. Copia el `.env` con la misma `MASTER_ENCRYPTION_KEY`.
4. Ejecuta `npm run prisma:deploy` y arranca la aplicación.

La `MASTER_ENCRYPTION_KEY` no se guarda en la base de datos. Sin la misma clave, los valores cifrados no se pueden descifrar.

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

## Scripts disponibles

| Comando | Descripción |
| --- | --- |
| `npm run start:dev` | Servidor de desarrollo con recarga |
| `npm run build` | Compila la aplicación |
| `npm run start` | Ejecuta la compilación |
| `npm run typecheck` | Comprueba tipos con TypeScript |
| `npm test` | Ejecuta las pruebas |
| `npm run prisma:generate` | Genera Prisma Client |
| `npm run prisma:migrate -- --name nombre` | Crea y aplica una migración en desarrollo |
| `npm run prisma:deploy` | Aplica migraciones pendientes |
| `npm run db:setup` | Migraciones + backfills + seed |
| `npm run db:backup` | Crea un backup consistente de SQLite |
| `npm run db:restore -- ruta.db` | Restaura un backup |
| `npm run prisma:seed` | Crea o actualiza el administrador y el proyecto demo |
| `npm run prisma:catalog-backfill` | Recalcula datos derivados del catálogo |
| `npm run prisma:variables-fingerprint-backfill` | Regenera los fingerprints de variables |

## Backups y restauración

El backup usa `VACUUM INTO`, por lo que obtiene una copia íntegra y consistente incluso con la aplicación en ejecución y la base en modo WAL. No requiere `sqlite3` ni Docker.

### Respaldos desde la interfaz

Un usuario `ADMIN` puede abrir <http://localhost:3020/admin/backups> para:

- Descargar un respaldo completo de la base SQLite en cualquier momento.
- Subir un respaldo `.db`, revisar su contenido y reemplazar por completo el sistema.

La importación valida la cabecera SQLite, la integridad del archivo, las referencias foráneas, las migraciones, la estructura de tablas, la `MASTER_ENCRYPTION_KEY` y que exista al menos un administrador activo. Solo se aplica si todas las comprobaciones pasan.

Al confirmar la importación:

- Se reemplazan todos los datos actuales, incluidos usuarios, contraseñas hasheadas, variables cifradas e integraciones.
- Se exige escribir `REEMPLAZAR` y la contraseña actual del administrador.
- Se guarda automáticamente una copia de la base anterior como `data/environment.db.before-import-<fecha>`.
- Se registra la operación en `data/restore.log` y, si el usuario existe en el respaldo, en la auditoría.
- Se cierran todas las sesiones y se redirige al inicio de sesión.

El archivo subido se guarda temporalmente en `data/backup-imports/` y se elimina al completar la importación o después de 24 horas. El tamaño máximo se controla con `BACKUP_MAX_SIZE_MB`.

> La restauración desde la interfaz solo acepta respaldos de la misma versión de esquema. Para respaldos antiguos, detén la aplicación y usa `npm run db:restore` seguido de `npm run prisma:deploy`.

### Respaldo por consola

```bash
npm run db:backup
```

Los archivos se guardan en `backups/` con un nombre similar a `environment-2026-10-21T14-15-12-279Z.db`. Puedes cambiar el destino con `BACKUP_DIR`:

```bash
BACKUP_DIR=/secure/backups npm run db:backup
```

En PowerShell:

```powershell
$env:BACKUP_DIR = "D:\backups\envuelto"
npm run db:backup
```

### Restaurar un backup por consola

1. Detén la aplicación y el contenedor si está en Docker.
2. Restaura el archivo:

```bash
npm run db:restore -- backups/environment-2026-10-21T14-15-12-279Z.db
```

El script conserva la base actual como `data/environment.db.before-restore` y elimina los archivos `-wal` y `-shm` para evitar estados inconsistentes.

3. Vuelve a iniciar la aplicación.

Los backups contienen secretos cifrados. Guárdalos con permisos restringidos y conserva la `MASTER_ENCRYPTION_KEY` por separado.

## Docker Compose

El `docker-compose.yml` define el servicio `environment-manager`, publica la aplicación en <http://localhost:3020> y comparte la base SQLite mediante el bind mount `./data:/app/data`.

### Preparar y arrancar

1. Crea el `.env` y configura `PORT=3020`, `MASTER_ENCRYPTION_KEY` y las credenciales del seed.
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
- Ejecuta **una sola instancia** de la aplicación sobre el mismo archivo SQLite. No escales réplicas compartiendo la misma base.
- El healthcheck del compose asume `PORT=3020`. Si cambias el puerto en `.env`, actualiza también `ports` y el healthcheck en `docker-compose.yml`.

## Migraciones

Las migraciones SQLite están en `prisma/migrations`. La inicial es `20261021141324_init` y la más reciente incorpora espacios de trabajo y ambientes configurables. Las migraciones antiguas de PostgreSQL se conservaron en `prisma/legacy-postgresql/migrations` únicamente como referencia histórica; **no se aplican** con Prisma.

Para crear una migración nueva en desarrollo:

```bash
npm run prisma:migrate -- --name descripcion_del_cambio
```

Para aplicar migraciones en un entorno desplegado:

```bash
npm run prisma:deploy
```

Aplica las migraciones antes de arrancar una versión nueva de la aplicación.

## Reporte ADMIN de variables con valores repetidos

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

El backfill descifra cada valor solo en memoria para calcular un HMAC con `MASTER_ENCRYPTION_KEY`; no imprime ni persiste valores planos. Las variables nuevas, editadas, importadas, transferidas, propagadas desde catálogo o restauradas mantienen su fingerprint automáticamente.

No cambies `MASTER_ENCRYPTION_KEY` sin planificar la re-cifrado de los valores y un nuevo backfill de fingerprints.

## Integraciones

Las integraciones se configuran desde `/admin/integrations` con un usuario `ADMIN`. La configuración se envía como JSON y se cifra antes de almacenarse en `IntegrationConfig`.

Ejemplos:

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

Crea el bucket antes de probar la integración:

```bash
docker exec localstack_main awslocal s3 mb s3://envuelto-env
```

Si la aplicación corre dentro de Docker, cambia el endpoint a `http://host.docker.internal:4566`. La integración usa path-style automáticamente cuando se define `endpoint`, pero puedes dejarlo explícito con `forcePathStyle`.

```json
{"mode":"service_account","folderId":"<folder-id>","serviceAccountJson":{"client_email":"<service-account-email>","private_key":"<private-key>"}}
```

```json
{"mode":"oauth","folderId":"<folder-id>","clientId":"<client-id>","clientSecret":"<client-secret>","redirectUri":"https://<host>/admin/integrations/google-drive/oauth/callback"}
```

```json
{"host":"smtp.example.com","port":587,"secure":false,"user":"<user>","password":"<password>","from":"environment@example.com"}
```

No guardes estos valores en Git ni los incluyas en logs. La entrega por email, S3 y Drive debe tratarse como una operación sobre secretos.

## Seguridad en producción

- Usa `NODE_ENV=production`, `COOKIE_SECURE=true` y HTTPS detrás de un reverse proxy.
- Cambia `MASTER_ENCRYPTION_KEY`, `SEED_ADMIN_PASSWORD` y cualquier credencial de integración.
- Restringe permisos del archivo y del directorio de la base:

```bash
chmod 700 data
chmod 600 data/environment.db
```

- Mantén los backups fuera del repositorio y con permisos restringidos.
- Ejecuta `npm run prisma:deploy` antes de arrancar una versión nueva.
- Ejecuta una sola instancia sobre el archivo SQLite; para alta disponibilidad o múltiples réplicas se necesitaría migrar a un motor cliente-servidor.
- Revisa permisos del bucket S3 y de la carpeta/Shared Drive de Google.
- No desactives CSRF, Helmet ni rate limiting.
- No ejecutes `npm audit fix --force` automáticamente en producción; revisa los upgrades de Prisma y dependencias.

## Solución de problemas

### `database is locked` o `SQLITE_BUSY`

Suele indicar más de una instancia escribiendo en el mismo archivo. Detén procesos duplicados, contenedores huérfanos o servidores de desarrollo antiguos. La aplicación ya configura `busy_timeout = 5000`.

### La aplicación no encuentra las tablas

Aplica las migraciones:

```bash
npm run prisma:deploy
```

### Error con `MASTER_ENCRYPTION_KEY`

Debe tener exactamente 64 caracteres hexadecimales (32 bytes). No la cambies en una base con datos sin planificar la re-cifrado.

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

## Estructura del proyecto

```text
prisma/
  schema.prisma
  migrations/                 Migraciones SQLite
  legacy-postgresql/          Migraciones PostgreSQL archivadas
  seed.ts
src/                          Módulos NestJS
views/                        Plantillas Handlebars
public/                       CSS, JavaScript e iconos
scripts/                      Backup y restauración SQLite
data/                         Base SQLite (ignorada por Git)
backups/                      Backups (ignorado por Git)
LICENSE                       Licencia MIT
```

## Licencia

Este proyecto se distribuye bajo la **licencia MIT**. Consulta [LICENSE](LICENSE) para el texto completo.

Copyright (c) 2026 Eduardo Hernandez.
