# Plan de implementación — Administrador de variables de entorno

**Estado:** Plan aprobado para iniciar implementación  
**Workspace:** `/home/gtedesarrollo/Projects/envuelto/pos/apps/env`  
**Fecha de la sesión:** 2026-09-28  
**Stack principal:** NestJS, Prisma, PostgreSQL, Handlebars, Docker Compose

---

## 1. Resumen ejecutivo

Se construirá una aplicación web server-rendered con NestJS para centralizar y administrar las variables de entorno de múltiples proyectos, separadas por los ambientes `develop`, `staging` y `production`.

La aplicación permitirá crear proyectos, administrar sus variables, importar archivos `.env`, modificar valores, consultar y restaurar versiones, generar archivos `.env` y entregar esos archivos mediante descarga, Amazon S3, Google Drive o correo electrónico SMTP.

Los valores sensibles se cifrarán antes de guardarse en PostgreSQL. La aplicación tendrá autenticación por correo y contraseña, sesiones basadas en cookies, roles globales de administrador y usuario, asignación de usuarios por proyecto, auditoría y versionado restaurable.

La aplicación usará la base de datos `environment` del contenedor PostgreSQL existente `envuelto-postgres` y se preparará para ejecutarse mediante Docker Compose.

---

## 2. Contexto completo de la sesión

### 2.1 Solicitud original

Se solicitó un plan de implementación para una aplicación web con NestJS, Prisma y PostgreSQL que permita administrar variables de entorno de varios proyectos y ambientes.

Requisitos originales:

- Administrar variables de entorno de varios proyectos.
- Controlar, agregar y modificar variables.
- Separar las variables por proyecto y por ambiente:
  - `staging`
  - `develop`
  - `production`
- Generar un archivo tipo `.env` de un proyecto en un ambiente específico.
- Subir el archivo generado a un bucket S3.
- Subir el archivo generado a una carpeta de Google Drive.
- Enviar por correo el contenido de las variables y sus valores a una dirección específica.
- Utilizar el servidor PostgreSQL del contenedor `envuelto-postgres`.
- Utilizar una base de datos llamada `environment`.

### 2.2 Respuestas de requisitos

#### Seguridad, autenticación y alcance inicial

- Autenticación: correo y contraseña.
- Seguridad de valores: solución personalizada, definida posteriormente como cifrado con una clave maestra de la aplicación.
- Alcance: versión completa, no solamente MVP.

#### Integraciones

- Correo: SMTP.
- Google Drive: se solicitó soportar cuenta de servicio y OAuth.
- S3: forma parte del alcance completo; la configuración concreta de bucket y prefijo se deja parametrizable.

#### Permisos e historial

- Roles globales:
  - Administrador.
  - Usuario estándar.
- El acceso de los usuarios estándar se limita a proyectos asignados.
- Cada modificación debe generar una versión restaurable.
- Se debe registrar quién realizó cada modificación y cuándo.
- No se definieron permisos diferentes por ambiente para la primera versión; el modelo debe quedar preparado para ampliarlo en el futuro.

#### Variables e importación

- Modelo inicial de clave y valor simples.
- No se permiten claves duplicadas dentro del mismo proyecto y ambiente.
- Se debe poder importar un archivo `.env` existente.

#### Interfaz e infraestructura

- La interfaz será server-rendered dentro de NestJS.
- Se recomienda Handlebars como motor de vistas.
- La autenticación utilizará sesiones y cookies.
- Las contraseñas se protegerán con Argon2id, con bcrypt como alternativa aceptable.
- La aplicación se ejecutará mediante Docker Compose junto al contenedor `envuelto-postgres`.

### 2.3 Estado del workspace al iniciar

Se inspeccionó de forma no destructiva el directorio:

```text
/home/gtedesarrollo/Projects/envuelto/pos/apps/env
```

No se encontraron archivos existentes. Por ese motivo, este plan parte de una aplicación nueva y no depende de una arquitectura previa.

---

## 3. Requisitos funcionales consolidados

### 3.1 Usuarios y autenticación

- Login mediante correo y contraseña.
- Logout.
- Contraseñas hasheadas con Argon2id.
- Sesiones persistidas y expirables.
- Roles globales `ADMIN` y `USER`.
- Activación y desactivación de usuarios.
- Un administrador puede gestionar usuarios y proyectos.
- Un usuario estándar solo puede acceder a proyectos asignados.

### 3.2 Proyectos

- Crear proyectos.
- Editar nombre, slug y descripción.
- Eliminar o desactivar proyectos según la política definida.
- Asignar usuarios a proyectos.
- Quitar usuarios de proyectos.
- Crear automáticamente los ambientes `develop`, `staging` y `production` al crear un proyecto.

### 3.3 Ambientes

Cada proyecto debe contar con:

- `develop`
- `staging`
- `production`

La aplicación utilizará un enum interno equivalente a:

```text
DEVELOP
STAGING
PRODUCTION
```

### 3.4 Variables

- Crear variables.
- Editar variables.
- Eliminar variables.
- Ver el nombre de la variable y su valor oculto por defecto.
- Mostrar temporalmente un valor mediante una acción explícita y autorizada.
- Validar el nombre de la variable.
- Impedir duplicados por ambiente.
- Cifrar los valores antes de persistirlos.

Formato recomendado para las claves:

```regex
^[A-Za-z_][A-Za-z0-9_]*$
```

Ejemplos válidos:

```text
APP_PORT
DATABASE_URL
REDIS_HOST
```

### 3.5 Importación de `.env`

- Cargar un archivo `.env`.
- Analizar comentarios, espacios, valores entre comillas y líneas `export`.
- Detectar claves inválidas.
- Detectar claves duplicadas en el archivo.
- Mostrar una previsualización antes de persistir:
  - Variables nuevas.
  - Variables modificadas.
  - Variables sin cambios.
  - Líneas inválidas.
- Confirmar o cancelar la importación.
- Crear una versión de tipo `IMPORT` al confirmar.

### 3.6 Versiones y auditoría

- Cada cambio confirmado debe generar una versión.
- Cada versión debe poder restaurarse.
- La restauración debe crear una nueva versión, no sobrescribir la anterior.
- Se debe registrar:
  - Usuario.
  - Fecha y hora.
  - Tipo de acción.
  - Proyecto.
  - Ambiente.
  - Claves afectadas.
- Nunca se deben registrar valores secretos en la auditoría.

### 3.7 Generación de `.env`

- Generar un archivo de un ambiente específico.
- Permitir generar desde el estado actual o desde una versión histórica.
- Ordenar las claves de forma determinista.
- Escapar valores especiales correctamente.
- Mantener una línea final de salto de línea.
- Usar nombres de archivo descriptivos, por ejemplo:

```text
{project-slug}.{environment}.v{version}.env
```

### 3.8 Entrega por S3

- Configurar bucket, región y prefijo.
- Generar el contenido en memoria.
- Subirlo utilizando AWS SDK for JavaScript v3.
- Utilizar rutas deterministas:

```text
{project-slug}/{environment}/v{version}/.env
```

- Registrar el estado de la entrega.
- No guardar el contenido en logs.
- Recomendar cifrado server-side en S3.

### 3.9 Entrega por Google Drive

Soportar dos modos:

1. Cuenta de servicio.
2. OAuth de un usuario administrador.

La integración debe permitir:

- Configurar folder ID o Shared Drive.
- Subir el archivo `.env`.
- Guardar el `fileId` generado.
- Guardar refresh tokens cifrados.
- Utilizar scopes mínimos.
- Controlar tokens revocados y permisos insuficientes.

### 3.10 Entrega por SMTP

- Configurar host, puerto, usuario, contraseña, TLS y remitente.
- Utilizar Nodemailer.
- Permitir introducir un destinatario específico.
- Solicitar confirmación antes de enviar.
- Enviar el `.env` como adjunto y/o contenido según configuración.
- Registrar solamente metadatos de la entrega.
- No guardar ni loguear el contenido secreto.

---

## 4. Decisiones técnicas

### 4.1 Arquitectura web

Se utilizará una aplicación NestJS con Express y vistas server-rendered:

- Controladores NestJS para rutas web.
- Servicios de dominio para lógica de negocio.
- Handlebars para las vistas.
- Layout común para navegación y mensajes.
- Formularios HTML protegidos con CSRF.
- No se utilizará un frontend SPA separado en la primera versión.

### 4.2 Persistencia

- Prisma como ORM.
- PostgreSQL como base de datos.
- Base de datos: `environment`.
- Conexión al contenedor: `envuelto-postgres`.
- Migraciones Prisma versionadas.
- Constraints de base de datos para evitar duplicados.

### 4.3 Cifrado

Se recomienda AES-256-GCM o un algoritmo autenticado equivalente.

Cada valor cifrado debe incluir conceptualmente:

- Versión del algoritmo.
- Nonce o IV aleatorio.
- Ciphertext.
- Authentication tag.

La clave maestra debe obtenerse de configuración externa y nunca debe persistirse en la base de datos.

La misma estrategia deberá utilizarse para proteger:

