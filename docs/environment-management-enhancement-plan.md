# Plan detallado — Control seguro, validación, RBAC y operaciones masivas

## 1. Alcance confirmado

Se implementarán estas capacidades:

1. **Diff detallado antes de aplicar una importación**
   - Variables nuevas.
   - Variables actualizadas.
   - Variables sin cambios.
   - Variables existentes ausentes en el archivo.
   - Advertencias del catálogo.
   - Selección de cambios antes de aplicar.

2. **Reglas de validación del catálogo**
   - Variables obligatorias por proyecto/ambiente.
   - Valores no vacíos.
   - Ambientes permitidos.
   - Las validaciones aplican a importaciones, edición manual y operaciones masivas.
   - Las violaciones generan advertencias, pero el usuario puede continuar.

3. **RBAC y aprobaciones**
   - Permisos granulares por proyecto.
   - Política de aprobación configurable por ambiente.
   - Un usuario `USER` no puede aprobar su propia solicitud.
   - Un usuario `ADMIN` sí puede aprobar sus propios cambios.
   - El rechazo no requiere comentario obligatorio.

4. **Auditoría ampliada**
   - Actor, aprobador, operación, resultado, proyecto, ambiente, IP, user-agent y request ID.
   - Registro por operación y por elementos afectados.
   - Nunca guardar valores planos, ciphertexts ni valores de variables.

5. **Búsqueda, filtros y etiquetas**
   - Dentro de un proyecto y ambiente.
   - Etiquetas administradas manualmente.
   - Paginación y límites defensivos.

6. **Operaciones masivas seguras**
   - Agregar/quitar etiquetas.
   - Actualizar valores mediante un `.env` parcial.
   - Eliminar variables.
   - Copiar o propagar variables entre ambientes.
   - Todas con preview, autorización, auditoría y aprobación cuando corresponda.

## 2. Decisiones de diseño

### 2.1 Roles por proyecto

Se conservará `UserRole.ADMIN` como rol global con acceso completo. Para usuarios no administradores, `ProjectMember` tendrá un rol por proyecto:

| Rol | Capacidades principales |
|---|---|
| `VIEWER` | Consultar variables enmascaradas, buscar, filtrar y ver diff |
| `EDITOR` | Crear, editar, importar y administrar etiquetas |
| `OPERATOR` | Ejecutar operaciones masivas, transferencias y exportaciones permitidas |
| `APPROVER` | Aprobar o rechazar solicitudes |
| `PROJECT_ADMIN` | Administrar miembros, roles, políticas y etiquetas |

Además de roles, se recomienda implementar permisos internos explícitos:

```text
READ_VARIABLES
READ_VALUES
WRITE_VARIABLES
MANAGE_TAGS
SUBMIT_CHANGES
EXECUTE_BULK_OPERATIONS
APPROVE_CHANGES
MANAGE_POLICY
MANAGE_MEMBERS
EXPORT_VALUES
VIEW_AUDIT
```

Un `ADMIN` global tendrá todos los permisos y podrá aprobar sus propias solicitudes. Un usuario no administrador con `APPROVER` no podrá aprobar una solicitud creada por sí mismo.

### 2.2 Política de aprobación

Cada ambiente tendrá una política configurable:

```text
requireApproval: boolean
allowAdminSelfApproval: boolean
```

Comportamiento:

- Si `requireApproval = false`, el cambio se ejecuta directamente después de validar permisos.
- Si `requireApproval = true`, se crea una solicitud `PENDING_APPROVAL`.
- Un `USER` debe esperar la aprobación de otro usuario autorizado.
- Un `ADMIN` puede aprobar su propia solicitud.
- El rechazo puede incluir comentario, pero no es obligatorio.
- Una solicitud aprobada se ejecuta una sola vez dentro de una transacción.

### 2.3 Valores y seguridad

- El diff nunca mostrará valores.
- Las comparaciones de valores usarán fingerprints.
- Las operaciones de actualización recibirán valores mediante formularios o `.env` cifrados temporalmente.
- Los valores se descifrarán únicamente en memoria al ejecutar.
- No se guardarán secretos en logs, metadata JSON, URLs, mensajes flash ni HTML oculto.
- Toda operación masiva tendrá un límite máximo configurable, por ejemplo 100 variables por solicitud.

## 3. Modelo funcional

```mermaid
flowchart TD
    A[Usuario inicia cambio] --> B[Validar permisos]
    B --> C[Construir preview]
    C --> D[Comparar fingerprints y claves]
    D --> E[Ejecutar reglas del catálogo]
    E --> F[Mostrar diff y advertencias]
    F --> G{Requiere aprobación?}
    G -->|No| H[Confirmar operación]
    G -->|Sí| I[Crear solicitud pendiente]
    I --> J[Aprobador revisa]
    J -->|Rechaza| K[Registrar rechazo]
    J -->|Aprueba| H
    H --> L[Ejecutar en transacción]
    L --> M[Crear versión]
    M --> N[Auditar resultado]
```

