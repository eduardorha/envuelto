<p align="center">
  <img src="public/github-cover.jpg" alt="ENVuelto · Environment Manager" width="880">
</p>

# ENVuelto · Environment Manager

A server-rendered environment variable manager for workspaces, projects, environments and encrypted environment variables.

The application uses **SQLite in a single file**, so the entire database travels with the project and doesn't need an external PostgreSQL server.

Repository: [github.com/eduardorha/envuelto](https://github.com/eduardorha/envuelto) · License: [MIT](LICENSE).

## 🚀 Key Features

- 📁 **Workspaces** that group projects.
- 📁 **Configurable environments** per project, inherited from workspace templates: `develop`, `staging` and `production` by default, plus custom environments like `pre-production`.
- 🔒 **Encrypted variables at rest**; values are never displayed in listings.
- 📋 **Canonical variable catalog**, rules and per-environment values.
- 📜 **Version history** that can be restored and operation audit trail.
- 📥 **Import, download and clipboard copy** of `.env` files.
- 🔄 **Bulk operations** with preview.
- 📝 **Change requests** with approval flow.
- 🛰️ **Multi-instance integrations** with S3, Google Drive, SMTP, Webhook, Slack and Microsoft Teams; S3 and Google Drive support project and environment destinations.
- 🏷️ **Tags** per project and on environment variables.
- 🏗️ **Project and workspace deletion** with confirmation and cascaded deletion.
- 👤 **User profile** with password change and session management.
- 💾 **Full downloadable backup** and restoration from the admin interface.
- 📱 **Responsive interface** with light/dark mode and persistent navigation between environments.

## 🛠️ Stack

- Node.js 22.12+
- NestJS 11
- Prisma 7 + SQLite with `@prisma/adapter-better-sqlite3`
- TypeScript 6
- Handlebars (server-side rendering)
- HTTP compression (`compression`) and security headers with Helmet

> NestJS 12, TypeScript 7 and `express-handlebars@10` are pending due to runtime and tooling requirements: Nest 12 with Jest requires Node 24.9+, TypeScript 7 is not yet compatible with `ts-jest`, and `express-handlebars@10` requires Node 26.14+.

## ⚙️ Quick Start

Clone the repository if you haven't already:

```bash
git clone https://github.com/eduardorha/envuelto.git
cd envuelto
```

1. Copy the example file and adjust values:

```bash
cp .env.example .env
```

In PowerShell:

```powershell
Copy-Item .env.example .env
```

Generate a new `MASTER_ENCRYPTION_KEY` (64 hexadecimal characters), change `SEED_ADMIN_PASSWORD` and, for production, set `CSRF_SECRET` and `MFA_RECOVERY_PEPPER`.

2. Install dependencies and prepare the database:

```bash
npm ci
npm run prisma:generate
npm run db:setup
```

`db:setup` applies migrations, runs backfills and creates the admin user, the **General** workspace and the demo project.

3. Start the application:

```bash
npm run start:dev
```

The application is available at <http://localhost:3020>. The port is controlled by `PORT` in `.env` (if not defined, the default value is `3000`).

### Seed Credentials

The seed creates the administrator indicated by `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD`, the **General** workspace and a demo project `demo-project` with the three default environments.

`.env.example` ships with `SEED_ADMIN_EMAIL=admin@example.com` and `SEED_ADMIN_PASSWORD=ChangeMe123!`, but the seed refuses to run while the password is still the example value: set your own before running `db:setup` or `prisma:seed`.

Change these credentials before using the application outside of development.

> **Do not run `prisma:seed` in production.** The seed resets the administrator password to `SEED_ADMIN_PASSWORD` and is disabled when `NODE_ENV=production`. Create administrators through **Administration → Users** instead.

## 📁 Workspaces, Projects and Environments

The application hierarchy is:

```text
Workspace (Personal)
└── Project (ENVuelto)
    └── Environment (develop, staging, production, pre-production…)
        └── Variables
```

- A **workspace** groups projects by context: personal, work, clients, etc.
- Each **project** belongs to a workspace and can be moved between workspaces from **Configure project**.
- New projects inherit the environment templates of their workspace (`develop`, `staging` and `production` by default). From the project page you can create additional environments with the identifier and label you want (for example `pre-production`). An `ADMIN` can add templates on the workspace page; they are copied to existing projects and inherited by new ones.
- The environment identifier is used in URLs and catalog rules; the label is only for display. Environments are sorted by their position and quick transfers advance to the next environment.
- An environment can only be deleted if it has no variables and if the project retains at least one other environment.
- Each environment has an explicit **protected** flag (`isProtected`), editable only by `ADMIN`. `EDITOR` users cannot read or modify variables, versions, imports, comparisons or bulk operations in protected environments (default: `production`). Access checks use only that flag, never the name or label.
- Variable comparison uses the first two environments of the project according to their position.
- **Deleting a project** also deletes its environments, variables, version history, microservices, tags, members, imports and change requests.
- **Deleting a workspace** deletes in cascade all its projects and associated data.

Projects that already existed before this hierarchy are automatically assigned to the **General** workspace during migration.

## 🗑️ Deletion and Warnings

Delete actions are available only for `ADMIN` users:

- **Project:** from **Configure project** → **Delete project**. The screen shows how many environments, variables and microservices will be lost.
- **Workspace:** from the workspace page → **Delete workspace**. The screen shows how many projects, environments and variables will be lost.

Both actions require explicit confirmation, indicate they cannot be undone and leave a `PROJECT_DELETED` or `WORKSPACE_DELETED` record in the audit.

## 👤 Profile and Password Change

Each authenticated user can open their profile from the user card in the sidebar or directly at <http://localhost:3020/profile>.

The `POST /profile/password` form requires:

- The current password to confirm identity.
- A new password between 12 and 128 characters, with at least one uppercase letter, one lowercase letter, one digit and one symbol.
- An exact match confirmation.
- That the new password be different from the current.

The password is stored as Argon2id hash. When updating it:

- Other active sessions of the user are closed; the current session remains open.
- The `PASSWORD_CHANGED` event is recorded in the audit.
- A confirmation is shown when returning to `/profile`.

The profile also shows the email, role, status and account dates. It doesn't allow changing the email or user role.

### MFA TOTP

From **My profile → Two-step verification** each user can activate MFA with a TOTP-compatible authenticator application:

1. The app generates a secret and shows a QR code and the manual key.
2. The user confirms with a 6-digit code.
3. **10 single-use recovery codes** are shown. They are only displayed once.

The TOTP secret is stored encrypted with `MASTER_ENCRYPTION_KEY`. Recovery codes are stored as salted and peppered hashes (`MFA_RECOVERY_PEPPER`) and marked as used when consumed.

With MFA active:

- Login asks for the code after validating the password. The challenge expires in `MFA_CHALLENGE_TTL_MINUTES` and locks after `MFA_MAX_ATTEMPTS` attempts.
- MFA failures are tracked per user account (not just per IP) and feed the same progressive lockout as login failures (thresholds derived from `LOGIN_MAX_FAILURES`).
- Changing the password requires an MFA code.
- Downloading or importing backups requires an MFA code in addition to the current password.
- Regenerating or disabling MFA requires current password and MFA code.
- Events `MFA_ENABLED`, `MFA_DISABLED`, `MFA_CHALLENGE`, `MFA_FAILED` and `MFA_RECOVERY_REGENERATED` appear in the access audit.

MFA key rotation also re-encrypts MFA secrets.

With `MFA_REQUIRED_FOR_ADMINS=true`, an administrator without MFA can only access `/profile` to configure it; the rest of routes redirect to the profile. It is recommended to activate it in production.

With `MFA_REQUIRED_FOR_SSO_ADMINS=true`, an administrator who signs in through SSO but has not configured local MFA can only access `/profile` (plus session management, logout, language and health endpoints) until MFA is configured.

## 🔐 SSO OIDC

An `ADMIN` can configure an OpenID Connect provider in **Administration → SSO**:

- **Issuer:** URL of the OIDC issuer; discovered at `/.well-known/openid-configuration`.
- **Client ID / Client Secret:** credentials of the application in the IdP.
- **Redirect URI:** normally `https://tu-dominio/auth/oidc/callback`. If left blank, `APP_BASE_URL` is used.
- **Scopes:** by default `openid profile email`.
- **Allow local login:** keeps the password form as fallback.
- **Auto-provisioning:** creates the user if the email is verified and doesn't exist locally.
- **Admin group claim and value:** promotes to `ADMIN` when the claim contains the configured value.

The flow uses Authorization Code + PKCE (S256), `state` and `nonce`. The `state` is linked to an httpOnly cookie, saved as hash and is single-use. Only accounts are linked or users are created if the IdP returns `email_verified=true`.

Sessions started by SSO are marked as `authMethod=sso` and are not affected by `MFA_REQUIRED_FOR_ADMINS`; it is assumed that the provider applies its own authentication policy. Local MFA still applies to password login.

Example for Keycloak:

```text
Issuer:       https://keycloak.example.com/realms/envuelto
Client ID:    envuelto
Redirect URI: https://envuelto.example.com/auth/oidc/callback
```

> Configure `APP_BASE_URL` in production so the callback doesn't depend on the `Host` header and add the same Redirect URI in the provider.

## 🌍 Environment Variables

| Variable | Description | Example | Updated |
| --- | --- | --- | --- |
| `NODE_ENV` | Runtime environment | `development` | |
| `PORT` | HTTP port | `3020` | |
| `APP_BASE_URL` | Absolute public URL for SSO callbacks | `https://envuelto.example.com` | |
| `DATABASE_URL` | SQLite file path, relative to `prisma/schema.prisma` | `file:../data/environment.db` | |
| `SESSION_TTL_DAYS` | Session duration in days | `7` | |
| `SESSION_COOKIE_NAME` | Session cookie name | `env_session` | |
| `CSRF_COOKIE_NAME` | httpOnly CSRF binding cookie to sign the token | `env_csrf` | |
| `CSRF_SECRET` | Dedicated 64-char hex key for signing CSRF tokens; separate from `MASTER_ENCRYPTION_KEY` | `cambiar-por-clave-csrf-de-64-hex` | |
| `COOKIE_SECURE` | Require HTTPS for cookies | `false` in development ✅ `true` in production | |
| `TRUST_PROXY` | Trust in reverse proxy headers: `false`, number of hops or list of IP/CIDR | `false` in local; `1` with a proxy | |
| `RATE_LIMIT_MAX` | Requests per IP allowed by the global rate limit (all routes) | `200` | |
| `RATE_LIMIT_WINDOW_MINUTES` | Global rate limit window, in minutes | `15` | |
| `ALLOW_PRIVATE_INTEGRATION_TARGETS` | Allow integrations to connect to loopback/private/link-local addresses (S3 local/LocalStack, local SMTP). Keep `false` in production to block SSRF | `false` | |
| `LOGIN_RATE_LIMIT_MAX` | `POST /login` and `POST /login/mfa` attempts allowed per IP and window | `10` | |
| `LOGIN_RATE_LIMIT_WINDOW_MINUTES` | Login rate limit window, in minutes | `15` | |
| `LOGIN_MAX_FAILURES` | Failures per IP + email before progressive lockout | `5` | |
| `LOGIN_FAILURE_WINDOW_MINUTES` | Login failure counting window, in minutes | `15` | |
| `AUTH_EVENT_RETENTION_DAYS` | `AuthEvent` retention days; `0` disables cleanup | `90` | |
| `AUDIT_LOG_RETENTION_DAYS` | `AuditLog` retention days; `0` disables pruning. Chain verification tolerates a pruned prefix | `0` | |
| `MFA_COOKIE_NAME` | httpOnly MFA challenge cookie | `env_mfa` | |
| `MFA_CHALLENGE_TTL_MINUTES` | MFA challenge validity when logging in | `10` | |
| `MFA_PENDING_TTL_MINUTES` | MFA pending configuration validity | `15` | |
| `MFA_MAX_ATTEMPTS` | Allowed attempts in the MFA challenge | `5` | |
| `MFA_REQUIRED_FOR_ADMINS` | Forces administrators to configure MFA before using the app | `false` | |
| `MFA_REQUIRED_FOR_SSO_ADMINS` | Forces SSO-authenticated administrators to also configure local MFA | `false` | |
| `MFA_RECOVERY_PEPPER` | Pepper (64 hex chars) used to hash MFA recovery codes; mandatory in production | `cambiar-por-pepper-de-64-caracteres` | |
| `SSO_COOKIE_NAME` | httpOnly OIDC `state` cookie | `env_oidc` | |
| `SSO_STATE_TTL_MINUTES` | OIDC `state` validity | `10` | |
| `MASTER_ENCRYPTION_KEY` | Current 64-character hex key for encrypting secrets | Obligatory in `KEY_PROVIDER=local` | ✅ Generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `MASTER_ENCRYPTION_KEY_ID` | Identifier of the current key (`keyId` of the payload) | `k1` | |
| `MASTER_ENCRYPTION_KEYS` | JSON with old keys only for decrypting | `{"k0":"<64 hex>"}` | |
| `FINGERPRINT_KEY` | Stable key for fingerprints; don't change when rotating encryption key | Same as previous key | |
| `KEY_PROVIDER` | Key provider: `local`, `vault` or `aws-kms` | `local` | |
| `VAULT_ADDR`, `VAULT_TOKEN`, `VAULT_TRANSIT_KEY`, `VAULT_WRAPPED_DEK` | Vault Transit configuration | Only with `KEY_PROVIDER=vault` | |
| `AWS_KMS_KEY_ID`, `AWS_KMS_WRAPPED_DEK`, `AWS_REGION` | AWS KMS configuration | Only with `KEY_PROVIDER=aws-kms` | |
| `BACKUP_MAX_SIZE_MB` | Maximum size of a backup file that can be imported (max. 2048) | `512` | |
| `BACKUP_PASSPHRASE` | Password of the CLI backup/restore scripts (min. 12) | Only CLI, not used by the web | |
| `SEED_ADMIN_EMAIL` | Administrator seed email | `admin@example.com` | |
| `SEED_ADMIN_PASSWORD` | Administrator seed password | Must not be `ChangeMe123!` | ✅ Remove in production |

### Key Rotation (keyring)

New payloads use `keyId` (`v2`). The app can decrypt:

- `v2` payloads with the current key or any key from `MASTER_ENCRYPTION_KEYS`.
- `v1` old payloads with the current key or keys from the keyring.

Recommended procedure:

1. Generate a new 64-hex key and an identifier, for example `2027-06`.
2. Stop the application and update `.env`:

```env
MASTER_ENCRYPTION_KEY_ID=2027-06
MASTER_ENCRYPTION_KEY=<new-64-hex-key>
MASTER_ENCRYPTION_KEYS={"2026-12":"<previous-64-hex-key>"}
FINGERPRINT_KEY=<stable-64-hex-key>
```

`FINGERPRINT_KEY` should be the same as before. If not defined, `MASTER_ENCRYPTION_KEY` is used; when migrating to KMS/Vault it is convenient to fix it to the previous key so fingerprints don't change.

3. Start the application.
4. Check the state:

```bash
npm run keys:reencrypt -- --dry-run
```

5. Execute the real re-encryption. The script asks for confirmation (type `REENCIFRAR`), creates a backup in `backups/`, re-encrypts and verifies everything:

```bash
npm run keys:reencrypt
```

6. Check **Administration → Keys**, try login, variables, integrations, MFA and SSO.
7. When everything works, remove the old key from `MASTER_ENCRYPTION_KEYS`.

You can also check the state in **Administration → Keys**, which shows the provider, current key, keyring and how many payloads are still pending.

### KMS / Vault

The DEK can be obtained from an external provider at startup:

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

In both cases the DEK is unwrapped at startup and not displayed in the interface. Old keys remain in `MASTER_ENCRYPTION_KEYS` for decrypting historical data; execute `keys:reencrypt` before removing them.

### Scheduled Rotation

Key re-encryption can be scheduled with cron or a systemd timer **after** adding the new key and restarting the app:

```cron
0 3 * * 0 cd /opt/envuelto && npm run keys:reencrypt -- --yes >> logs/key-rotation.log 2>&1
```

Key generation and change in `.env` should be a controlled operation; it is not automated from the application to avoid losing access if the process fails.

### Access Audit and Progressive Lockout

Every correct login, failed login and logout is saved in the `AuthEvent` table with email, IP, `user-agent` and `X-Request-Id`. The app reuses the incoming `X-Request-Id` only if it has a safe format; if not, it generates a new one and returns it in the response.

The `POST /login` rate limit is applied by IP. Additionally, after `LOGIN_MAX_FAILURES` failures for the same IP + email within the configured window, the login responds `429` with `Retry-After` and a progressive lockout (1, 5 and 15 minutes). Failures expire on their own, so an account never gets permanently locked. A correct login does not delete audit events.

Administrators can review events in **Administration → Audit**, filter by type, email, IP and dates, and export them to CSV. The export neutralizes formulas and is recorded in the audit. Events older than `AUTH_EVENT_RETENTION_DAYS` are deleted at startup and every 24 hours; `0` disables that cleanup.

Behind nginx, Traefik or a load balancer, configure `TRUST_PROXY` with the number of hops or with the IP/CIDR of the real proxy. Never use `TRUST_PROXY=true`: it would allow forging `X-Forwarded-For` and bypassing the rate limit.

### CSRF Protection

Forms send a token signed with HMAC-SHA256 and linked to the current session. The token is only accepted in the form body or the `X-CSRF-Token` header; it is no longer accepted in the URL. The `env_csrf` cookie is `httpOnly` and only stores the anonymous binding prior to login. At login and logout the binding is rotated, so previous tokens become invalid.

Multipart forms (importing `.env` and analyzing backups) are validated with a Multer interceptor. Only those two routes may differ validation; any other multipart request is rejected.

## 🗄️ SQLite Database

The URL `file:../data/environment.db` is relative to `prisma/schema.prisma`, so the actual file lives in:

```text
data/environment.db
```

Prisma 7 uses `prisma.config.ts`, the `prisma-client` generator in CommonJS mode and the `@prisma/adapter-better-sqlite3` adapter. The generated client lives in `src/generated/prisma` and is not versioned: execute `npm run prisma:generate` after `npm ci` or when changing the schema.

The application creates the directory if it doesn't exist and applies these PRAGMAs on connect:

- `journal_mode = WAL` to allow concurrent reads during writes.
- `busy_timeout = 5000` to tolerate brief locks.
- `foreign_keys = ON` to maintain referential integrity.
- `synchronous = NORMAL`, the recommended setting with WAL (one fsync per checkpoint, not per commit).
- `cache_size = -64000` (64 MiB) and `mmap_size = 268435456` (256 MiB) to reduce read I/O.

With WAL, auxiliary files `environment.db-wal` and `environment.db-shm` may appear. They are part of the database while the application is running.

### Moving the database to another computer

1. Stop the application so WAL consolidates.
2. Copy the complete `data/` directory.
3. Copy the `.env` with the same keys (`MASTER_ENCRYPTION_KEY`, `MASTER_ENCRYPTION_KEY_ID`, `MASTER_ENCRYPTION_KEYS` and `FINGERPRINT_KEY`).
4. Execute `npm run prisma:generate`, `npm run prisma:deploy` and start the application.

Keys are not stored in the database. Without the keyring and the correct `FINGERPRINT_KEY`, encrypted values cannot be decrypted and fingerprints stop matching.

### Resetting the database

> This deletes all workspaces, projects, environments, variables, users and history.

Stop the application, delete the files in `data/` and prepare the database again:

```bash
rm -f data/environment.db data/environment.db-wal data/environment.db-shm
npm run db:setup
```

In PowerShell:

```powershell
Remove-Item data\environment.db* -Force -ErrorAction SilentlyContinue
npm run db:setup
```

## 📦 Available Scripts

| Command | Description |
| --- | --- |
| `npm run start:dev` | Development server with reload |
| `npm run start:debug` | Development server with debugger and reload |
| `npm run build` | Compiles the application |
| `npm run start` | Runs the compiled application |
| `npm run typecheck` | Checks types with TypeScript |
| `npm test` | Runs tests |
| `npm run test:watch` | Runs tests in watch mode |
| `npm run bench:load` | Runs the load benchmark against a running server and checks latency budgets |
| `npm run prisma:generate` | Generates Prisma Client in `src/generated/prisma` |
| `npm run prisma:migrate` | Creates and applies a migration (prompts for a name) and regenerates the client |
| `npm run prisma:deploy` | Applies pending migrations |
| `npm run db:setup` | Generates client + migrations + backfills + seed |
| `npm run db:backup` | Creates an encrypted SQLite backup |
| `npm run db:restore -- ruta` | Restores an encrypted backup or an old `.db` |
| `npm run rotate:master-key` | Legacy rotation of a single key (old bases) |
| `npm run keys:reencrypt` | Re-encodes with the current keyring and verifies values |
| `npm run prisma:seed` | Creates or updates the administrator and demo project |
| `npm run prisma:catalog-backfill` | Recalculates derived catalog data |
| `npm run prisma:variables-fingerprint-backfill` | Regenerates variable fingerprints |

## 💾 Backups and Restoration

The backup uses `VACUUM INTO`, obtaining a complete and consistent copy even with the application running and the base in WAL mode. It doesn't require `sqlite3` or Docker.

### Backups from the interface

An `ADMIN` user can open <http://localhost:3020/admin/backups> to:

- Download an encrypted SQLite backup.
- Upload an `.envuelto-backup` encrypted (or an old `.db`), review its content and replace the system completely.

The download is made by `POST` and requires:

- The current account password (or a valid MFA code for accounts signed in through SSO), to re-authenticate the operation.
- A backup password of at least 12 characters, repeated to avoid errors.

The file is encrypted with AES-256-GCM and a key derived with scrypt. The backup password is not saved in the base or in the session; without it the file cannot be recovered. The backup is created with `VACUUM INTO`, encrypted and the temporary plain file is immediately deleted.

The import validates the header, integrity, foreign key references, migrations, table structure, `MASTER_ENCRYPTION_KEY` and that at least one active administrator exists. If the backup is encrypted, it is decrypted to a temporary with `600` permissions that is deleted at the end of the analysis or import. Old `.db` files are accepted with a warning that they are not encrypted.

When confirming the import:

- All current data is replaced, including users, hashed passwords, encrypted variables and integrations.
- `REEMPLAZAR` must be written, the current administrator password (or an MFA code for SSO accounts), and if the backup is encrypted, the backup password.
- A local copy of the previous database is automatically saved as `data/environment.db.before-import-<date>` (with the `.envuelto-backup` extension when it is encrypted with the same backup password). In imports without a password, the copy remains unencrypted with `600` permissions.
- The operation is saved in `data/restore.log` and, if the user exists in the backup, in the audit.
- All sessions are closed and the user is redirected to login.

The uploaded file is temporarily saved in `data/backup-imports/` and deleted on import completion or after 24 hours. Maximum size is controlled with `BACKUP_MAX_SIZE_MB`.

> Restoration from the interface only accepts backups of the same schema version. For old backups, stop the application and use `npm run db:restore` followed by `npm run prisma:deploy`.

### Console Backup

Files are also generated by the scripts. The password is passed through `BACKUP_PASSPHRASE`:

```bash
BACKUP_PASSPHRASE="a-long-password" npm run db:backup
```

Files are saved in `backups/` with a name similar to `environment-2026-10-21T14-15-12-279Z.envuelto-backup`. You can change the destination with `BACKUP_DIR`:

```bash
BACKUP_DIR=/secure/backups BACKUP_PASSPHRASE="..." npm run db:backup
```

In PowerShell:

```powershell
$env:BACKUP_DIR = "D:\backups\envuelto"
$env:BACKUP_PASSPHRASE = "una-contraseña-larga"
npm run db:backup
```

### Restoring a backup from the console

1. Stop the application and the container if it's in Docker.
2. Restore the file:

```bash
BACKUP_PASSPHRASE="a-long-password" npm run db:restore -- backups/environment-2026-10-21T14-15-12-279Z.envuelto-backup
```

The script detects if the file is encrypted. It also accepts old `.db` files without password, but shows a warning. It conserves the current base as `data/environment.db.before-restore` and deletes `-wal` and `-shm` files to avoid inconsistent states.

3. Restart the application.

Backups contain encrypted secrets and personal data. Store them with restricted permissions, keep the backup password separately and also keep the `MASTER_ENCRYPTION_KEY`: without both the secrets cannot be recovered.

## 🐳 Docker Compose

The `docker-compose.yml` defines the `environment-manager` service, publishes the application at <http://localhost:3020> (bound to `127.0.0.1`, so use a reverse proxy with TLS for external access) and shares the SQLite database via the bind mount `./data:/app/data`.

### Prepare and start

1. Create the `.env` and configure `PORT=3020`, `MASTER_ENCRYPTION_KEY` and the seed credentials. For a production deployment also set `NODE_ENV=production`, `COOKIE_SECURE=true`, `TRUST_PROXY`, `CSRF_SECRET` and `MFA_RECOVERY_PEPPER` (see Security in Production).
2. Prepare the database from the host (migrations don't run during build):

```bash
npm ci
npm run prisma:generate
npm run prisma:deploy
npm run prisma:catalog-backfill
npm run prisma:variables-fingerprint-backfill
npm run prisma:seed
```

In a new installation, `npm run db:setup` does the same in a single step. In an existing base, execute only `npm run prisma:deploy`; avoid the seed if you don't want to reset the administrator password with the value of `SEED_ADMIN_PASSWORD`.

3. Build and start the container:

```bash
docker compose up --build -d
```

The container is named `envuelto-environment-manager`. The healthcheck queries `GET /health` every 30 seconds.

### Recompile after changes

```bash
docker compose up --build -d --force-recreate environment-manager
```

To ignore build cache:

```bash
docker compose build --no-cache environment-manager
docker compose up -d --force-recreate environment-manager
```

### Logs and state

```bash
docker compose ps
docker compose logs -f environment-manager
```

You can also consult the container directly:

```bash
docker logs -f envuelto-environment-manager
```

### Port 3020 occupied

If Docker shows `bind: address already in use`, identify the process:

```bash
# Linux
sudo ss -ltnp | grep ':3020'
docker ps --filter publish=3020
```

```powershell
# Windows
Get-NetTCPConnection -LocalPort 3020
```

Stop only the previous instance of ENVuelto and run again `docker compose up --build -d --force-recreate environment-manager`.

### Notes on the bind mount

- The container writes in `./data`; in Linux, if files remain owned by `root`, adjust the owner to be able to execute backups and migrations from the host.
- Run **one single instance** of the application over the SQLite file. Do not scale replicas sharing the same base.
- The healthcheck of the compose assumes `PORT=3020`. If you change the port in `.env`, also update `ports` and the healthcheck in `docker-compose.yml`.

## 📦 Migrations

Migrations are in `prisma/migrations`. The initial one is `20261021141324_init`; the most recent ones add protected environments (`20261218170000_environment_is_protected`), the MFA recovery-code salt, the audit-log hash chain and its `createdAt` index. Old PostgreSQL migrations were kept in `prisma/legacy-postgresql/migrations` only as historical reference; **they are not applied** with Prisma.

To create a new migration in development (Prisma prompts for a name and the client is regenerated):

```bash
npm run prisma:migrate
```

To pass the name non-interactively, call Prisma directly and regenerate afterwards:

```bash
npx prisma migrate dev --name description_of_the_change
npm run prisma:generate
```

To apply migrations in a deployed environment:

```bash
npm run prisma:deploy
```

Apply migrations before starting a new version of the application.

## 📊 Report of variables with repeated values

Available for `ADMIN` users from the projects page or directly at:

```text
/reports/duplicate-variables
```

Allows selecting a workspace and any of the configured environments (`develop`, `staging`, `production`, `pre-production`, etc.), plus searching by project name, slug or variable. Groups variables with the same value in at least two projects and distinct names. The screen and the CSV do not show values, masked values or fingerprints.

### Fingerprint backfill

Existing variables must have `valueFingerprint` for the report to be complete. After updating an old base:

```bash
npm run prisma:deploy
npm run prisma:variables-fingerprint-backfill
npm run prisma:generate
npm run build
```

The backfill decrypts each value only in memory to calculate an HMAC with `FINGERPRINT_KEY` (or `MASTER_ENCRYPTION_KEY` if not defined); it does not print or persist plain values. New variables, edited, imported, transferred, propagated from catalog or restored automatically maintain their fingerprint.

Don't change `FINGERPRINT_KEY`: fingerprints must remain stable. To rotate the encryption key use the keyring and `npm run keys:reencrypt`.

## 🔌 Integrations

They are configured from `/admin/integrations` with an `ADMIN` user. Credentials and configurations are encrypted before saving, and several instances of the same type can be created.

### Implemented Types

| Type | Use | Main Configuration |
| --- | --- | --- |
| **S3 / S3-compatible** | `.env` file delivery | `region`, `bucket`, `prefix`, optional credentials, `endpoint` for MinIO/LocalStack |
| **Google Drive** | `.env` file delivery | `mode` (`service_account` or `oauth`), `folderId` and OAuth credentials |
| **SMTP** | `.env` file delivery by email | `host`, `port`, `secure`, `user`, `password`, `from` |
| **Webhook** | System event notifications | `url`, `secret` optional HMAC, `events`, `timeoutMs` |
| **Slack** | Notifications in Slack | `webhookUrl`, `events`, optional `channel` |
| **Microsoft Teams** | Notifications in Teams | `webhookUrl`, `events` |

### Project and Environment Destinations

S3 and Google Drive admit destinations with scope:

- `GLOBAL`: default configuration.
- `PROJECT`: project-specific configuration.
- `ENVIRONMENT`: environment-specific configuration.

Priority is `ENVIRONMENT > PROJECT > GLOBAL`. Destinations are managed from `/admin/integrations/:id/targets`. Examples:

```json
{"prefix":"envuelto/mi-proyecto/develop"}
{"folderId":"google-drive-folder-id"}
```

If a specific destination is not defined, the main integration configuration is used.

### Notifications

Webhook, Slack and Teams send system events without including variable values:

- `change_request.created`
- `change_request.approved`
- `change_request.rejected`
- `change_request.applied`

The generic webhook can sign the payload with HMAC via `secret`. Events are configured in the `events` field.

### Configuration Examples

#### S3

```json
{"region":"us-east-1","bucket":"private-env-files","prefix":"environment-files"}
```

For LocalStack or other S3 compatible:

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

#### Generic Webhook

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

> Additional integration types (SFTP, WebDAV, Vault, AWS Secrets Manager/SSM, GitHub Actions, GitLab CI)
> are planned in `docs/integrations-multi-provider-plan.md` but not implemented in the interface.
> OIDC/SSO and MFA, also mentioned in that plan, are already available from **Administration → SSO**
> and **My profile**.

## 🔒 Security in Production

### Required environment variables

The following variables are **mandatory** when `NODE_ENV=production`; the application refuses to start if they are missing or insecure:

| Variable | Requirement |
|----------|-------------|
| `NODE_ENV` | Must be `production` |
| `COOKIE_SECURE` | Must be `true` |
| `TRUST_PROXY` | Must be set to the real proxy hops or IP/CIDR; never `true` |
| `CSRF_SECRET` | 64 hexadecimal characters; dedicated key for signing CSRF tokens |
| `MFA_RECOVERY_PEPPER` | 64 hexadecimal characters; pepper used to hash MFA recovery codes |
| `MASTER_ENCRYPTION_KEY` | Must not be the example key |
| `FINGERPRINT_KEY` | Must not be the example key |
| `SEED_ADMIN_PASSWORD` | Must not be the example password |

### Security checklist

- ✅ Use `NODE_ENV=production`, `COOKIE_SECURE=true` and HTTPS behind a reverse proxy.
- ✅ Configure `TRUST_PROXY` with the real proxy hops or IP/CIDR; never `true`. Required in production.
- ✅ Keep `RATE_LIMIT_MAX`, `LOGIN_RATE_LIMIT_MAX` and `LOGIN_MAX_FAILURES` at reasonable values and review `AuthEvent` for failure spikes.
- ✅ Change `MASTER_ENCRYPTION_KEY`, `MASTER_ENCRYPTION_KEY_ID`, `FINGERPRINT_KEY`, `CSRF_SECRET`, `MFA_RECOVERY_PEPPER`, `SEED_ADMIN_PASSWORD` and any integration credentials.
- ✅ Rotate keys with the keyring and `npm run keys:reencrypt`; keep `FINGERPRINT_KEY` stable and review **Administration → Keys**.
- ✅ Restrict file and database directory permissions:

```bash
chmod 700 data
chmod 600 data/environment.db
```

- ✅ Keep backups outside the repository and with restricted permissions. Back up the full `data/` directory (including `-wal` and `-shm` files when WAL is active).
- ✅ Execute `npm run prisma:deploy` before starting a new version.
- ✅ Run a single instance over the SQLite file; for high availability or multiple replicas it would be necessary to migrate to a client-server engine.
- ✅ Review S3 bucket permissions and the Shared Drive folder of Google.
- ✅ Don't deactivate CSRF, Helmet nor rate limiting.
- ✅ CSRF tokens are signed with a dedicated `CSRF_SECRET`, linked to the session and never travel in the URL.
- ✅ Downloadable backups are encrypted with AES-256-GCM and an independent password.
- ✅ Activate TOTP MFA on administrator accounts and keep recovery codes outside the server.
- ✅ Use SSO OIDC with PKCE, `state` linked to the browser and `email_verified`; keep local login as fallback.
- ✅ Don't run `npm audit fix --force` automatically in production; review Prisma and dependencies upgrades.
- ✅ `npm audit --omit=dev` stays at 0 vulnerabilities. The full audit maintains 19 moderate tooling vulnerabilities (`@nestjs/cli`/Jest coverage) that are resolved when migrating to Nest 12.

### Protected environments

Environments can be marked as **protected** (`isProtected = true`). By default, `production` is protected. Editors cannot read or modify variables, versions, imports, bulk operations or change requests in protected environments. Only `ADMIN` users can create, edit or delete environments and manage change requests in protected environments.

### Session management

- Users can view and revoke their active sessions at `/auth/sessions`.
- Changing your password revokes your other sessions; changing a user's role or deactivating the account revokes all of that user's sessions.
- Sessions expire after inactivity (`SESSION_TTL_DAYS`).
- SSO-authenticated administrators can be required to configure local MFA (`MFA_REQUIRED_FOR_SSO_ADMINS`).

### Audit chain integrity

Every audit log record is chained cryptographically (`previousHash`/`chainHash`) to detect tampering. Verify the integrity of the audit chain with `GET /admin/audit/verify-chain` (JSON response). Audit records older than `AUDIT_LOG_RETENTION_DAYS` are pruned, and chain verification tolerates the pruned prefix.

## 🔧 Troubleshooting

### `database is locked` or `SQLITE_BUSY`

Usually indicates more than one writing to the same file. Stop duplicate processes, orphan containers or old development servers. The application already configures `busy_timeout = 5000`.

### The application doesn't find the tables

Apply the migrations:

```bash
npm run prisma:deploy
```

### Error with `MASTER_ENCRYPTION_KEY` or the keyring

The current key must have exactly 64 hexadecimal characters (32 bytes). If a payload uses an unknown `keyId`, add that key to `MASTER_ENCRYPTION_KEYS` before starting. To migrate old values to the current key execute `npm run keys:reencrypt -- --dry-run` and then `npm run keys:reencrypt`. Don't change `FINGERPRINT_KEY` during rotation.

### Prisma Client not found

Prisma 7 no longer generates the client in `node_modules/@prisma/client`. Execute:

```bash
npm run prisma:generate
```

If the error appears at startup or at compilation, confirm that `src/generated/prisma/client.ts` exists and that `prisma.config.ts` is in the project root.

### The container doesn't respond on 3020

Check that `PORT=3020` in `.env`, that the port is not occupied and that the healthcheck returns `{"status":"ok","database":"sqlite"}`:

```bash
curl http://localhost:3020/health
```

### I need to recover a damaged database

Stop the application and restore the most recent backup:

```bash
npm run db:restore -- backups/<file>.db
```

### `chmod` didn't work on Windows

Use PowerShell commands as shown in the scripts sections.

## 📂 Project Structure

```text
prisma/
  schema.prisma
  migrations/                 SQLite migrations
  legacy-postgresql/          Archived PostgreSQL migrations
  seed.ts
src/                          NestJS modules
views/                        Handlebars templates
public/                       CSS, JavaScript and icons
scripts/                      SQLite backup/restoration and key rotation
bench/                        Load benchmark (autocannon)
docs/locale/                  i18n dictionaries loaded at runtime
data/                         SQLite database (ignored by Git)
backups/                      Backups (ignored by Git)
LICENSE                       MIT License
```

## 📜 License

This project is distributed under the **MIT License**. Consult [LICENSE](LICENSE) for the full text.

Copyright (c) 2026 Eduardo Hernandez.