- Valores de variables.
- Credenciales de S3 si se almacenan en la aplicación.
- Credenciales de Google Drive.
- Refresh tokens OAuth.
- Configuraciones SMTP sensibles si se guardan en PostgreSQL.

### 4.4 Contraseñas

Se recomienda Argon2id. Las contraseñas nunca se cifran de manera reversible; se almacenan como hashes con salt y parámetros seguros.

### 4.5 Sesiones

Se recomienda:

- Cookie `HttpOnly`.
- `Secure` en producción.
- `SameSite=Lax` o política equivalente.
- Expiración de sesión.
- Revocación al cerrar sesión.
- Sesiones persistidas en PostgreSQL o en una tabla gestionada por la aplicación.

### 4.6 Integraciones desacopladas

Las integraciones externas deben implementarse detrás de interfaces:

```text
StorageProvider
 ├── S3StorageProvider
 └── GoogleDriveProvider

MailProvider
 └── SmtpMailProvider
```

Esto facilita:

- Tests unitarios con mocks.
- Sustitución de proveedores.
- Reintentos controlados.
- Manejo uniforme de estados.

---

## 5. Arquitectura propuesta

```mermaid
flowchart TB
    Browser[Navegador] --> Views[NestJS MVC + Handlebars]
    Views --> Auth[Auth Module]
    Views --> Projects[Projects Module]
    Views --> Environments[Environments Module]
    Views --> Variables[Variables Module]
    Views --> Export[Export Module]

    Auth --> Sessions[Session Store]
    Projects --> Access[Project Access Control]
    Variables --> Crypto[Encryption Service]
    Variables --> Prisma[Prisma Service]
    Environments --> Prisma
    Projects --> Prisma
    Auth --> Prisma
    Audit[Audit and Versioning] --> Prisma

    Export --> Generator[.env Generator]
    Generator --> S3[S3 Adapter]
    Generator --> Drive[Google Drive Adapter]
    Generator --> SMTP[SMTP Adapter]

    Prisma --> Postgres[(PostgreSQL: environment)]
```

### Módulos NestJS sugeridos

```text
src/
├── app.module.ts
├── main.ts
├── config/
├── prisma/
├── auth/
├── users/
├── sessions/
├── projects/
├── environments/
├── variables/
├── versions/
├── audit/
├── env-file/
├── storage/
│   ├── storage.module.ts
│   ├── storage.provider.ts
│   ├── s3/
│   └── google-drive/
├── mail/
├── integrations/
├── common/
│   ├── guards/
│   ├── decorators/
│   ├── filters/
│   ├── pipes/
│   └── security/
└── views/
    ├── layouts/
    ├── auth/
    ├── projects/
    ├── environments/
    ├── variables/
    ├── versions/
    └── admin/
```

---

## 6. Modelo de datos propuesto

### `User`

- `id`
- `email`
- `passwordHash`
- `role`: `ADMIN` o `USER`
- `isActive`
- `createdAt`
- `updatedAt`

Restricción recomendada: `email` único y normalizado en minúsculas.

### `Session`

- `id`
- `userId`
- `tokenHash`
- `expiresAt`
- `createdAt`
- `lastAccessAt`

El token de sesión crudo no debe persistirse; se debe guardar su hash.

### `Project`

- `id`
- `name`
- `slug`
- `description`
- `createdAt`
- `updatedAt`

### `ProjectMember`

- `projectId`
- `userId`
- `createdAt`

Restricción única compuesta: `projectId + userId`.

### `Environment`

- `id`
- `projectId`
- `name`
- `createdAt`
- `updatedAt`

Restricción única compuesta: `projectId + name`.

### `EnvironmentVariable`

- `id`
- `environmentId`
- `key`
- `encryptedValue`
- `createdAt`
- `updatedAt`

Restricción única compuesta: `environmentId + key`.

### `EnvironmentVersion`

- `id`
- `environmentId`
- `versionNumber`
- `createdById`
- `changeType`
- `comment`
- `createdAt`

### `EnvironmentVersionItem`

- `id`
- `versionId`
- `key`
- `encryptedValue`

Cada versión será un snapshot completo del ambiente. Esto simplifica la restauración y permite reconstruir exactamente un `.env` histórico.

### `AuditLog`

- `id`
- `actorUserId`
- `projectId`
- `environmentId`
- `action`
- `resourceType`
- `resourceId`
- `metadata` JSON
- `createdAt`

El campo `metadata` podrá contener nombres de claves y versiones, pero nunca valores.

### `StorageDestination`

- `id`
- `type`: `S3` o `GOOGLE_DRIVE`
- `name`
- `isActive`
- `configurationEncrypted`
- `createdAt`
- `updatedAt`

### `DeliveryRecord`

- `id`
- `environmentId`
- `versionId`
- `deliveryType`: `DOWNLOAD`, `S3`, `GOOGLE_DRIVE` o `EMAIL`
- `destination`
- `requestedById`
- `status`
- `errorMessage`
- `createdAt`

No debe almacenar contenido de archivos ni valores de variables.

---

## 7. Flujos de negocio

### 7.1 Modificación de variables

1. El usuario abre un proyecto autorizado.
2. Selecciona un ambiente.
3. La aplicación muestra las claves y los valores ocultos.
4. El usuario agrega, edita o elimina variables.
5. Se validan los nombres y duplicados.
6. Cada valor se cifra.
7. En una sola transacción:
   - Se actualiza el estado actual.
   - Se crea un snapshot de versión.
   - Se registra auditoría.
8. Se muestra la versión generada.

### 7.2 Importación

1. El usuario carga un archivo `.env`.
2. La aplicación lo analiza.
3. Se muestra el preview.
4. El usuario confirma o cancela.
5. Si confirma, se actualiza el ambiente en una transacción.
6. Se crea una versión `IMPORT`.
7. Se registra auditoría con las claves afectadas.

### 7.3 Restauración

1. El usuario consulta el historial.
2. Selecciona una versión.
3. Visualiza el resumen de diferencias.
4. Confirma la restauración.
5. La aplicación reemplaza el estado actual por el snapshot seleccionado.
6. Se crea una nueva versión `RESTORE`.
7. La versión original queda intacta.

### 7.4 Generación de `.env`

1. El usuario selecciona proyecto, ambiente y versión.
2. Se verifica autorización.
3. Se descifran los valores únicamente en memoria.
4. Se genera el contenido determinista.
5. Se descarga o entrega mediante un proveedor.
6. Se registra la operación sin guardar valores.

### 7.5 Subida a S3

1. Se genera el archivo desde el snapshot.
2. Se construye la key determinista.
3. Se ejecuta `PutObject`.
4. Se guarda el estado de entrega.
5. Se informa el bucket y key, no el contenido.

### 7.6 Subida a Google Drive

1. Se selecciona el destino configurado.
2. Se obtiene una credencial válida mediante cuenta de servicio u OAuth.
3. Se sube el archivo al folder autorizado.
4. Se guarda el `fileId`.
5. Se registra el estado de entrega.

### 7.7 Envío por SMTP

1. Se genera el `.env`.
2. El usuario introduce el destinatario.
3. La aplicación muestra una advertencia sobre el envío de secretos.
4. El usuario confirma.
5. Se envía mediante SMTP con TLS.
6. Se registra el estado sin almacenar el contenido.

---

## 8. Seguridad transversal

La aplicación manejará secretos y, por tanto, debe considerar los siguientes controles:

- No almacenar valores en texto plano.
- No mostrar valores por defecto.
- No escribir valores en logs.
- No incluir valores en URLs.
- No incluir valores en mensajes de error.
- No devolver valores en endpoints o vistas generales si no son necesarios.
- Validar autorización tanto en controladores como en servicios.
- Filtrar siempre por proyectos autorizados.
- Utilizar CSRF en formularios mutables.
- Utilizar Helmet.
- Configurar cookies seguras.
- Aplicar rate limiting al login.
- Limitar tamaño y tipo de archivos importados.
- Eliminar archivos temporales después de procesarlos.
- Sanitizar nombres y rutas.
- Usar TLS para SMTP cuando el proveedor lo permita.
- Cifrar credenciales de integraciones.
- Rotar la clave maestra mediante una estrategia versionada.
- Preparar una confirmación adicional para operaciones sobre `production`.
- Mostrar advertencia antes de enviar secretos por correo o subirlos a servicios externos.
- Realizar backups cifrados de PostgreSQL.

### Riesgos relevantes

1. **Pérdida de la clave maestra:** los valores cifrados no podrán descifrarse. La clave debe gestionarse fuera de la base de datos y respaldarse con un procedimiento seguro.
2. **Envío por email:** el correo no garantiza control total sobre el contenido una vez entregado.
3. **Archivos externos:** S3 y Drive deben tener permisos privados y controles de acceso apropiados.
4. **Producción:** se recomienda agregar confirmación adicional o bloqueo específico en una fase posterior.
5. **Logs de terceros:** SDKs o errores de librerías deben revisarse para evitar filtraciones.

---

## 9. Tareas de implementación

### Task 1: Crear el esqueleto NestJS y la infraestructura local

**Objetivo:** disponer de una aplicación NestJS ejecutable, preparada para vistas server-side, Prisma y Docker Compose.

**Implementación:**