## 4. Modelo de datos propuesto

### 4.1 Cambios y aprobaciones

Añadir modelos conceptuales:

```text
ChangeRequest
- id
- projectId
- environmentId
- requestedById
- approvedById nullable
- operationType
- status
- summary JSON
- rejectionReason nullable
- createdAt
- approvedAt nullable
- rejectedAt nullable
- appliedAt nullable
- expiresAt
```

Estados:

```text
DRAFT
PENDING_APPROVAL
APPROVED
REJECTED
APPLIED
CANCELLED
EXPIRED
FAILED
```

Operaciones:

```text
IMPORT
CREATE
UPDATE
DELETE
BULK_UPDATE
BULK_DELETE
BULK_TAG
BULK_COPY
```

Para los cambios que contienen valores, usar una colección de elementos:

```text
ChangeRequestItem
- id
- changeRequestId
- variableId nullable
- key
- action
- encryptedValue nullable
- sourceEnvironmentId nullable
- metadata JSON
```

El valor debe almacenarse cifrado o referenciar de forma segura una entrada de importación existente.

### 4.2 Reglas del catálogo

Mantener compatibilidad con `requiredMode` y `requiredProjects`, agregando una capa de reglas:

```text
CatalogRule
- id
- definitionId
- type
- projectId nullable
- environmentName nullable
- enabled
- severity
- configuration JSON
```

Reglas iniciales:

```text
REQUIRED
NON_EMPTY
ALLOWED_ENVIRONMENT
```

Aunque en la primera versión todas serán advertencias, el campo `severity` permite soportar posteriormente reglas bloqueantes.

### 4.3 Etiquetas

```text
ProjectTag
- id
- projectId
- name
- color
- createdById
- createdAt
- updatedAt

EnvironmentVariableTag
- variableId
- tagId
- createdAt
- createdById
```

Restricciones:

- El nombre de una etiqueta debe ser único dentro del proyecto.
- Una etiqueta solo puede asociarse a variables de su proyecto.
- El borrado de una etiqueta no debe borrar variables.
- La asociación debe ser única.

### 4.4 Auditoría ampliada

Extender `AuditLog` con:

```text
requestId nullable
result
ipAddress nullable
userAgent nullable
approvedById nullable
beforeFingerprint nullable
afterFingerprint nullable
changeRequestId nullable
```

Los campos `beforeFingerprint` y `afterFingerprint` son opcionales y nunca sustituyen a la prohibición de guardar valores planos.

## 5. Desglose de implementación

### Task 1: Crear la base de datos para roles, políticas y solicitudes de cambio

**Objetivo:** Crear los modelos y enums necesarios para soportar RBAC por proyecto, políticas de aprobación y solicitudes de cambio.

**Implementación:**

- Añadir `ProjectRole`.
- Añadir `role` a `ProjectMember`.
- Crear `EnvironmentChangePolicy`.
- Crear `ChangeRequest`, `ChangeRequestItem` y sus enums.
- Crear índices por `projectId`, `environmentId`, `status`, `requestedById` y `createdAt`.
- Crear migración Prisma.
- Asignar a miembros existentes un rol compatible, por ejemplo `EDITOR`, para no eliminar capacidades existentes.
- Crear al miembro más antiguo de cada proyecto (`MIN(createdAt)`) con `PROJECT_ADMIN`; el resto queda en `EDITOR`.
- Mantener `ADMIN` global fuera de las restricciones de membresía.

**Pruebas:**

- La migración se aplica correctamente en una base limpia.
- Los miembros existentes reciben un rol.
- Los estados de solicitud son válidos.
- Las relaciones de borrado no eliminan accidentalmente auditoría histórica.

**Demo:** Crear un proyecto y visualizar la política de aprobación y el rol de cada miembro.

### Task 2: Implementar autorización granular por proyecto

**Objetivo:** Reemplazar las comprobaciones implícitas de membresía por permisos explícitos.

**Implementación:**

- Crear `ProjectPermission` y una matriz central de permisos.
- Crear un decorador `@RequireProjectPermission(...)`.
- Extender `ProjectAccessGuard` o crear `ProjectPermissionGuard`.
- Resolver el rol desde `ProjectMember`.
- Permitir acceso total a `ADMIN`.
- Proteger lectura, edición, exportación, etiquetas, operaciones masivas, aprobaciones, políticas y auditoría.
- Actualizar la pantalla de miembros para editar el rol.
- Validar también permisos dentro de los servicios, no únicamente en las rutas.

**Pruebas:**

- `VIEWER` no puede modificar variables.
- `EDITOR` puede editar pero no aprobar.
- `OPERATOR` puede iniciar operaciones masivas.
- `APPROVER` puede aprobar solicitudes ajenas.
- Un `USER` no puede aprobar su propia solicitud.
- `ADMIN` puede ejecutar y autoaprobar.
- Un usuario sin membresía no puede acceder aunque conozca la URL.