- Crear la aplicación NestJS con Express.
- Configurar Handlebars.
- Configurar layouts y assets estáticos.
- Crear configuración centralizada.
- Crear Dockerfile.
- Crear Docker Compose.
- Conectar a `envuelto-postgres` y la base `environment`.
- Agregar health check de aplicación y base de datos.

**Pruebas:**

- Arranque de NestJS.
- Renderizado de una vista básica.
- Lectura y validación de configuración.
- Conexión a PostgreSQL.

**Demo:** abrir la aplicación y ver una página server-rendered conectada a la base configurada.

### Task 2: Configurar Prisma, migraciones y modelo base

**Objetivo:** crear el esquema para usuarios, sesiones, proyectos, ambientes y variables.

**Implementación:**

- Configurar Prisma para PostgreSQL.
- Crear modelos iniciales.
- Crear enums.
- Crear claves únicas compuestas.
- Crear índices.
- Crear migraciones.
- Crear seed de desarrollo sin secretos reales.

**Pruebas:**

- Migración sobre base limpia.
- Rechazo de variables duplicadas.
- Rechazo de ambientes duplicados por proyecto.
- Ejecución repetible del seed.

**Demo:** consultar un proyecto con sus tres ambientes.

### Task 3: Implementar cifrado autenticado

**Objetivo:** cifrar y descifrar valores sin exponerlos.

**Implementación:**

- Crear `EncryptionService`.
- Utilizar AES-256-GCM.
- Generar nonce por valor.
- Guardar versión, nonce, ciphertext y tag.
- Leer la clave maestra desde configuración externa.
- Preparar rotación de claves.
- Cifrar también credenciales y refresh tokens.

**Pruebas:**

- Cifrado y descifrado normal.
- Unicode y caracteres especiales.
- Ciphertext diferente para el mismo valor.
- Fallo ante ciphertext alterado.
- Fallo ante clave incorrecta.
- Ausencia del secreto en logs y errores.

**Demo:** guardar una variable y comprobar en PostgreSQL que solo existe el valor cifrado.

### Task 4: Implementar autenticación por sesiones y cookies

**Objetivo:** login y logout seguros.

**Implementación:**

- Login y logout.
- Argon2id.
- Sesiones persistidas.
- Cookies seguras.
- Guards.
- Roles.
- CSRF.
- Rate limiting.
- Desactivación de usuarios.

**Pruebas:**

- Login correcto e incorrecto.
- Usuario inexistente.
- Sesión expirada.
- Logout.
- Protección de páginas.
- Restricción por rol.
- CSRF.

**Demo:** iniciar sesión como administrador y cerrar sesión correctamente.

### Task 5: Implementar proyectos, miembros y autorización

**Objetivo:** limitar el acceso a proyectos asignados.

**Implementación:**

- CRUD de proyectos.
- Slugs únicos.
- Creación automática de ambientes.
- Gestión de miembros.
- `ProjectAccessPolicy` centralizada.
- Filtros por proyecto autorizado.

**Pruebas:**

- Crear y editar proyecto.
- Crear ambientes automáticamente.
- Asignar usuario.
- Acceso permitido y denegado.
- Acceso global del administrador.

**Demo:** asignar un usuario a un proyecto y demostrar que no puede ver otro.

### Task 6: Implementar administración de variables

**Objetivo:** agregar, modificar y eliminar variables.

**Implementación:**

- Selector de proyecto y ambiente.
- Listado con valores ocultos.
- Mostrar valor bajo acción explícita.
- Formularios de alta y edición.
- Validación de claves.
- Constraint de duplicados.
- Transacciones.
- Auditoría sin valores.

**Pruebas:**

- Alta, edición y eliminación.
- Clave inválida.
- Duplicado.
- Autorización.
- Rollback ante fallo.

**Demo:** administrar variables de `develop` y comprobar persistencia cifrada.

### Task 7: Implementar versiones, snapshots y auditoría

**Objetivo:** historial restaurable de cambios.

**Implementación:**

- Crear tablas de versiones y auditoría.
- Snapshot completo después de cada cambio.
- Usuario, fecha y tipo de cambio.
- Vista de historial.
- Resumen de claves modificadas.
- Transacción única.

**Pruebas:**

- Cada cambio crea versión.
- Números secuenciales.
- Snapshots independientes.
- Auditoría sin valores.
- Rollback ante fallo.

**Demo:** modificar variables y comparar versiones.

### Task 8: Implementar importación `.env`

**Objetivo:** importar archivos existentes de forma segura.

**Implementación:**

- Formulario multipart.
- Límites de tamaño.
- Parser de `.env`.
- Detección de errores y duplicados.
- Vista previa.
- Confirmación explícita.
- Versión `IMPORT`.
- Limpieza de temporales.

**Pruebas:**

- Archivo válido.
- Comentarios.
- Comillas y espacios.
- Multilínea.
- Duplicados.
- Archivo vacío.
- Cancelación.
- Confirmación transaccional.

**Demo:** subir un `.env`, revisar el preview y confirmar.

### Task 9: Implementar generación determinista de `.env`

**Objetivo:** generar archivos descargables desde el estado actual o histórico.

**Implementación:**

- Crear `EnvFileGenerator`.
- Selección de versión.
- Orden determinista.
- Escapado de caracteres.
- Nombre de archivo.
- Descarga.
- Auditoría y `DeliveryRecord`.

**Pruebas:**

- Archivo vacío.
- Múltiples variables.
- Caracteres especiales.
- Multilínea.
- Reproducibilidad.
- Versiones históricas.
- Headers HTTP.
- Ausencia de secretos en logs.

**Demo:** descargar `.env` actual e histórico.

### Task 10: Implementar restauración

**Objetivo:** recuperar un snapshot sin eliminar historial.

**Implementación:**

- Acción de restaurar.
- Confirmación.
- Comparación de diferencias.
- Transacción.
- Versión `RESTORE`.
- Auditoría de altas, cambios y eliminaciones.

**Pruebas:**

- Restauración normal.
- Restauración vacía.
- Eliminación de claves ausentes.
- Creación de nueva versión.
- Rollback ante error.

**Demo:** modificar, restaurar y verificar el historial.

### Task 11: Implementar S3

**Objetivo:** subir archivos `.env` a Amazon S3.

**Implementación:**

- `StorageProvider`.
- `S3StorageProvider`.
- AWS SDK v3.
- Bucket, región y prefijo.
- Cifrado server-side.
- Keys deterministas.
- `DeliveryRecord`.
- Errores y reintentos limitados.

**Pruebas:**

- Subida exitosa simulada.
- Credenciales inválidas.
- Bucket inexistente.
- Error transitorio.
- Key correcta.
- Contenido correcto.
- Logs sin secretos.

**Demo:** subir una versión y mostrar bucket/key y estado.

### Task 12: Implementar Google Drive

**Objetivo:** subir `.env` mediante cuenta de servicio u OAuth.

**Implementación:**

- `GoogleDriveProvider`.
- Estrategia cuenta de servicio.
- Flujo OAuth y callback.
- Refresh token cifrado.
- Folder ID o Shared Drive.
- Scopes mínimos.
- `fileId` en el registro.
- Manejo de tokens revocados.

**Pruebas:**

- Cuenta de servicio simulada.
- OAuth simulado.
- Refresh token.
- Token revocado.
- Folder inexistente.
- Permisos insuficientes.
- Subida exitosa.
- Contenido correcto.

**Demo:** configurar Drive y subir un archivo a la carpeta autorizada.

### Task 13: Implementar SMTP

**Objetivo:** enviar el `.env` a una dirección indicada.

**Implementación:**

- `MailProvider`.
- Nodemailer.
- TLS/STARTTLS.
- Formulario de destinatario.
- Confirmación explícita.
- Adjunto y/o cuerpo.
- Advertencia de seguridad.
- `DeliveryRecord`.

**Pruebas:**

- Envío exitoso simulado.
- SMTP no disponible.
- Credenciales inválidas.
- Destinatario inválido.
- Cancelación.
- Adjunto correcto.
- Logs sin contenido.

**Demo:** enviar a una cuenta de prueba.

### Task 14: Implementar panel de administración e integraciones

**Objetivo:** permitir administrar usuarios y destinos desde la interfaz.

**Implementación:**

- Usuarios.
- Destinos S3.
- Google Drive.
- Estado de SMTP.
- Pruebas de conexión.
- Cifrado de configuración sensible.
- Estado y fecha de última prueba.
- Acceso exclusivo de administradores.

**Pruebas:**

- Restricción de usuario estándar.
- Configuración cifrada.
- Pruebas exitosas y fallidas para cada integración.
- Credenciales ausentes en HTML.

**Demo:** configurar y validar las integraciones desde el panel.

### Task 15: Seguridad transversal

**Objetivo:** endurecer la aplicación antes de producción.

**Implementación:**

- Helmet.
- CSRF.
- Validación de entradas.
- Límites de uploads.
- Sanitización.
- Prevención de path traversal.
- Cookies seguras.
- Expiración de sesiones.
- Rate limiting.
- Confirmaciones para exportar, enviar y restaurar.
- Protección adicional para `production` como extensión prevista.

**Pruebas:**

- Acceso cruzado entre proyectos.
- CSRF inválido.
- Sesión manipulada.
- Upload excesivo.
- Nombre de archivo malicioso.
- ID perteneciente a otro proyecto.
- Búsqueda de secretos en logs.
- Cookies en producción.

**Demo:** ejecutar una revisión de seguridad básica y demostrar los rechazos de autorización.

### Task 16: Integración y despliegue

**Objetivo:** conectar todos los módulos y documentar la ejecución.

**Implementación:**

- Flujo end-to-end.
- Mensajes de éxito y error.
- Estados de entrega.
- Logging estructurado sin datos sensibles.
- Migraciones de producción.
- Variables de configuración documentadas.
- Procedimiento para `envuelto-postgres`.
- Backup y recuperación.
- Docker Compose de desarrollo y producción.

**Pruebas:**

- Crear usuario.
- Crear proyecto.
- Asignar usuario.
- Importar `.env`.
- Editar variable.
- Consultar historial.
- Restaurar versión.
- Generar `.env`.
- Subir a S3.
- Subir a Drive.
- Enviar por SMTP.
- Smoke test de Docker Compose.
- Migración sobre PostgreSQL existente.

**Demo:** completar el flujo completo desde la creación del proyecto hasta la entrega por los tres canales.

---

## 10. Criterios de aceptación finales

La aplicación se considerará lista cuando:

- Un administrador pueda crear proyectos y usuarios.
- Los usuarios solo puedan acceder a proyectos asignados.
- Cada proyecto tenga `develop`, `staging` y `production`.
- Se puedan crear, editar, eliminar e importar variables.
- PostgreSQL nunca almacene valores en texto plano.
- Cada cambio cree una versión restaurable.
- La auditoría registre usuario, acción y fecha sin exponer secretos.
- Se pueda generar un `.env` reproducible desde cualquier versión.
- Se pueda descargar el archivo.
- Se pueda subir correctamente a S3.
- Se pueda subir correctamente a Google Drive mediante cuenta de servicio u OAuth.
- Se pueda enviar correctamente por SMTP.
- Las integraciones fallen de forma controlada.
- Se pueda consultar el estado de las entregas.
- La aplicación se ejecute mediante Docker Compose.
- La aplicación utilice la base `environment` del contenedor `envuelto-postgres`.
- Existan tests para cifrado, autorización, versionado, generación e integraciones.
- No existan secretos en logs, respuestas accidentales, auditoría ni archivos temporales persistentes.

---

## 11. Configuración esperada

Los nombres exactos pueden definirse durante la implementación, pero se recomienda contemplar como mínimo:

```env
NODE_ENV=development
PORT=3000

DATABASE_URL=postgresql://<user>:<password>@envuelto-postgres:5432/environment

SESSION_SECRET=<secret>
MASTER_ENCRYPTION_KEY=<32-byte-key-or-equivalent>

SMTP_HOST=<smtp-host>
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=<smtp-user>
SMTP_PASSWORD=<smtp-password>
SMTP_FROM=<sender-address>

AWS_REGION=<aws-region>
AWS_S3_BUCKET=<bucket-name>
AWS_S3_PREFIX=environment-files/
AWS_ACCESS_KEY_ID=<optional>
AWS_SECRET_ACCESS_KEY=<optional>

GOOGLE_CLIENT_ID=<oauth-client-id>
GOOGLE_CLIENT_SECRET=<oauth-client-secret>
GOOGLE_REDIRECT_URI=<oauth-callback-url>
GOOGLE_DRIVE_FOLDER_ID=<folder-id>
```

Las credenciales reales no deben incluirse en el repositorio ni en este documento.

---

## 12. Fuentes técnicas consultadas

Se consultó documentación oficial para fundamentar las decisiones principales:

- NestJS MVC: <https://docs.nestjs.com/techniques/mvc>
- Prisma con NestJS: <https://www.prisma.io/docs/guides/frameworks/nestjs>
- AWS SDK for JavaScript v3 — ejemplos de S3: <https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/javascript_s3_code_examples.html>
- Google Drive API — autenticación y scopes: <https://developers.google.com/drive/api/guides/about-auth>
- Google Drive API — quickstart Node.js: <https://developers.google.com/drive/api/quickstart/nodejs>
- Google Drive API — carga de archivos: <https://developers.google.com/drive/api/guides/manage-uploads>
- Google Cloud — cuentas de servicio: <https://cloud.google.com/iam/docs/service-accounts>
- Nodemailer — SMTP: <https://nodemailer.com/smtp>
- Nodemailer — uso general: <https://nodemailer.com/usage>
- Node.js Crypto API: <https://nodejs.org/api/crypto.html>
- Prisma — restricciones de índices y claves: <https://www.prisma.io/docs/orm/prisma-schema/data-model/indexes>

Conclusiones técnicas de la investigación:

1. NestJS puede utilizar MVC de Express y motores de plantillas server-side.
2. Prisma permite claves únicas compuestas para evitar duplicados.
3. AWS SDK v3 permite utilizar `PutObjectCommand` para subir contenido desde memoria.
4. Google recomienda scopes mínimos y almacenamiento seguro de refresh tokens.
5. Nodemailer soporta SMTP, TLS, STARTTLS y pooling.
6. Node.js soporta cifrado autenticado mediante AES-GCM, nonce y authentication tag.

---

## 13. Registro de sesión

### Conversación y decisiones

1. Se solicitó un plan para una aplicación administradora de variables de entorno.
2. Se confirmó autenticación básica con correo y contraseña.
3. Se descartó una definición genérica de seguridad y se decidió cifrar los valores con una clave maestra de la aplicación.
4. Se solicitó una versión completa con auditoría, versionado, restauración, validaciones y permisos.
5. Se definió SMTP para correo.
6. Se solicitó soporte para Google Drive mediante cuenta de servicio y OAuth.
7. Se definieron roles globales de administrador y usuario.
8. Se confirmó que cada modificación debe generar una versión restaurable y una auditoría.
9. Se definieron variables como pares simples clave/valor sin duplicados.
10. Se solicitó importación de archivos `.env`.
11. Se definió una interfaz server-rendered dentro de NestJS.
12. Se aceptó el uso de sesiones/cookies y Argon2id o bcrypt.
13. Se confirmó el despliegue mediante Docker Compose junto a `envuelto-postgres`.
14. Se revisó el workspace y no se encontraron archivos existentes.
15. Se investigó documentación oficial de NestJS, Prisma, Node Crypto, AWS S3, Google Drive y Nodemailer.
16. Se generó este documento para conservar el plan y el contexto de la sesión.

### Decisiones pendientes para la fase de implementación

Estas decisiones no bloquean el plan y deberán resolverse al comenzar el desarrollo:

- Elegir versión concreta de Node.js, NestJS y Prisma.
- Elegir gestor de paquetes.
- Confirmar credenciales y usuario de PostgreSQL del contenedor `envuelto-postgres`.
- Definir si la configuración de S3 será global, por proyecto o ambas.
- Definir si el correo llevará el `.env` como adjunto, cuerpo o ambas opciones.
- Definir política final de modificación y exportación de `production`.
- Definir política de borrado o archivado de proyectos.
- Definir política de retención de versiones y auditoría.
- Definir mecanismo final de respaldo de la clave maestra.
- Definir si se utilizará cuenta de servicio, OAuth o ambas en cada instalación.

---

## 14. Próximo paso recomendado

Comenzar por `Task 1` y `Task 2`: crear el esqueleto NestJS, configurar Docker Compose, validar la conexión a `envuelto-postgres` y crear la primera migración Prisma para la base `environment`. Después se debe implementar `Task 3` antes de desarrollar cualquier pantalla que permita persistir valores secretos.


---

# Addendum — Módulo de administración de microservicios

**Fecha de incorporación:** 2026-09-29  
**Estado:** Requisito agregado al plan existente

## A. Objetivo del módulo

La aplicación deberá incluir un módulo para administrar los microservicios pertenecientes a cada proyecto y ambiente.

Para cada microservicio se deberá poder almacenar y administrar como mínimo:

- Nombre identificador del microservicio.
- URL base.
- Puerto.
- Ambiente al que pertenece:
  - `develop`
  - `staging`
  - `production`

El microservicio se asociará a un `Project` y a un `Environment` existente. De esta forma, el ambiente no se duplicará como texto y se garantiza que el microservicio pertenezca a un ambiente válido del proyecto.

El módulo no reemplaza la administración de variables de entorno. Las URLs, puertos y demás datos operativos se administrarán como información del microservicio; los secretos, tokens y credenciales deberán continuar almacenándose como variables cifradas.

## B. Requisitos funcionales adicionales

### B.1 Administración por proyecto y ambiente

- Listar los microservicios de un proyecto.
- Filtrar los microservicios por ambiente.
- Crear un microservicio dentro de un proyecto y ambiente.
- Editar nombre, URL base y puerto.
- Eliminar o desactivar un microservicio según la política de borrado del proyecto.
- Consultar el detalle de un microservicio.
- Mostrar los microservicios junto con las variables del ambiente seleccionado, sin mezclar sus responsabilidades.
- Permitir que un mismo nombre de microservicio exista en diferentes ambientes, por ejemplo:
  - `orders-api` en `develop`.
  - `orders-api` en `staging`.
  - `orders-api` en `production`.