**Demo:** Ingresar con usuarios de distintos roles y comprobar que las acciones visibles y las rutas permitidas cambian.

### Task 3: Crear el motor común de validación del catálogo

**Objetivo:** Centralizar las reglas que se aplicarán a importaciones, edición manual y operaciones masivas.

**Implementación:**

- Crear `CatalogValidationService`.
- Recibir proyecto, ambiente, clave, existencia actual, valor vacío y origen de operación.
- Resolver reglas legacy: `requiredMode` y `requiredProjects`.
- Resolver reglas nuevas: obligatoria, no vacía y ambiente permitido.
- Devolver objetos sin secretos:

```text
{
  key,
  code,
  severity: "WARNING",
  message
}
```

- Un valor vacío produce `EMPTY_VALUE`.
- Una variable requerida ausente produce `MISSING_REQUIRED`.
- Un ambiente no permitido produce `ENVIRONMENT_NOT_ALLOWED`.
- Las advertencias no bloquean la operación.

**Pruebas:**

- Regla requerida por proyecto.
- Regla requerida por ambiente.
- Valor vacío.
- Variable ausente en importación.
- Ambiente no permitido.
- Confirmar que ningún resultado contenga el valor.
- Confirmar que se pueda continuar con advertencias.

**Demo:** Definir una variable obligatoria y cargar un `.env` incompleto; Pending muestra advertencias, pero permite continuar.

### Task 4: Integrar reglas editables en el catálogo

**Objetivo:** Permitir que usuarios autorizados administren las reglas desde la interfaz de catálogo.

**Implementación:**

- Extender formularios de definición de variables.
- Agregar controles para obligatoriedad, valor no vacío, proyectos afectados y ambientes permitidos.
- Mostrar una vista de resumen de reglas.
- Permitir modificar reglas y definiciones del catálogo global solo a `ADMIN` (el catálogo es transversal a los proyectos; `PROJECT_ADMIN` solo consulta).
- Registrar cada cambio de regla en auditoría.

**Pruebas:**

- Crear, editar y desactivar reglas.
- Validar permisos.
- Evitar reglas duplicadas.
- Verificar que modificar una regla no modifique valores existentes.

**Demo:** Configurar una variable requerida para `STAGING` y observar la advertencia durante una importación.

### Task 5: Implementar el motor de diff detallado

**Objetivo:** Convertir el preview actual en una comparación completa entre archivo y ambiente.

**Categorías:**

```text
NEW
UPDATED
UNCHANGED
MISSING_FROM_FILE
WARNING
```

**Implementación:**

- Comparar claves ignorando mayúsculas/minúsculas.
- Comparar valores mediante fingerprints.
- Usar la clave persistida para coincidencias case-insensitive.
- Detectar variables presentes en base de datos pero ausentes del archivo.
- Asociar advertencias del catálogo a cada fila.
- Mantener valores completamente ocultos.
- Agregar al resumen nuevas, actualizadas, sin cambios, ausentes y advertencias.
- Por defecto, las ausentes no se eliminan.

**Pruebas:**

- Archivo con variables nuevas.
- Archivo con variables modificadas.
- Archivo con variables sin cambios.
- Variables ausentes del archivo.
- Diferencias de mayúsculas.
- Fingerprints legacy y valores de catálogo.
- Verificar que no se expongan secretos.

**Demo:** Subir un archivo incompleto y visualizar todas las categorías en una tabla de diff.

### Task 6: Añadir selección de cambios en el preview

**Objetivo:** Permitir que el usuario elija qué cambios aplicar.

**Implementación:**

- Añadir checkbox por fila.
- Seleccionar por defecto `NEW` y `UPDATED`.
- No seleccionar por defecto `UNCHANGED` ni `MISSING_FROM_FILE`.
- Permitir activar explícitamente eliminaciones ausentes.
- Mostrar confirmación especial para eliminaciones.
- Enviar únicamente IDs o claves seleccionadas.
- Revalidar todas las selecciones en backend.
- No confiar en los checkboxes enviados por el navegador.
- Guardar una representación inmutable del cambio al crear una solicitud.

**Pruebas:**

- Aplicar solo una variable de varias.
- No permitir seleccionar una clave de otro ambiente.
- No permitir alterar la selección manipulando el POST.
- No eliminar ausentes sin confirmación explícita.
- Verificar que la selección se mantiene en una solicitud de aprobación.

**Demo:** Seleccionar solo dos de cinco cambios y confirmar que únicamente esos dos forman parte de la operación.

### Task 7: Implementar el flujo de solicitudes y aprobaciones

**Objetivo:** Crear un servicio único para crear, aprobar, rechazar y ejecutar solicitudes.

**Implementación:**

- Crear `ChangeRequestService` con métodos `createRequest`, `approve`, `reject`, `cancel`, `apply` y `expire`.
- Verificar proyecto, ambiente, permisos, estado, expiración, aprobador y autoaprobación.
- El rechazo acepta comentario opcional.
- La aplicación debe ser idempotente.
- Ejecutar cambios dentro de una transacción.
- Crear versión después de modificar variables.
- No permitir aplicar dos veces una solicitud.

**Pruebas:**

- Crear solicitud pendiente.
- Aprobar por otro usuario.
- Rechazar sin comentario.
- Intentar autoaprobar como `USER`.
- Autoaprobar como `ADMIN`.
- Aplicar una solicitud aprobada.
- Intentar aplicar dos veces.
- Solicitud expirada.
- Fallo transaccional sin cambios parciales.

**Demo:** Un `EDITOR` solicita cambios, un `APPROVER` los revisa y otro usuario observa la nueva versión después de la aplicación.

### Task 8: Conectar importaciones con validación y aprobaciones

**Objetivo:** Integrar el diff, las advertencias y el flujo de aprobación en la importación `.env`.

**Implementación:**

- Cambiar el botón actual `Aplicar` por `Aplicar cambios` o `Solicitar aprobación` según la política.
- Crear la solicitud con selección del diff, advertencias, hash del archivo y resumen.
- Mantener las entradas cifradas.
- Permitir continuar aunque existan warnings.
- Al aprobar, recalcular el diff antes de ejecutar para detectar cambios concurrentes.
- Si el ambiente cambió, solicitar revisión nuevamente.
- Mantener compatibilidad con importaciones antiguas `PENDING`.

**Pruebas:**

- Importación sin aprobación.
- Importación con aprobación.
- Importación con warnings.
- Importación con cambios concurrentes.
- Importación con claves ausentes y eliminación explícita.
- Auditoría de creación, aprobación y aplicación.

**Demo:** Configurar aprobación obligatoria para `STAGING`, importar un archivo, solicitar aprobación y aplicarlo desde la pantalla de aprobaciones.

### Task 9: Integrar validación y aprobación en edición manual

**Objetivo:** Aplicar las mismas reglas a crear y editar variables individualmente.

**Implementación:**

- Ejecutar `CatalogValidationService` antes de guardar.
- Si hay warnings, mostrar advertencias y permitir confirmar.
- Si el ambiente requiere aprobación, crear `ChangeRequest` en vez de modificar directamente.
- Guardar valores cifrados.
- Actualizar fingerprint al aplicar.
- Crear snapshot y auditoría.
- Reutilizar la lógica común de importación.

**Pruebas:**

- Crear valor vacío y mostrar warning.
- Editar valor fuera del ambiente permitido.
- Continuar pese a warning.
- Solicitud manual con aprobación.
- Usuario sin permisos.
- Recalcular fingerprint al aplicar.

**Demo:** Editar una variable con valor vacío, ver la advertencia y completar el guardado mediante confirmación.

### Task 10: Implementar etiquetas manuales y búsqueda filtrada

**Objetivo:** Añadir administración de etiquetas y búsqueda paginada dentro de un proyecto/ambiente.

**Implementación:**

- Crear, renombrar, cambiar color y eliminar etiquetas.
- Asociar y desasociar etiquetas a variables.
- Agregar filtros por texto de clave, etiqueta, página, tiene valor configurado, tiene valor de catálogo, sensibilidad, obligatoriedad, warnings y fecha de actualización.
- Agregar orden por clave y fecha.
- Consultar metadatos sin descifrar valores.
- Añadir índices para proyecto, ambiente, fecha y asociaciones.
- Limitar búsquedas y tamaños de página.
- Mantener la búsqueda dentro del proyecto/ambiente.

**Pruebas:**

- Crear y eliminar etiquetas.
- Evitar etiquetas duplicadas.
- No asociar etiquetas de otro proyecto.
- Buscar por clave ignorando mayúsculas.
- Filtrar por múltiples criterios.
- Paginar correctamente.
- Verificar límites máximos.
- Confirmar que la búsqueda no descifre valores.

**Demo:** Filtrar las variables de `STAGING` por una etiqueta y por claves que contengan `DATABASE`.

### Task 11: Implementar operaciones masivas seguras

**Objetivo:** Agregar operaciones masivas con preview, autorización, validación y transacción.

**Operaciones iniciales:**

1. Agregar etiquetas.
2. Quitar etiquetas.
3. Actualizar valores con un `.env` parcial.
4. Eliminar variables.
5. Copiar/propagar variables entre ambientes.

**Implementación:**

- Añadir selección de filas en el listado.
- Validar que todas las variables pertenezcan al proyecto y ambiente.
- Crear preview antes de ejecutar.
- Para actualización, recibir un `.env` parcial, exigir que las claves estén seleccionadas y rechazar claves no autorizadas.
- Para eliminación, requerir confirmación explícita y escribir una frase de confirmación.
- Para copia, validar origen, destino, catálogo y conflictos.
- Ejecutar en una sola transacción.
- Revalidar reglas y permisos justo antes de aplicar.
- Crear una versión.
- Usar `ChangeRequest` si la política requiere aprobación.
- Registrar resumen y elementos afectados.