- Impedir que existan dos registros con el mismo nombre dentro del mismo proyecto y ambiente.

### B.2 Validación de datos

#### Nombre

- Obligatorio.
- No debe contener valores ambiguos o únicamente espacios.
- Se recomienda almacenar también un `slug` normalizado para URLs internas y referencias.

#### URL base

- Obligatoria.
- Debe ser una URL absoluta con protocolo `http` o `https`.
- No debe contener usuario, contraseña, token u otra credencial embebida.
- Se recomienda normalizar el valor eliminando el slash final, salvo que la ruta raíz sea significativa para el caso de uso.
- El puerto deberá almacenarse separadamente en el campo `port`.
- Se deberá definir una regla consistente para rechazar o normalizar URLs que ya incluyan un puerto explícito.

Ejemplos válidos:

```text
http://orders-api
https://orders.example.com
http://10.10.0.25
```

#### Puerto

- Obligatorio.
- Tipo entero.
- Rango permitido: `1` a `65535`.
- No se deben aceptar valores negativos, decimales, texto ni puertos fuera de rango.

#### Ambiente

- Obligatorio.
- Debe referenciar un ambiente existente del proyecto.
- Solo se aceptan `DEVELOP`, `STAGING` y `PRODUCTION`.
- No se debe permitir asociar un microservicio de un proyecto al ambiente de otro proyecto.

### B.3 Permisos

- Los administradores pueden gestionar microservicios de todos los proyectos.
- Los usuarios estándar solo pueden consultar y modificar microservicios de proyectos asignados.
- Las mismas reglas de `ProjectAccessPolicy` deberán utilizarse en controladores, servicios y consultas Prisma.
- La primera versión mantendrá permisos a nivel de proyecto, igual que las variables.
- El modelo deberá quedar preparado para incorporar permisos de solo lectura o edición por ambiente posteriormente.

### B.4 Auditoría

Las siguientes acciones deberán generar auditoría:

- Creación.
- Modificación.
- Eliminación o desactivación.
- Consulta detallada si la política de seguridad la considera una operación sensible.

La auditoría deberá registrar:

- Usuario.
- Proyecto.
- Ambiente.
- Microservicio.
- Acción.
- Fecha y hora.
- Campos modificados.

No se deberán registrar secretos, tokens ni credenciales. La URL y el puerto no son secretos por defecto, pero la aplicación deberá evitar registrar información adicional innecesaria.

## C. Modelo de datos adicional

### `Microservice`

Se propone agregar la siguiente entidad Prisma:

- `id`
- `projectId`
- `environmentId`
- `name`
- `slug`
- `baseUrl`
- `port`
- `isActive`
- `createdAt`
- `updatedAt`

Relaciones:

- `Microservice.projectId -> Project.id`.
- `Microservice.environmentId -> Environment.id`.
- `Microservice` deberá validarse para asegurar que el `Environment` referenciado pertenece al mismo `Project`.

Constraints recomendadas:

- Clave única compuesta `projectId + environmentId + name`.
- Índice por `projectId + environmentId`.
- Índice por `projectId + slug` si el slug se utiliza en rutas internas.
- `port` como entero positivo.
- `baseUrl` con longitud máxima definida y validación en el servicio de dominio.

La restricción compuesta evita duplicar un microservicio en el mismo ambiente, pero permite reutilizar el mismo nombre en ambientes diferentes.

### Reglas de integridad

La base de datos y la capa de aplicación deberán impedir que un microservicio quede asociado a un ambiente de otro proyecto. Se recomienda validar esta relación dentro de una transacción antes de crear o actualizar:

1. Verificar que el proyecto existe.
2. Verificar que el ambiente existe.
3. Verificar que `environment.projectId === projectId`.
4. Validar nombre, URL y puerto.
5. Aplicar el constraint único del microservicio.

### Relación con variables de entorno

El módulo de microservicios no deberá copiar automáticamente sus datos a `EnvironmentVariable`, porque son conceptos diferentes:

- `Microservice.baseUrl` y `Microservice.port`: metadata operativa administrada por el módulo.
- `EnvironmentVariable`: configuración que puede ser exportada a un archivo `.env`.

Si en el futuro se requiere generar variables como `ORDERS_API_URL`, se deberá implementar explícitamente una funcionalidad de mapeo, sin duplicar datos silenciosamente.

## D. Arquitectura y módulos NestJS adicionales

Se agregará un módulo dedicado:

```text
src/
├── microservices/
│   ├── microservices.module.ts
│   ├── microservices.controller.ts
│   ├── microservices.service.ts
│   ├── microservices.repository.ts
│   ├── dto/
│   │   ├── create-microservice.dto.ts
│   │   └── update-microservice.dto.ts
│   ├── policies/
│   │   └── microservice-access.policy.ts
│   └── views/
│       ├── list.hbs
│       ├── create.hbs
│       ├── edit.hbs
│       └── detail.hbs
```

Rutas server-rendered sugeridas:

```text
GET  /projects/:projectId/microservices
GET  /projects/:projectId/microservices/new
POST /projects/:projectId/microservices
GET  /projects/:projectId/microservices/:microserviceId
GET  /projects/:projectId/microservices/:microserviceId/edit
POST /projects/:projectId/microservices/:microserviceId
POST /projects/:projectId/microservices/:microserviceId/delete
```

El filtro por ambiente podrá manejarse mediante query string:

```text
GET /projects/:projectId/microservices?environment=STAGING
```

Las operaciones deberán reutilizar:

- `AuthGuard`.
- `RolesGuard`.
- `ProjectAccessPolicy`.
- Validación global de DTOs.
- `AuditService`.
- `PrismaService`.

## E. Interfaz web adicional

### Listado

La vista de microservicios deberá mostrar:

- Nombre.
- Ambiente.
- URL base.
- Puerto.
- Estado activo/inactivo.
- Fecha de última actualización.
- Acciones de detalle, edición y eliminación según permisos.

Los valores deberán presentarse de forma legible y la vista deberá permitir filtrar por `develop`, `staging` y `production`.

### Formulario de alta y edición

Campos mínimos:

- Nombre.
- Ambiente.
- URL base.
- Puerto.

El formulario deberá:

- Mostrar errores de validación sin perder los datos enviados.
- Evitar seleccionar un ambiente de otro proyecto.
- Confirmar la eliminación.
- Mostrar advertencia antes de modificar datos de `production`, si se adopta esa política.

### Detalle

La vista de detalle deberá mostrar la información del microservicio y enlaces internos al proyecto, ambiente y variables relacionadas. No deberá mostrar secretos de variables sin una acción explícita y autorizada.

## F. Tareas de implementación adicionales

### Task 17: Agregar el modelo Prisma de microservicios

**Objetivo:** persistir microservicios asociados correctamente a proyectos y ambientes.

**Implementación:**

- Crear el modelo `Microservice`.
- Relacionarlo con `Project` y `Environment`.
- Agregar enum o relación existente para ambientes.
- Crear la clave única `projectId + environmentId + name`.
- Agregar índices.
- Crear migración Prisma.
- Actualizar el seed con un microservicio de ejemplo sin credenciales.

**Pruebas:**

- Crear microservicio válido.
- Rechazar duplicado en el mismo proyecto y ambiente.
- Permitir el mismo nombre en ambientes diferentes.
- Rechazar ambiente perteneciente a otro proyecto.
- Ejecutar migración sobre base limpia y base existente.

**Demo:** consultar un proyecto y mostrar microservicios separados por ambiente.

### Task 18: Implementar CRUD y autorización de microservicios

**Objetivo:** permitir la administración web respetando los permisos existentes.

**Implementación:**

- Crear `MicroservicesModule`.
- Implementar controller, service, repository y DTOs.
- Agregar listado con filtro por ambiente.
- Agregar alta, detalle, edición y eliminación/desactivación.
- Reutilizar `ProjectAccessPolicy`.
- Validar que el ambiente pertenezca al proyecto.
- Implementar mensajes y errores server-rendered.

**Pruebas:**

- CRUD completo.
- Usuario administrador con acceso global.
- Usuario estándar con proyecto asignado.
- Usuario estándar sin acceso al proyecto.
- Manipulación de IDs en URL.
- Validación de nombre, URL y puerto.
- Rechazo de ambiente de otro proyecto.

**Demo:** crear, editar y consultar un microservicio en `staging` como usuario autorizado.

### Task 19: Integrar auditoría de microservicios

**Objetivo:** registrar cambios operativos sin filtrar información sensible.

**Implementación:**

- Registrar creación, edición y eliminación/desactivación.
- Registrar campos modificados.
- Asociar auditoría con proyecto, ambiente y microservicio.
- Mantener la operación de negocio y auditoría dentro de una transacción cuando corresponda.
- Evitar valores innecesarios en logs.

**Pruebas:**

- Alta con auditoría.
- Edición con campos modificados.
- Eliminación o desactivación.
- Rollback si falla la persistencia de auditoría.
- Confirmar que no se registran credenciales.