**Pruebas:**

- Etiquetar múltiples variables.
- Actualizar varias variables desde un `.env`.
- Rechazar claves extra.
- Eliminar con y sin confirmación.
- Copiar entre ambientes.
- Detectar conflictos.
- Validar warnings.
- Probar límites máximos.
- Simular error a mitad y confirmar rollback.
- Verificar idempotencia.

**Demo:** Seleccionar diez variables, agregar una etiqueta, revisar el preview y aplicar la operación con un solo registro de versión.

### Task 12: Ampliar la auditoría y crear consulta de auditoría

**Objetivo:** Hacer que todas las operaciones sensibles sean trazables y consultables.

**Implementación:**

- Crear contexto de auditoría por request con request ID, IP y User-Agent.
- Extender `AuditService.record`.
- Registrar preview, importación recibida, solicitud creada, aprobación, rechazo, aplicación, fallos, creación, modificación, eliminación, etiquetas, exportaciones y cambios de roles/políticas.
- Usar códigos de acción consistentes.
- Guardar solo claves, conteos, fingerprints opcionales, IDs y resultados.
- Añadir pantalla de auditoría para `ADMIN` y usuarios autorizados.
- Agregar filtros por fecha, actor, acción, proyecto, ambiente, resultado, request ID y solicitud.
- Exportar CSV con protección contra CSV injection.
- Documentar retención.

**Pruebas:**

- Cada flujo genera los eventos esperados.
- Se conserva el request ID entre eventos.
- No aparece ningún valor plano ni ciphertext.
- Los filtros funcionan.
- Los usuarios sin permiso no consultan auditoría.
- La exportación escapa valores peligrosos.

**Demo:** Buscar todos los eventos relacionados con una operación masiva usando su request ID.

### Task 13: Crear interfaces de aprobación y administración

**Objetivo:** Incorporar pantallas completas para usuarios finales, aprobadores y administradores.

**Pantallas:**

- Política de aprobación por ambiente.
- Roles y miembros del proyecto.
- Solicitudes pendientes.
- Detalle de solicitud.
- Diff de solicitud.
- Historial de aprobaciones.
- Etiquetas del proyecto.
- Auditoría.

**Implementación:**

- Mostrar estados con badges.
- Separar solicitante, aprobador, fechas, operación, ambiente y advertencias.
- Mostrar claves y metadatos, nunca valores.
- Deshabilitar botones según permisos.
- Añadir navegación desde el proyecto.
- Mostrar mensajes diferenciados para warnings, rechazo, expiración y conflictos concurrentes.

**Pruebas:**

- Render por rol.
- No mostrar acciones no autorizadas.
- Solicitudes aprobadas, rechazadas, expiradas y aplicadas.
- Navegación con filtros.
- Accesibilidad básica de tablas, formularios y estados.

**Demo:** Un aprobador puede revisar un diff completo sin ver secretos y decidir aprobar o rechazar.

### Task 14: Validación integrada, rendimiento y despliegue

**Objetivo:** Verificar el sistema completo y preparar su despliegue seguro.

**Validación técnica:**

- Tests unitarios para roles, permisos, reglas, diff, aprobaciones, tags, búsqueda, operaciones masivas y auditoría.
- Checklist manual de integración contra la base de desarrollo (sin tests automatizados de integración): migración en base limpia, restricciones, transacciones, índices y rollback.
- Pruebas manuales de concurrencia con dos solicitudes sobre el mismo ambiente.
- Pruebas de límites de `.env`, cantidad de elementos y paginación.
- Ejecutar:

```bash
npm run prisma:generate
npm run prisma:migrate -- --name add-change-control-and-variable-management
npm run typecheck
npm test
npm run build
```

- Actualizar README con roles, políticas, flujo de aprobación, reglas, operaciones masivas, retención y rollback.

**Demo:** Ejecutar un flujo completo desde la importación hasta aprobación, aplicación, creación de versión, consulta filtrada y auditoría.

## 6. Orden recomendado de entrega

Para reducir riesgo y mantener incrementos funcionales:

1. Roles y permisos por proyecto.
2. Políticas de aprobación y solicitudes de cambio.
3. Motor común de validación.
4. Diff detallado de importación.
5. Aprobaciones para importaciones.
6. Validación y aprobación de edición manual.
7. Etiquetas y búsqueda.
8. Operaciones masivas con etiquetas.
9. Operaciones masivas de actualización, eliminación y copia.
10. Auditoría ampliada.
11. Pantallas administrativas y de aprobación.
12. Pruebas de integración, rendimiento y documentación.

El primer incremento demostrable será el **diff detallado con advertencias del catálogo**, sin modificar todavía el comportamiento de permisos. El segundo añadirá la **solicitud de aprobación**. A partir de ahí, todas las operaciones manuales y masivas reutilizarán el mismo mecanismo.

## 7. Decisiones de revisión y estado (2026-10-09)

### 7.1 Decisiones cerradas

| Punto | Decisión |
|---|---|
| Catálogo global | Definiciones, reglas y valores globales: edición solo `ADMIN`. Lectura para usuarios autenticados. `PROJECT_ADMIN` solo consulta. |
| Política por defecto | `requireApproval=false`, `allowAdminSelfApproval=true`; fila ausente en `EnvironmentChangePolicy` = defaults. |
| PROJECT_ADMIN en migración | Miembro más antiguo por proyecto (`MIN(createdAt)`) → `PROJECT_ADMIN`; resto → `EDITOR`. |
| Caducidad de solicitudes | `expiresAt = createdAt + 72 horas`. |
| Tests de integración | Sin tests automatizados contra PostgreSQL: solo unitarios Jest + checklist manual (migración en base limpia, concurrencia, rollback, límites). |
| Migración | **Una sola migración aditiva** al inicio (Task 1) con todos los modelos nuevos: `ProjectRole`+`ProjectMember.role`, `EnvironmentChangePolicy`, `ChangeRequest`/`ChangeRequestItem`, `CatalogRule`, `ProjectTag`/`EnvironmentVariableTag` y columnas de `AuditLog`. Solo `ADD COLUMN`/`CREATE TABLE`; backfills como `UPDATE` puntuales. Prohibido `migrate reset` sobre datos reales. |

### 7.2 Correcciones al plan

1. La lógica `isRequiredForProject` de `EnvImportsService` (modo `SPECIFIC` no verifica el proyecto actual) se elimina en Task 3; `CatalogValidationService` será el único lugar con esa regla, alineado con `CatalogService.listValues`.
2. El diff de la Task 5 añade una categoría **`CATALOG_PRECEDENCE`** (no seleccionable): cuando existe valor canónico distinto del entrante, la importación no cambia la variable; sin esta categoría el usuario creería aplicar un cambio que el backend sobreescribirá.
3. Task 6, sin `ChangeRequest`, revalida la selección recomputando el diff al aplicar; la persistencia inmutable queda en Task 7 (`ChangeRequestItem`).
4. `applyTransfer` y `copyMissingVariable` existentes también pasan por `CatalogValidationService` y por la política de aprobación.
5. La autoaprobación se valida en el servicio (Task 7), no solo en la interfaz.
6. `ChangeRequestItem` guarda el ciphertext propio (no referencia `EnvImportEntry`, que se borra tras aplicar); `EnvImport.changeRequestId` enlaza importación con solicitud.

### 7.3 Orden de entrega por fases

1. **Fundación** — Task 1 + hotfix de permisos del catálogo.
2. **Primer incremento demostrable** — Tasks 3, 5, 6, 4 (validación + diff + selección + reglas), sin cambios de permisos adicionales.
3. **RBAC** — Task 2.
4. **Aprobaciones** — Tasks 7, 8, 9.
5. **Etiquetas y masivas** — Tasks 10, 11.
6. **Cierre** — Tasks 12, 13, 14.

Cada fase termina con `npm run typecheck && npm test && npm run build` y su demo manual. Antes de cada migración: backup con `scripts/backup.sh` y conteo de filas de `EnvironmentVariable`/`EnvironmentVariableValue` antes y después.

### 7.4 Estado

- **Fase 1 completada (2026-10-09)**: migración `20261009163702_add_change_control_and_variable_management` aplicada (conteos de datos idénticos pre/post), backfill de roles ejecutado, escritura del catálogo protegida con `@Roles(ADMIN)` y oculta en las vistas. Verificación: typecheck, 37 tests, build y smoke test HTTP 8/8.
- **Fase 2 completada (2026-10-09)**:
  - Task 3: `CatalogValidationService` (src/catalog/catalog-validation.service.ts) con reglas legacy corregidas (`SPECIFIC` verifica el proyecto actual) y nuevas (`REQUIRED`, `NON_EMPTY`, `ALLOWED_ENVIRONMENT`); códigos `EMPTY_VALUE`, `MISSING_REQUIRED`, `ENVIRONMENT_NOT_ALLOWED`, siempre `WARNING` y sin valores.
  - Task 5: diff detallado en `EnvImportsService.buildDiff` con categorías `NEW`, `UPDATED`, `UNCHANGED`, `CATALOG_PRECEDENCE`, `MISSING_FROM_FILE`, advertencias por fila y resumen completo.
  - Task 6: preview con selección (`selectedKeys`), borrado explícito de ausentes (`deleteKeys` + frase `ELIMINAR`), revalidación backend (claves desconocidas → 400), `MISSING_REQUIRED` deja de bloquear (informativo).
  - Task 4: CRUD de reglas del catálogo (`addRule`/`updateRule`/`removeRule`) con auditoría `CATALOG_RULE_*`, UI en `catalog/edit.hbs`, solo `ADMIN`.
  - Verificación: typecheck, 62 tests (+25), build, smoke E2E HTTP 24/24 (proyecto scratch creado y eliminado; conteos de datos de vuelta al baseline).