**Demo:** editar la URL y el puerto y visualizar el cambio en la auditoría.

### Task 20: Integrar microservicios con el flujo completo y el despliegue

**Objetivo:** incorporar el módulo al panel, navegación, pruebas end-to-end y documentación.

**Implementación:**

- Agregar enlace de microservicios en el detalle del proyecto.
- Agregar filtro de ambiente.
- Integrar el módulo con Docker Compose y migraciones.
- Actualizar documentación de configuración.
- Añadir datos de ejemplo no sensibles.
- Revisar que el módulo no exponga secretos de variables.
- Preparar extensión futura para mapear metadata a variables `.env`, sin implementarla implícitamente.

**Pruebas:**

- Crear proyecto con sus tres ambientes.
- Crear microservicios en los tres ambientes.
- Reutilizar nombre en ambientes distintos.
- Rechazar duplicado dentro del mismo ambiente.
- Validar acceso según usuario.
- Editar y auditar cambios.
- Ejecutar flujo end-to-end junto con variables, versiones y exportación.
- Ejecutar migraciones mediante Docker Compose.

**Demo:** administrar un proyecto con varios microservicios distribuidos entre `develop`, `staging` y `production`, mostrando sus URLs y puertos sin afectar el flujo de variables de entorno.

## G. Criterios de aceptación adicionales

El módulo de microservicios se considerará aceptado cuando:

- Se pueda crear un microservicio vinculado a un proyecto y ambiente.
- Se almacenen como mínimo nombre, URL base, puerto y ambiente.
- Se pueda listar y filtrar por ambiente.
- Se pueda editar la URL base y el puerto.
- El puerto solo acepte valores enteros entre `1` y `65535`.
- La URL base sea absoluta, use `http` o `https` y no contenga credenciales.
- No pueda existir el mismo microservicio dos veces en el mismo proyecto y ambiente.
- El mismo nombre pueda reutilizarse en distintos ambientes.
- No pueda asociarse un microservicio al ambiente de otro proyecto.
- Se respeten los permisos de administrador y usuario asignado al proyecto.
- Las altas, modificaciones y bajas queden auditadas.
- La auditoría no contenga secretos ni credenciales.
- El módulo funcione mediante la interfaz server-rendered de NestJS.
- La migración sea compatible con la base `environment` del contenedor `envuelto-postgres`.
- El módulo no altere la generación ni la restauración de archivos `.env` existentes.

## H. Impacto en el alcance general

La incorporación del módulo agrega una entidad de negocio, vistas, autorización, auditoría, migración y pruebas adicionales.

La estimación original deberá incrementarse aproximadamente en:

- **3 a 5 días de implementación** para un desarrollador full-time.
- **1 a 2 días adicionales** si se requiere integración avanzada con variables, health checks o acciones operativas sobre los microservicios.

El alcance actual administra metadata de microservicios. No incluye todavía:

- Encender o apagar contenedores.
- Hacer deploy de servicios.
- Ejecutar health checks automáticos.
- Consultar logs remotos.
- Registrar múltiples réplicas o instancias.
- Gestionar secretos automáticamente a partir de la URL.

Esas funcionalidades podrán agregarse como módulos posteriores.

## I. Registro de esta decisión

Se agregó al plan el requisito de un módulo para administrar microservicios por proyecto y ambiente, almacenando URL base, puerto y ambiente. Para identificar cada registro se incorporó también el nombre del microservicio, ya que es necesario para distinguir servicios dentro de un mismo proyecto y ambiente.

El módulo queda vinculado al modelo existente de proyectos y ambientes y se implementará mediante las tareas `Task 17` a `Task 20`.


---

# Addendum — Recepción y parseo de archivos `.env` de developers

**Fecha de incorporación:** 2026-09-29  
**Estado:** Requisito agregado al plan existente

## J. Objetivo

La aplicación deberá recibir archivos `.env` enviados por developers, parsear sus variables y comparar los valores recibidos contra los valores canónicos registrados para un proyecto y ambiente.

Para soportar este flujo se incorporan dos capacidades relacionadas:

1. **Módulo de valores por ambiente:** administra las variables esperadas y sus valores canónicos para cada proyecto y ambiente.
2. **Módulo de recepción de `.env`:** recibe archivos, los procesa en una zona temporal segura, parsea sus entradas y presenta un resultado de comparación antes de aplicar cualquier modificación.

El archivo recibido no deberá sobrescribir automáticamente los valores administrados. La aplicación deberá mostrar una previsualización y requerir una confirmación de un usuario autorizado para aplicar los cambios.

## K. Alcance funcional adicional

### K.1 Módulo de valores por ambiente

El módulo será la fuente de verdad de las variables administradas por el sistema.

Deberá permitir:

- Administrar el catálogo de variables esperado para cada proyecto.
- Registrar qué variables aplican a cada ambiente.
- Consultar los valores canónicos de `develop`, `staging` y `production`.
- Crear, modificar y eliminar valores por ambiente.
- Marcar variables como obligatorias u opcionales.
- Marcar variables como sensibles.
- Agregar una descripción funcional de la variable.
- Identificar variables conocidas, aunque todavía no tengan valor cargado.
- Comparar valores sin exponerlos innecesariamente.
- Utilizar los valores canónicos para validar archivos `.env` recibidos.
- Mantener versiones y auditoría de los valores aplicados.

La administración de valores continuará respetando el cifrado definido en el plan original.

### K.2 Recepción de archivos de developers

Un developer autenticado y autorizado sobre un proyecto deberá poder:

1. Seleccionar proyecto y ambiente.
2. Seleccionar un archivo `.env` local.
3. Enviar el archivo al servidor.
4. Recibir un identificador de recepción.
5. Consultar el resultado del parsing.
6. Revisar las diferencias contra los valores canónicos.
7. Cancelar o solicitar la aplicación de los cambios.

La primera versión utilizará la autenticación y autorización existente. No se contempla todavía un endpoint público anónimo ni enlaces de carga sin autenticación.

### K.3 Resultado de comparación

Cada entrada recibida deberá clasificarse como mínimo en una de estas categorías:

- `KNOWN_SAME`: la clave existe y el valor coincide.
- `KNOWN_CHANGED`: la clave existe, pero el valor recibido es diferente.
- `NEW_REGISTERED`: la clave no estaba registrada y puede agregarse al catálogo.
- `UNKNOWN`: la clave no está registrada y requiere decisión explícita.
- `MISSING_REQUIRED`: la variable obligatoria no apareció en el archivo.
- `INVALID_KEY`: la clave no cumple el formato permitido.
- `DUPLICATE_KEY`: la clave aparece más de una vez en el archivo.
- `EMPTY_VALUE`: la variable tiene valor vacío, según la política configurada.
- `PARSE_ERROR`: la línea no pudo analizarse correctamente.

El sistema deberá mostrar un resumen con cantidades por categoría y el detalle de las claves afectadas, sin mostrar valores sensibles por defecto.

### K.4 Aprobación y aplicación

La recepción y el parsing serán etapas separadas de la aplicación de valores:

- Recibir un archivo no modifica el ambiente.
- Parsear un archivo no modifica el ambiente.
- Confirmar la aplicación sí modifica los valores canónicos.
- Aplicar cambios crea una nueva versión.
- Rechazar o cancelar una recepción no modifica los valores actuales.

El usuario deberá poder elegir entre:

- Aplicar todas las entradas válidas.
- Aplicar solamente variables nuevas o modificadas seleccionadas.
- Registrar las claves desconocidas sin agregarlas todavía al catálogo.
- Rechazar la recepción completa.

Para `production` se deberá dejar preparada una confirmación adicional o aprobación administrativa antes de aplicar cambios.

## L. Diseño del módulo de valores por ambiente

### L.1 Catálogo de definiciones

Para evitar duplicar la identidad de una misma variable en cada ambiente, se recomienda separar la definición de la variable de su valor por ambiente.

### `EnvironmentVariableDefinition`

- `id`
- `projectId`
- `key`
- `description`
- `isRequired`
- `isSensitive`
- `isActive`
- `createdAt`
- `updatedAt`

Restricción recomendada:

- `projectId + key` único.

Esta entidad define que una variable es conocida para un proyecto, independientemente de que tenga valores distintos en `develop`, `staging` o `production`.

### `EnvironmentVariableValue`

- `id`
- `definitionId`
- `environmentId`
- `encryptedValue`
- `valueFingerprint`
- `createdAt`
- `updatedAt`

Restricción recomendada:

- `definitionId + environmentId` único.

El `valueFingerprint` será opcional, pero se recomienda para comparar igualdad sin depender de comparar ciphertexts, ya que un cifrado seguro utiliza nonce aleatorio y produce ciphertext diferente para el mismo valor.

El fingerprint deberá ser un HMAC determinista con una clave derivada de la clave maestra. No se utilizará un hash simple de texto plano.

### L.2 Relación con el modelo actual

El plan original define `EnvironmentVariable` como una entidad que contiene `environmentId`, `key` y `encryptedValue`.

Durante la implementación se deberá elegir una de estas estrategias:

1. **Refactor recomendado para una aplicación nueva:** reemplazar `EnvironmentVariable` por `EnvironmentVariableDefinition` y `EnvironmentVariableValue`.
2. **Migración gradual:** mantener `EnvironmentVariable` temporalmente y agregar catálogo, fingerprint y estado de recepción hasta completar la migración.

La primera opción es la recomendada porque separa claramente:

- La variable conocida del proyecto.
- El valor concreto de esa variable en un ambiente.
- El valor recibido desde un archivo externo.

No deberán mantenerse dos fuentes de verdad activas después de completar la migración.

## M. Diseño del módulo de recepción

### M.1 `EnvFileSubmission`

Representará cada archivo recibido y su ciclo de procesamiento.

Campos propuestos:

- `id`
- `projectId`
- `environmentId`
- `submittedById`
- `originalFilename`
- `contentChecksum`
- `status`
- `parserVersion`
- `summary`
- `createdAt`
- `parsedAt`
- `approvedAt`
- `rejectedAt`
- `expiresAt`

Estados sugeridos:

```text
RECEIVED
PARSING
PARSED
READY_FOR_REVIEW
APPROVED
APPLIED
REJECTED
FAILED
EXPIRED
```

El checksum permite identificar archivos repetidos sin guardar el contenido original en texto plano.

### M.2 `EnvFileEntry`

Representará cada variable extraída del archivo recibido.

Campos propuestos:

- `id`
- `submissionId`
- `key`
- `encryptedValue`
- `valueFingerprint`
- `lineNumber`
- `definitionId` nullable
- `comparisonStatus`
- `parserMessage`
- `isSelected`
- `createdAt`

Los valores recibidos deberán cifrarse mientras permanezcan en staging. No se debe persistir el archivo completo sin cifrar.

### M.3 Datos que no se deben persistir

No se deberá persistir:

- El archivo original en texto plano.
- Valores descifrados en logs.
- Valores en mensajes de error.
- Valores en la URL.
- Valores en `summary` o `metadata` de auditoría.
- Tokens o credenciales incluidos accidentalmente en una URL.

La aplicación podrá conservar el nombre original, checksum, tamaño, versión del parser y resultado de validación.

## N. Parser de archivos `.env`

### N.1 Reglas de parsing

El parser deberá soportar como mínimo:

- Líneas `KEY=VALUE`.
- Espacios alrededor de la asignación.
- Comentarios completos.
- Comentarios al final de una línea según la regla configurada.
- Valores entre comillas simples.
- Valores entre comillas dobles.
- Escapes básicos.
- Valores vacíos.
- Líneas con prefijo `export`.
- Saltos de línea finales o ausentes.
- Codificación UTF-8.

El parser no deberá ejecutar contenido ni expandir comandos del sistema.

### N.2 Validación de claves

Se utilizará la regla definida previamente:

```regex
^[A-Za-z_][A-Za-z0-9_]*$
```

La aplicación deberá detectar duplicados dentro del archivo antes de comparar con los valores canónicos.

La política para duplicados deberá ser explícita. Se recomienda rechazar el archivo para aplicación automática y mostrar todas las líneas involucradas, en lugar de aceptar silenciosamente la última ocurrencia.

### N.3 Valores con caracteres especiales

El parser deberá preservar correctamente:

- Espacios.
- Comillas.
- Signos `=`.
- Signos `#` dentro de valores quoted.
- Unicode.
- Saltos de línea válidos.
- Backslashes.

La lógica de parsing y la lógica de generación de `.env` deberán compartir reglas de round-trip para evitar modificar valores accidentalmente.

## O. Flujo completo de recepción y comparación

### O.1 Recepción

1. El usuario autenticado selecciona proyecto y ambiente.
2. El sistema verifica `ProjectAccessPolicy`.
3. Se valida tamaño máximo, extensión y contenido.
4. Se calcula checksum.
5. Se crea `EnvFileSubmission` con estado `RECEIVED`.
6. El archivo se procesa en memoria o mediante un temporal seguro y efímero.

### O.2 Parsing

1. La recepción pasa a `PARSING`.
2. El parser extrae las entradas.
3. Se validan claves y valores.
4. Cada entrada se cifra en staging.
5. Se registra `EnvFileEntry`.
6. Se consulta el catálogo del proyecto.
7. Se consultan los valores canónicos del ambiente.
8. Se calcula el estado de comparación.
9. La recepción pasa a `READY_FOR_REVIEW`.

### O.3 Revisión

La interfaz deberá mostrar:

- Nombre del archivo.
- Proyecto.
- Ambiente.
- Usuario que lo envió.
- Fecha de recepción.
- Resumen de resultados.
- Claves nuevas.
- Claves modificadas.
- Claves sin cambios.
- Claves desconocidas.
- Claves faltantes obligatorias.
- Errores de parsing.

Los valores deberán estar ocultos inicialmente. Para variables sensibles, el sistema deberá mostrar solamente indicadores como:

```text
Valor actual: distinto
Valor recibido: distinto
```

No se deberá mostrar el valor recibido en texto plano como parte del preview por defecto.

### O.4 Aplicación

1. El usuario selecciona las entradas válidas que desea aplicar.
2. El sistema vuelve a verificar permisos y estado de la recepción.
3. Se inicia una transacción.
4. Se crean definiciones nuevas si fueron autorizadas.
5. Se actualizan valores canónicos cifrados.
6. Se actualizan fingerprints.
7. Se crea una nueva versión del ambiente.
8. Se registra auditoría.
9. Se marca la recepción como `APPLIED`.
10. Se eliminan o programan para eliminación los datos de staging según la política de retención.

### O.5 Rechazo y expiración

- Rechazar una recepción no cambia valores canónicos.
- Una recepción expirada no podrá aplicarse.
- Los entries cifrados deberán eliminarse al rechazar o al superar la retención.
- El checksum y el resumen no sensible podrán conservarse para auditoría.

## P. Arquitectura NestJS adicional

Se agregan los siguientes módulos:

```text
src/
├── environment-variable-catalog/
│   ├── environment-variable-catalog.module.ts
│   ├── environment-variable-catalog.controller.ts
│   ├── environment-variable-catalog.service.ts
│   ├── dto/
│   │   ├── create-variable-definition.dto.ts
│   │   ├── update-variable-definition.dto.ts
│   │   └── update-environment-value.dto.ts
│   └── views/
│       ├── catalog.hbs
│       ├── environment-values.hbs
│       └── edit-value.hbs
├── env-file-submissions/
│   ├── env-file-submissions.module.ts
│   ├── env-file-submissions.controller.ts
│   ├── env-file-submissions.service.ts
│   ├── env-parser.service.ts
│   ├── env-comparison.service.ts
│   ├── env-submission-cleanup.service.ts
│   ├── dto/
│   │   ├── create-submission.dto.ts
│   │   ├── review-submission.dto.ts
│   │   └── apply-submission.dto.ts
│   └── views/
│       ├── upload.hbs
│       ├── preview.hbs
│       ├── detail.hbs
│       └── history.hbs
```

Se recomienda que `EnvFileParser` sea un servicio puro y reutilizable por:

- Importación administrativa existente.
- Recepción de archivos de developers.
- Tests unitarios de parsing.
- Validaciones de round-trip con `EnvFileGenerator`.

## Q. Rutas sugeridas

Módulo de catálogo y valores:

```text
GET  /projects/:projectId/variables/catalog
GET  /projects/:projectId/environments/:environmentId/values
GET  /projects/:projectId/environments/:environmentId/values/new
POST /projects/:projectId/environments/:environmentId/values
GET  /projects/:projectId/environments/:environmentId/values/:definitionId/edit
POST /projects/:projectId/environments/:environmentId/values/:definitionId
```

Módulo de recepción:

```text
GET  /projects/:projectId/environments/:environmentId/env-submissions
GET  /projects/:projectId/environments/:environmentId/env-submissions/new
POST /projects/:projectId/environments/:environmentId/env-submissions
GET  /projects/:projectId/env-submissions/:submissionId
POST /projects/:projectId/env-submissions/:submissionId/review
POST /projects/:projectId/env-submissions/:submissionId/apply
POST /projects/:projectId/env-submissions/:submissionId/reject
```

Todas las rutas deberán verificar:

- Sesión válida.
- Acceso al proyecto.
- Correspondencia entre proyecto y ambiente.
- Estado válido de la recepción.
- Permisos para aplicar cambios.

## R. Integración con tareas existentes

### Ajuste de Task 2

La migración inicial deberá considerar el modelo recomendado de definiciones y valores por ambiente. Si se mantiene temporalmente `EnvironmentVariable`, deberá incluir los campos necesarios para fingerprint y staging futuro.

### Ajuste de Task 6

La administración de variables deberá dividirse en:

- Administración del catálogo de claves.
- Administración del valor cifrado por ambiente.
- Administración de metadatos como obligatorio, sensible y descripción.

### Ajuste de Task 8

La importación administrativa de `.env` deberá reutilizar el mismo pipeline de parsing y comparación del módulo de recepción. No se deben mantener dos parsers con comportamientos diferentes.

Task 8 deberá distinguir entre:

- Importación directa iniciada por un administrador.
- Recepción de archivo enviada por un developer y pendiente de revisión.

### Ajuste de Task 9

El generador de `.env` deberá utilizar `EnvironmentVariableValue` como fuente canónica y cubrir casos de round-trip con el parser.

### Ajuste de Task 10

La restauración deberá restaurar valores canónicos por ambiente. Las recepciones de developers deberán permanecer como registros históricos independientes.

### Ajuste de Task 15

La revisión de seguridad deberá incluir:

- Archivos `.env` temporales.
- Valores en staging.
- Repetición de solicitudes de aplicación.
- Expiración de recepciones.
- Revisión de secretos en archivos de error.

## S. Tareas de implementación adicionales

### Task 21: Implementar el catálogo de variables y valores por ambiente

**Objetivo:** disponer de una fuente canónica y explícita para validar archivos recibidos.

**Implementación:**

- Crear `EnvironmentVariableDefinition`.
- Crear `EnvironmentVariableValue`.
- Relacionar definiciones con proyectos.
- Relacionar valores con ambientes.
- Agregar campos `isRequired`, `isSensitive`, `description` e `isActive`.
- Agregar cifrado y fingerprint.
- Crear migración desde `EnvironmentVariable` si corresponde.
- Crear vistas de catálogo y valores por ambiente.

**Pruebas:**

- Crear definición.
- Crear valor para un ambiente.
- Rechazar duplicado de definición en el proyecto.
- Rechazar dos valores de la misma definición en el mismo ambiente.
- Permitir valores diferentes por ambiente.
- Validar cifrado.
- Validar fingerprint determinista.
- Verificar que un valor no aparezca en listados generales.

**Demo:** crear una definición `DATABASE_URL` y registrar valores distintos para `develop`, `staging` y `production`.

### Task 22: Implementar el parser seguro de `.env`

**Objetivo:** convertir archivos `.env` en entradas estructuradas sin ejecutar contenido ni perder valores.

**Implementación:**

- Crear `EnvFileParser` como servicio puro.
- Implementar parsing de asignaciones, comentarios, comillas, `export` y escapes.
- Validar UTF-8.
- Detectar duplicados y líneas inválidas.
- Conservar número de línea y mensaje de error.
- Compartir reglas con `EnvFileGenerator`.
- Evitar expansión de comandos o ejecución de código.

**Pruebas:**

- Archivo válido simple.
- Comentarios.
- Comillas simples y dobles.
- Espacios.
- Signos `=` y `#` dentro de valores.
- Unicode.
- Saltos de línea.
- Prefijo `export`.
- Claves inválidas.
- Duplicados.
- Archivo vacío.
- Codificación inválida.
- Valores vacíos.
- Round-trip parser/generator.

**Demo:** cargar un archivo con variables válidas, inválidas y duplicadas y visualizar el diagnóstico sin persistirlo.

### Task 23: Implementar recepción y staging de archivos de developers

**Objetivo:** recibir archivos `.env` autenticados y almacenarlos temporalmente de forma segura.

**Implementación:**

- Crear `EnvFileSubmissionsModule`.
- Crear `EnvFileSubmission` y `EnvFileEntry`.
- Implementar upload multipart.
- Validar tamaño máximo y extensión.
- Calcular checksum.
- Cifrar entradas recibidas.
- Crear estados de procesamiento.
- Eliminar temporales.
- Agregar expiración y limpieza programada o al acceder.
- Asociar recepción con usuario, proyecto y ambiente.

**Pruebas:**

- Upload autorizado.
- Upload no autenticado.
- Usuario sin acceso al proyecto.
- Ambiente de otro proyecto.
- Archivo demasiado grande.
- Archivo con extensión incorrecta.
- Parsing exitoso.
- Fallo durante parsing.
- Limpieza de temporales.
- Expiración de recepción.
- Ausencia del archivo en texto plano después del procesamiento.

**Demo:** un developer autorizado sube un `.env` y obtiene una recepción en estado `READY_FOR_REVIEW`.

### Task 24: Implementar comparación, preview y aprobación

**Objetivo:** comparar valores recibidos con los valores canónicos y permitir aplicar cambios controladamente.

**Implementación:**

- Crear `EnvComparisonService`.
- Comparar por fingerprint.
- Clasificar entradas según los estados definidos.
- Detectar variables faltantes obligatorias.
- Crear vista de preview.
- Ocultar valores sensibles.
- Permitir selección de cambios aplicables.
- Revalidar permisos al aprobar.
- Aplicar cambios en una transacción.
- Crear versión y auditoría.
- Marcar la recepción como `APPLIED`, `REJECTED` o `FAILED`.

**Pruebas:**

- Todos los estados de comparación.
- Valores iguales con ciphertext diferente.
- Variable nueva autorizada.
- Variable desconocida.
- Variable requerida ausente.
- Aplicación parcial.
- Cancelación sin cambios.
- Rechazo sin cambios.
- Doble aplicación de la misma recepción.
- Cambio de permisos entre preview y aprobación.
- Rollback ante fallo.
- Valores sensibles ocultos en la vista.

**Demo:** subir un archivo con variables nuevas, modificadas y sin cambios; revisar el preview y aplicar solamente las autorizadas.

### Task 25: Integrar historial, limpieza y flujo end-to-end

**Objetivo:** integrar recepción, valores, versiones, auditoría y exportación.

**Implementación:**

- Agregar historial de recepciones.
- Agregar estados y filtros.
- Integrar auditoría.
- Integrar cleanup de staging.
- Permitir exportar el resultado aplicado.
- Actualizar navegación y documentación.
- Agregar flujo end-to-end completo.

**Pruebas:**

- Crear catálogo.
- Registrar valores por ambiente.
- Recibir `.env`.
- Parsear.
- Comparar.
- Aprobar.
- Crear versión.
- Auditar.
- Generar `.env`.
- Rechazar otra recepción.
- Verificar cleanup.
- Ejecutar todo sobre Docker Compose y PostgreSQL `environment`.

**Demo:** completar el ciclo developer → upload → parse → preview → aprobación → nueva versión → exportación.

## T. Criterios de aceptación adicionales

El módulo se considerará aceptado cuando:

- Un usuario autorizado pueda recibir un archivo `.env` para un proyecto y ambiente.
- El archivo se procese sin ejecutar contenido ni comandos.
- Se detecten claves inválidas, duplicadas y líneas con errores.
- Se puedan parsear comentarios, comillas, espacios, `export`, Unicode y valores especiales.
- Exista un catálogo de variables por proyecto.
- Existan valores canónicos separados por ambiente.
- Los valores canónicos estén cifrados.
- Las entradas recibidas permanezcan cifradas durante el staging.
- Se pueda comparar un archivo recibido contra el ambiente seleccionado.
- El sistema diferencie variables nuevas, modificadas, iguales, desconocidas y faltantes.
- Las variables obligatorias faltantes sean identificadas.
- La aplicación muestre una previsualización antes de aplicar cambios.
- Recibir o parsear un archivo no modifique automáticamente el ambiente.
- Aplicar cambios requiera confirmación y autorización.
- La aplicación genere una nueva versión al aplicar cambios.
- La aplicación genere auditoría sin guardar valores en texto plano.
- Se pueda rechazar o cancelar una recepción sin modificar los valores canónicos.
- Las recepciones expiradas no puedan aplicarse.
- Los archivos temporales y entradas de staging se limpien según la política definida.
- El parser y el generador sean compatibles en pruebas de round-trip.
- El flujo funcione para `develop`, `staging` y `production`.
- El módulo sea compatible con la base `environment` del contenedor `envuelto-postgres`.

## U. Impacto en el alcance general

Este requisito amplía el módulo de variables, porque agrega:

- Catálogo de definiciones.
- Valores canónicos por ambiente.
- Parser reutilizable.
- Recepción autenticada.
- Staging cifrado.
- Comparación por fingerprint.
- Preview y aprobación.
- Estados y expiración.
- Limpieza de temporales.
- Auditoría y versionado de aplicaciones.

La estimación original deberá incrementarse aproximadamente en:

- **5 a 8 días de implementación** para un desarrollador full-time.
- **2 a 3 días adicionales** si se requiere un portal separado para developers, aprobación de múltiples usuarios, notificaciones o integración con un pipeline CI/CD.

No se incluye todavía:

- Upload anónimo mediante enlaces públicos.
- Integración directa con GitHub, GitLab o Bitbucket.
- Validación automática contra un repositorio.
- Sincronización automática y periódica.
- Aprobación multiusuario obligatoria.
- Envío automático de reportes a los developers.

## V. Registro de esta decisión

Se agregó el requisito de recibir archivos `.env` de developers y parsear sus valores. Para realizar la comparación se incorporó un módulo de catálogo y valores canónicos por proyecto y ambiente.

El diseño separa el archivo recibido, sus entradas en staging y los valores administrados oficialmente. La recepción no modifica automáticamente el ambiente; los cambios requieren revisión, autorización, aplicación transaccional, nueva versión y auditoría.

El módulo se implementará mediante las tareas `Task 21` a `Task 25` y reutilizará el parser en la importación administrativa existente.