- **Fase 3 completada (2026-10-09)**:
  - Task 2: autorización granular por proyecto. Matriz central `PROJECT_ROLE_PERMISSIONS` y `permissionsFor` en `src/projects/project-permissions.ts` (`VIEWER`, `EDITOR`, `OPERATOR`, `APPROVER`, `PROJECT_ADMIN`; `ADMIN` global con todos los permisos).
  - `ProjectAccessService` (`getMemberRole`, `getPermissions`, `hasPermissions`, `assertAccess`, `assertPermissions`) y decorador `@RequireProjectPermission(...)` con `ProjectPermissionGuard`.
  - Rutas protegidas en `projects`, `variables`, `variables-comparison`, `versions`, `env-file`, `microservices` y `catalog`; validación también dentro de `VariablesService` y `EnvImportsService`.
  - UI de miembros (`views/projects/members.hbs`) con selector de rol; `ProjectsService.updateMemberRole`/`removeMember` con auditoría y salvaguarda del último `PROJECT_ADMIN`.
  - Pruebas: `project-permissions.spec.ts`, `project-access.service.spec.ts` y `project-permission.guard.spec.ts` (VIEWER no escribe, EDITOR no aprueba, OPERATOR ejecuta masivas, APPROVER aprueba, ADMIN todo, sin membresía sin acceso).
  - Verificación: typecheck, 91 tests (+29), build.
- **Fase 4 completada (2026-10-09)**:
  - Task 7: `ChangeRequestService` (`src/change-requests/change-request.service.ts`) con `submit`, `approve`, `reject`, `cancel`, `apply` y `expire`. `EnvironmentPolicyService` resuelve la política con defaults (`requireApproval=false`, `allowAdminSelfApproval=true`); `ChangeRequestCleanupService` expira solicitudes a las 72 h. Autoaprobación validada en el servicio (un `USER` nunca aprueba su propia solicitud; `ADMIN` solo si la política lo permite). `apply` idempotente, ejecución transaccional, detección de cambios concurrentes por `environmentFingerprint` y versión creada al aplicar.
  - Task 8: `EnvImportsService.apply` construye `ChangeRequestItem` (`CREATE`/`UPDATE`/`DELETE` con ciphertext propio) y delega en `submit`; `EnvImport.changeRequestId` enlaza la importación con la solicitud; el preview muestra `Solicitar aprobación`/`Aplicar` según la política y bloquea descartes cuando ya existe solicitud.
  - Task 9: `VariablesService.create`/`update` ejecutan `CatalogValidationService` (advertencias con confirmación explícita vía `confirmed`) y pasan por la política de aprobación; el fingerprint se recalcula al aplicar.
  - Controlador y vistas de solicitudes (`views/change-requests/index.hbs`, `detail.hbs`) con aprobar/rechazar/cancelar, filtros por estado y enlace desde el proyecto; nunca se exponen valores. `AuditEntry` extendido con `requestId`, `result`, `ipAddress`, `userAgent`, `approvedById`, `beforeFingerprint`, `afterFingerprint` y `changeRequestId`.
  - Pruebas: `change-request.service.spec.ts` (15 tests: submit directo/pendiente, autoaprobación USER/ADMIN, rechazo, apply idempotente, concurrencia, expiración) y `env-imports.service.spec.ts` reescrito para el nuevo flujo.
  - Verificación: typecheck, 106 tests (+15), build, smoke E2E HTTP 21/21 (import directo, política de aprobación, solicitud, autoaprobación ADMIN, versión, auditoría, listado y limpieza). Contenedor `envuelto-environment-manager` reconstruido y desplegado.
- **Fase 5 completada (2026-10-09)**:
  - Task 10: `TagsService` (`src/tags/`) con CRUD de etiquetas y asignación/desasignación a variables (unicidad por proyecto, no asociar etiquetas de otro proyecto, borrado sin eliminar variables, auditoría `TAG_*`/`VARIABLE_TAG_*`), `TagsController` y vista `views/tags/index.hbs`. Búsqueda y filtros paginados en `VariablesService.list` (`search`, `tagId`, `hasValue`, `hasCatalogValue`, `sensitive`, `required`, `warnings`, `updatedFrom/To`, `sort`, `order`, `page`/`pageSize` con tope 100) sin descifrar valores: usa `valueFingerprint` y `CatalogValidationService.validateMetadata` (nuevo método sin valor). Vista `views/variables/index.hbs` con filtros, etiquetas, badges de estado y paginación.
  - Task 11: `BulkOperationsService` (`src/bulk/`) con `preview`/`apply` para `TAG_ADD`, `TAG_REMOVE`, `UPDATE` (.env parcial), `DELETE` (frase `ELIMINAR`) y `COPY`; valida pertenencia al proyecto/ambiente, rechaza claves no seleccionadas, detecta conflictos en el destino, aplica precedencia de catálogo y limita a 100 variables. `ChangeRequestService.applyInternal` extendido con `TAG_ADD`, `TAG_REMOVE` y `COPY`; la copia se aplica en el ambiente destino y solo se crea versión cuando cambian valores. `BulkController` y vista `views/bulk/preview.hbs`; selección de filas en el listado. Helpers Handlebars añadidos (`gt`, `lt`, `inc`, `dec`, `array`).
  - Pruebas: `tags.service.spec.ts` (10), `variables-list.service.spec.ts` (6) y `bulk.service.spec.ts` (11).
  - Verificación: typecheck, 133 tests (+27), build, smoke E2E HTTP 20/20 (etiquetas, búsqueda/filtros, TAG_ADD, UPDATE, rechazo de claves extra, COPY a DEVELOP, DELETE con/sin confirmación y limpieza). Contenedor `envuelto-environment-manager` reconstruido y desplegado.
- **Trabajo de UI/UX (2026-10-09, fuera de las fases del plan)**:
  - Sistema de diseño en `public/styles.css` (tokens de color, tipografía, sombras, foco accesible, tablas, chips, paginación, estados vacíos, responsive) compatible con las vistas existentes.
  - Rediseño de `views/variables/index.hbs`: header con jerarquía de acciones, búsqueda prominente, filtros en disclosure, tabla con selección masiva/“seleccionar todo”, chips de etiquetas con menú por fila, pills de estado, fechas localizadas, paginación y empty state. Interacción en `public/variables.js`.
  - Rediseño de `views/projects/index.hbs`: header, búsqueda en vivo (`public/projects.js`), tarjetas con chips por ambiente y conteo de variables, total por proyecto y fecha de actualización. `ProjectsService.listForUser` ahora incluye `_count.variables` por ambiente.
  - Helper Handlebars `datetime` en `src/main.ts`.

---

## 8. Pendientes (2026-10-09)

### 8.1 Fase 6 — Cierre (no iniciada)

**Task 12 — Auditoría ampliada y consulta de auditoría**
- Poblar el contexto por request (request ID, IP, User-Agent) desde un middleware y propagarlo a `AuditService.record` (el `AuditEntry` ya soporta los campos, pero hoy no se rellenan).
- Registrar de forma consistente: preview, importación recibida, creación/aprobación/rechazo/aplicación de solicitudes, fallos, creación/modificación/eliminación de variables, etiquetas, exportaciones y cambios de roles/políticas, con códigos de acción unificados.
- Pantalla de auditoría con filtros (fecha, actor, acción, proyecto, ambiente, resultado, request ID, solicitud) y export CSV con protección contra CSV injection.
- Documentar la retención de la auditoría.

**Task 13 — Interfaces de aprobación y administración**
- **Edición de la política de aprobación por ambiente desde la UI**: hoy `EnvironmentPolicyService.upsert` existe pero no hay endpoint ni vista; solo se puede fijar por base de datos.
- Pantallas completas: detalle de solicitud con **diff** (hoy solo lista claves/acciones), historial de aprobaciones y pulido de la lista de solicitudes.
- Badges de estado, botones deshabilitados según permisos y mensajes diferenciados para warnings, rechazo, expiración y conflictos concurrentes.
- Navegación coherente desde el proyecto hacia todas las pantallas administrativas.

**Task 14 — Validación integrada, rendimiento y despliegue**
- Checklist manual de integración contra la base de desarrollo: migración en base limpia, restricciones, transacciones, índices y rollback.
- Pruebas manuales de concurrencia (dos solicitudes sobre el mismo ambiente) y de límites de `.env`, cantidad de elementos y paginación.
- Actualizar `README.md` con roles, políticas, flujo de aprobación, reglas del catálogo, operaciones masivas, retención y rollback.

### 8.2 UI/UX pendiente

- Aplicar el mismo tratamiento visual a: detalle de proyecto (`views/projects/show.hbs`), catálogo (`views/catalog/*`), versiones (`views/versions/*`), importación (`views/env-file/*`), solicitudes (`views/change-requests/*`), etiquetas (`views/tags/index.hbs`), microservicios y formularios.
- Migrar las confirmaciones de acciones destructivas: el CSP (`script-src-attr 'none'`) bloquea los `onsubmit="confirm(...)"` actuales; moverlas a JS externo (`public/*.js`) o a un patrón sin `confirm()`.

### 8.3 Deuda técnica a evaluar

- `VariablesService.remove` (eliminación individual) **no pasa por la política de aprobación**; solo la pasan `create`, `update` y las operaciones masivas. Decidir si la eliminación individual debe requerir aprobación.
- La búsqueda de variables aplica filtros de metadatos en memoria (sin descifrar valores) tras cargar las variables del ambiente; aceptable al volumen actual, revisar si crece.
- `applyTransfer`/`copyMissingVariable` (transferencias legacy) crean versión y auditoría, pero conviene unificarlas con el flujo de `ChangeRequest` para trazabilidad completa.
