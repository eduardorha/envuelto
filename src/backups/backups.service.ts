import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaClient } from '../prisma/client';
import { createPrismaClient } from '../prisma/create-client';
import { chmod, copyFile, open, readdir, readFile, rename, rm, stat, writeFile, appendFile } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { CryptoService } from '../security/crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import { BACKUP_EXPORT_TTL_MS, BACKUP_STAGING_TTL_MS } from './backup.constants';
import {
  BACKUP_FILE_EXTENSION,
  assertBackupPassphrase,
  decryptBackupFile,
  encryptBackupFile,
  isEncryptedBackupFile,
} from './backup-crypto';
import {
  backupExportDirectory,
  backupMaxSizeBytes,
  backupMaxSizeMb,
  backupStagingDirectory,
  backupUploadDirectory,
  databaseFilePath,
  ensurePrivateDirectory,
  preImportBackupPath,
  resolveWithin,
  safeOriginalName,
  sqlIdentifier,
  sqlLiteral,
  sqliteUrl,
} from './backup-paths';
import {
  BackupCount,
  BackupInspection,
  ExportSnapshot,
  StagedBackup,
  StagedBackupMeta,
} from './backup.types';
import { endBackupRestore, tryBeginBackupRestore } from './backup-state';

export interface UploadedBackupFile {
  originalname: string;
  size: number;
  path: string;
}

interface SchemaSnapshot {
  tables: string[];
  columns: Record<string, string[]>;
}

const TABLE_LABELS: Record<string, string> = {
  User: 'backups.tables.User',
  Workspace: 'backups.tables.Workspace',
  Project: 'backups.tables.Project',
  ProjectMember: 'backups.tables.ProjectMember',
  Environment: 'backups.tables.Environment',
  EnvironmentVariable: 'backups.tables.EnvironmentVariable',
  EnvironmentVariableValue: 'backups.tables.EnvironmentVariableValue',
  EnvironmentVariableDefinition: 'backups.tables.EnvironmentVariableDefinition',
  EnvironmentVariableDefinitionProject: 'backups.tables.EnvironmentVariableDefinitionProject',
  EnvironmentVariableTag: 'backups.tables.EnvironmentVariableTag',
  EnvironmentChangePolicy: 'backups.tables.EnvironmentChangePolicy',
  EnvironmentVersion: 'backups.tables.EnvironmentVersion',
  EnvironmentVersionItem: 'backups.tables.EnvironmentVersionItem',
  AuditLog: 'backups.tables.AuditLog',
  IntegrationConfig: 'backups.tables.IntegrationConfig',
  IntegrationTarget: 'backups.tables.IntegrationTarget',
  IntegrationRun: 'backups.tables.IntegrationRun',
  Microservice: 'backups.tables.Microservice',
  ProjectTag: 'backups.tables.ProjectTag',
  ChangeRequest: 'backups.tables.ChangeRequest',
  ChangeRequestItem: 'backups.tables.ChangeRequestItem',
  EnvImport: 'backups.tables.EnvImport',
  EnvImportEntry: 'backups.tables.EnvImportEntry',
  DeliveryRecord: 'backups.tables.DeliveryRecord',
  CatalogRule: 'backups.tables.CatalogRule',
  MfaRecoveryCode: 'backups.tables.MfaRecoveryCode',
  MfaChallenge: 'backups.tables.MfaChallenge',
  ExternalIdentity: 'backups.tables.ExternalIdentity',
  SsoConfig: 'backups.tables.SsoConfig',
  SsoLoginState: 'backups.tables.SsoLoginState',
};

const COUNT_ORDER = [
  'User',
  'Workspace',
  'Project',
  'ProjectMember',
  'Environment',
  'EnvironmentVariable',
  'EnvironmentVariableValue',
  'EnvironmentVariableDefinition',
  'EnvironmentVariableDefinitionProject',
  'EnvironmentVariableTag',
  'EnvironmentChangePolicy',
  'EnvironmentVersion',
  'EnvironmentVersionItem',
  'AuditLog',
  'IntegrationConfig',
  'IntegrationTarget',
  'IntegrationRun',
  'Microservice',
  'ProjectTag',
  'ChangeRequest',
  'ChangeRequestItem',
  'EnvImport',
  'EnvImportEntry',
  'DeliveryRecord',
  'CatalogRule',
  'MfaRecoveryCode',
  'ExternalIdentity',
  'SsoConfig',
];

const ENCRYPTED_COLUMNS: Array<[string, string]> = [
  ['EnvironmentVariable', 'encryptedValue'],
  ['EnvironmentVersionItem', 'encryptedValue'],
  ['EnvImportEntry', 'encryptedValue'],
  ['EnvironmentVariableValue', 'encryptedValue'],
  ['ChangeRequestItem', 'encryptedValue'],
  ['IntegrationConfig', 'encryptedConfig'],
  ['User', 'mfaSecretEncrypted'],
  ['User', 'mfaPendingSecretEncrypted'],
  ['SsoConfig', 'clientSecretEncrypted'],
];

const SQLITE_HEADER = 'SQLite format 3\u0000';

@Injectable()
export class BackupsService implements OnModuleInit {
  private readonly logger = new Logger(BackupsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.cleanupStaleFiles().catch((error: unknown) => {
      this.logger.warn(`No se pudieron limpiar archivos temporales de respaldo: ${String(error)}`);
    });
  }

  createFailedInspection(
    fileName: string,
    sizeBytes: number,
    encrypted: boolean,
    message: string,
  ): BackupInspection {
    const expectedMigrations = this.expectedMigrationNames();
    return {
      fileName,
      sizeBytes,
      sizeLabel: formatBytes(sizeBytes),
      modifiedAt: new Date().toISOString(),
      encrypted,
      migrationName: 'Desconocida',
      expectedMigrationName:
        expectedMigrations && expectedMigrations.length
          ? expectedMigrations[expectedMigrations.length - 1]
          : 'Desconocida',
      schemaMatches: false,
      keyVerified: false,
      encryptedSampleCount: 0,
      adminEmails: [],
      counts: [],
      errors: [message],
      warnings: [],
    };
  }

  async getSystemStats(): Promise<Array<{ label: string; value: number }>> {    const [users, workspaces, projects, environments, variables, versions, auditLogs, integrations] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.workspace.count(),
      this.prisma.project.count(),
      this.prisma.environment.count(),
      this.prisma.environmentVariable.count(),
      this.prisma.environmentVersion.count(),
      this.prisma.auditLog.count(),
      this.prisma.integrationConfig.count(),
    ]);
    return [
      { label: 'backups.stats.users', value: users },
      { label: 'backups.stats.workspaces', value: workspaces },
      { label: 'backups.stats.projects', value: projects },
      { label: 'backups.stats.environments', value: environments },
      { label: 'backups.stats.variables', value: variables },
      { label: 'backups.stats.versions', value: versions },
      { label: 'backups.stats.auditEvents', value: auditLogs },
      { label: 'backups.stats.integrations', value: integrations },
    ];
  }

  async createExportSnapshot(passphrase: string): Promise<ExportSnapshot> {
    assertBackupPassphrase(passphrase);
    await this.cleanupDirectory(backupExportDirectory(), BACKUP_EXPORT_TTL_MS);
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    let fileName = `envuelto-backup-${timestamp}${BACKUP_FILE_EXTENSION}`;
    let filePath = join(backupExportDirectory(), fileName);
    if (await this.fileExists(filePath)) {
      fileName = `envuelto-backup-${timestamp}-${randomBytes(4).toString('hex')}${BACKUP_FILE_EXTENSION}`;
      filePath = join(backupExportDirectory(), fileName);
    }

    const plainPath = join(
      backupExportDirectory(),
      `envuelto-backup-${timestamp}-${randomBytes(8).toString('hex')}.plain.tmp`,
    );
    try {
      await this.createSnapshotAt(plainPath);
      await encryptBackupFile(plainPath, filePath, passphrase);
      const info = await stat(filePath);
      return { path: filePath, fileName, sizeBytes: info.size, encrypted: true };
    } finally {
      await rm(plainPath, { force: true }).catch(() => undefined);
    }
  }

  async removeFile(filePath: string): Promise<void> {
    await rm(filePath, { force: true }).catch(() => undefined);
  }

  async stageUploadedFile(file: UploadedBackupFile, userId: string): Promise<StagedBackupMeta> {
    await this.cleanupStaleFiles().catch(() => undefined);
    const id = randomBytes(16).toString('hex');
    const directory = backupStagingDirectory();
    const finalPath = join(directory, `${id}.upload`);
    // Multer entrega una ruta temporal; la reconstruimos dentro del directorio
    // de subidas para que ninguna ruta controlada por el cliente llegue a fs.
    const sourcePath = resolveWithin(backupUploadDirectory(), basename(file.path));
    try {
      try {
        await rename(sourcePath, finalPath);
      } catch (error: unknown) {
        if ((error as NodeJS.ErrnoException).code === 'EXDEV') {
          await copyFile(sourcePath, finalPath);
          await rm(sourcePath, { force: true });
        } else {
          await rm(sourcePath, { force: true }).catch(() => undefined);
          throw error;
        }
      }
      await chmod(finalPath, 0o600).catch(() => undefined);
      const meta: StagedBackupMeta = {
        id,
        fileName: safeOriginalName(file.originalname),
        size: file.size,
        createdAt: new Date().toISOString(),
        createdByUserId: userId,
      };
      await this.writeMeta(meta);
      return meta;
    } catch (error: unknown) {
      await this.discardStaged(id);
      throw error;
    }
  }

  async inspectStaged(
    id: string,
    userId: string,
    actorEmail?: string,
    passphrase?: string,
  ): Promise<BackupInspection> {
    const staged = await this.getStaged(id, userId);
    this.assertUploadSize(staged);
    const uploadInfo = await stat(staged.filePath);

    const inspection = await this.withPlaintextBackup(staged, passphrase, (plainPath, encrypted) =>
      this.inspectFile(plainPath, staged.meta.fileName, staged.meta.size, actorEmail, {
        encrypted,
        displaySize: staged.meta.size,
        displayModifiedAt: uploadInfo.mtime.toISOString(),
      }),
    );

    staged.meta.encrypted = inspection.encrypted;
    staged.meta.inspection = inspection;
    staged.meta.size = inspection.sizeBytes;
    await this.writeMeta(staged.meta);
    return inspection;
  }

  async getStagedInspection(
    id: string,
    userId: string,
    actorEmail?: string,
    passphrase?: string,
  ): Promise<BackupInspection> {
    const staged = await this.getStaged(id, userId);
    if (staged.meta.inspection) return staged.meta.inspection;
    return this.inspectStaged(id, userId, actorEmail, passphrase);
  }

  async isStagedEncrypted(id: string, userId: string): Promise<boolean> {
    const staged = await this.getStaged(id, userId);
    return isEncryptedBackupFile(staged.filePath);
  }

  async applyStaged(
    id: string,
    actor: Express.User,
    passphrase?: string,
  ): Promise<{ preImportPath: string }> {
    const staged = await this.getStaged(id, actor.id);
    this.assertUploadSize(staged);
    const uploadInfo = await stat(staged.filePath);

    return this.withPlaintextBackup(staged, passphrase, async (plainPath, encrypted) => {
      const inspection = await this.inspectFile(
        plainPath,
        staged.meta.fileName,
        staged.meta.size,
        actor.email,
        {
          encrypted,
          displaySize: staged.meta.size,
          displayModifiedAt: uploadInfo.mtime.toISOString(),
        },
      );

      staged.meta.encrypted = inspection.encrypted;
      staged.meta.inspection = inspection;
      await this.writeMeta(staged.meta);

      if (inspection.errors.length) {
        throw new BadRequestException(inspection.errors.join(' '));
      }
      if (!tryBeginBackupRestore()) {
        throw new ConflictException('Ya hay una restauración de respaldo en curso.');
      }

      try {
        const dbPath = databaseFilePath();
        let safetyPath = preImportBackupPath(dbPath);
        if (
          (await this.fileExists(safetyPath)) ||
          (await this.fileExists(`${safetyPath}${BACKUP_FILE_EXTENSION}`))
        ) {
          safetyPath = `${safetyPath}-${randomBytes(4).toString('hex')}`;
        }

        const plainSafetyPath = passphrase ? `${safetyPath}.plain.tmp` : safetyPath;
        try {
          await this.createSnapshotAt(plainSafetyPath);
          if (passphrase) {
            const encryptedSafetyPath = `${safetyPath}${BACKUP_FILE_EXTENSION}`;
            await encryptBackupFile(plainSafetyPath, encryptedSafetyPath, passphrase);
            safetyPath = encryptedSafetyPath;
          }
        } finally {
          if (passphrase) await rm(plainSafetyPath, { force: true }).catch(() => undefined);
        }

        await this.copyBackupIntoCurrentDatabase(plainPath);
        await this.recordImportAudit(actor, staged.meta, safetyPath, Boolean(passphrase));
        await this.appendRestoreLog(actor, staged.meta, safetyPath, Boolean(passphrase));
        await this.discardStaged(id);
        return { preImportPath: safetyPath };
      } catch (error: unknown) {
        this.logger.error(
          `Falló la importación del respaldo ${staged.meta.fileName}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`,
        );
        throw error;
      } finally {
        endBackupRestore();
      }
    });
  }

  async discardStaged(id: string): Promise<void> {
    if (!/^[a-f0-9]{32}$/.test(id)) return;
    const directory = backupStagingDirectory();
    let entries: string[];
    try {
      entries = await readdir(directory);
    } catch {
      return;
    }
    await Promise.all(
      entries
        .filter((name) => name === `${id}.json` || name.startsWith(`${id}.`))
        .map((name) => rm(join(directory, name), { force: true }).catch(() => undefined)),
    );
  }

  private assertUploadSize(staged: StagedBackup): void {
    if (staged.meta.size > backupMaxSizeBytes()) {
      throw new BadRequestException(
        `El respaldo supera el tamaño máximo permitido de ${backupMaxSizeMb()} MB.`,
      );
    }
  }

  /**
   * Entrega una ruta SQLite legible al callback y la elimina al terminar.
   * Los respaldos cifrados se descifran a un temporal con permisos 600; nunca
   * se deja el contenido en claro en el directorio de carga.
   */
  private async withPlaintextBackup<T>(
    staged: StagedBackup,
    passphrase: string | undefined,
    callback: (plainPath: string, encrypted: boolean) => Promise<T>,
  ): Promise<T> {
    const encrypted = await isEncryptedBackupFile(staged.filePath);
    if (!encrypted) return callback(staged.filePath, false);

    if (!passphrase) {
      throw new BadRequestException('El respaldo está cifrado. Indica la contraseña del respaldo.');
    }

    const tempPath = join(
      backupStagingDirectory(),
      `${staged.meta.id}.${randomBytes(8).toString('hex')}.plain.tmp`,
    );
    let decrypted = false;
    try {
      await decryptBackupFile(staged.filePath, tempPath, passphrase);
      decrypted = true;
      return await callback(tempPath, true);
    } catch (error: unknown) {
      if (!decrypted && !(error instanceof BadRequestException)) {
        throw new BadRequestException(
          error instanceof Error ? error.message : 'No se pudo descifrar el respaldo.',
        );
      }
      throw error;
    } finally {
      await rm(tempPath, { force: true }).catch(() => undefined);
    }
  }

  private async copyBackupIntoCurrentDatabase(sourcePath: string): Promise<void> {
    const schema = await this.readSchema(this.prisma);
    if (!schema.tables.length) throw new Error('No se encontraron tablas de la aplicación en la base actual.');
    const sourceClient = createPrismaClient(sqliteUrl(sourcePath));
    let sourceSchema: SchemaSnapshot;
    try {
      sourceSchema = await this.readSchema(sourceClient);
    } finally {
      await sourceClient.$disconnect().catch(() => undefined);
    }
    if (!this.schemasEqual(schema, sourceSchema)) {
      throw new BadRequestException('La estructura del respaldo no coincide con la base actual.');
    }

    const alias = `restore_${randomBytes(8).toString('hex')}`;
    const { insertOrder, deleteOrder } = await this.tableOrder(this.prisma);
    try {
      await this.prisma.$transaction(
        async (transaction) => {
          await transaction.$executeRawUnsafe(
            `ATTACH DATABASE ${sqlLiteral(sourcePath)} AS ${sqlIdentifier(alias)}`,
          );
          for (const table of deleteOrder) {
            await transaction.$executeRawUnsafe(`DELETE FROM ${sqlIdentifier(table)}`);
          }
          for (const table of insertOrder) {
            await transaction.$executeRawUnsafe(
              `INSERT INTO ${sqlIdentifier(table)} SELECT * FROM ${sqlIdentifier(alias)}.${sqlIdentifier(table)}`,
            );
          }
        },
        { maxWait: 10_000, timeout: 120_000 },
      );
    } finally {
      await this.detachAlias(alias);
    }
  }

  private async detachAlias(alias: string): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await this.prisma.$executeRawUnsafe(`DETACH DATABASE ${sqlIdentifier(alias)}`);
        return;
      } catch (error: unknown) {
        if (attempt === 2) {
          this.logger.warn(`No se pudo desacoplar el respaldo temporal ${alias}: ${String(error)}`);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
  }

  private async inspectFile(
    filePath: string,
    fileName: string,
    reportedSize: number,
    actorEmail?: string,
    options: {
      encrypted?: boolean;
      displaySize?: number;
      displayModifiedAt?: string;
    } = {},
  ): Promise<BackupInspection> {
    const displaySize = options.displaySize ?? reportedSize;
    const expectedMigrations = this.expectedMigrationNames();
    const inspection: BackupInspection = {
      fileName,
      sizeBytes: displaySize,
      sizeLabel: formatBytes(displaySize),
      modifiedAt: options.displayModifiedAt ?? new Date().toISOString(),
      encrypted: options.encrypted ?? false,
      migrationName: 'Desconocida',
      expectedMigrationName:
        expectedMigrations && expectedMigrations.length
          ? expectedMigrations[expectedMigrations.length - 1]
          : 'Desconocida',
      schemaMatches: false,
      keyVerified: false,
      encryptedSampleCount: 0,
      adminEmails: [],
      counts: [],
      errors: [],
      warnings: [],
    };

    let fileInfo;
    try {
      fileInfo = await stat(filePath);
    } catch {
      inspection.errors.push('No se pudo leer el archivo de respaldo.');
      return inspection;
    }
    if (options.displaySize === undefined) {
      inspection.sizeBytes = fileInfo.size;
      inspection.sizeLabel = formatBytes(fileInfo.size);
    }
    inspection.modifiedAt = options.displayModifiedAt ?? fileInfo.mtime.toISOString();

    if (fileInfo.size <= 0) {
      inspection.errors.push('El archivo de respaldo está vacío.');
      return inspection;
    }
    if (Math.max(fileInfo.size, displaySize) > backupMaxSizeBytes()) {
      inspection.errors.push(`El respaldo supera el tamaño máximo permitido de ${backupMaxSizeMb()} MB.`);
      return inspection;
    }

    let header: Buffer;
    try {
      const handle = await open(filePath, 'r');
      try {
        header = Buffer.alloc(16);
        await handle.read(header, 0, 16, 0);
      } finally {
        await handle.close();
      }
    } catch {
      inspection.errors.push('No se pudo leer el encabezado del archivo.');
      return inspection;
    }
    if (header.toString('latin1') !== SQLITE_HEADER) {
      inspection.errors.push('El archivo no es un respaldo SQLite válido de ENVuelto.');
      return inspection;
    }

    if (!expectedMigrations) {
      inspection.errors.push('No se pudieron leer las migraciones esperadas de la aplicación.');
    } else if (!expectedMigrations.length) {
      inspection.errors.push('No hay migraciones de referencia disponibles para validar el respaldo.');
    }

    const client = createPrismaClient(sqliteUrl(filePath));
    try {
      const integrity = await client.$queryRawUnsafe<Array<Record<string, unknown>>>('PRAGMA integrity_check');
      const integrityValue = integrity[0] ? Object.values(integrity[0])[0] : undefined;
      if (integrity.length !== 1 || String(integrityValue).toLowerCase() !== 'ok') {
        inspection.errors.push('La verificación de integridad de SQLite falló. El archivo puede estar dañado.');
        return inspection;
      }

      const foreignKeyIssues = await client.$queryRawUnsafe<Array<Record<string, unknown>>>('PRAGMA foreign_key_check');
      if (foreignKeyIssues.length) {
        inspection.errors.push('El respaldo contiene referencias entre tablas inválidas.');
        return inspection;
      }

      let uploadedMigrations: string[] = [];
      try {
        const rows = await client.$queryRawUnsafe<Array<{ migration_name: string }>>(
          'SELECT "migration_name" FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL ORDER BY "migration_name"',
        );
        uploadedMigrations = rows.map((row) => String(row.migration_name));
      } catch {
        inspection.errors.push('El archivo no contiene el historial de migraciones de ENVuelto.');
      }
      if (uploadedMigrations.length) {
        inspection.migrationName = uploadedMigrations[uploadedMigrations.length - 1];
        if (expectedMigrations && !this.sameList(uploadedMigrations, expectedMigrations)) {
          inspection.errors.push(
            `El respaldo pertenece a otra versión del esquema (${inspection.migrationName}). Esta instalación espera ${inspection.expectedMigrationName}.`,
          );
        }
      }

      const currentSchema = await this.readSchema(this.prisma);
      const uploadedSchema = await this.readSchema(client);
      inspection.schemaMatches = this.schemasEqual(currentSchema, uploadedSchema);
      if (!inspection.schemaMatches) {
        inspection.errors.push('La estructura de tablas del respaldo no coincide con la versión actual.');
      }

      if (inspection.schemaMatches) {
        inspection.counts = await this.countTables(client, uploadedSchema.tables);
        try {
          const admins = await client.$queryRawUnsafe<Array<{ email: string }>>(
            'SELECT "email" FROM "User" WHERE "role" = \'ADMIN\' AND "isActive" = 1 ORDER BY "email"',
          );
          inspection.adminEmails = admins.map((row) => String(row.email));
        } catch {
          inspection.errors.push('No se pudieron leer los administradores del respaldo.');
        }
        if (!inspection.adminEmails.length) {
          inspection.errors.push('El respaldo no contiene ningún administrador activo.');
        }

        const samples = await this.collectEncryptedSamples(client);
        inspection.encryptedSampleCount = samples.length;
        if (samples.length) {
          let invalid = 0;
          for (const value of samples) {
            try {
              this.crypto.decrypt(value);
            } catch {
              invalid += 1;
            }
          }
          inspection.keyVerified = invalid === 0;
          if (invalid > 0) {
            inspection.errors.push(
              'La MASTER_ENCRYPTION_KEY actual no puede descifrar los secretos del respaldo. Usa la misma clave con la que se creó.',
            );
          }
        } else {
          inspection.warnings.push(
            'El respaldo no contiene valores cifrados; no se pudo verificar la MASTER_ENCRYPTION_KEY.',
          );
        }
      }

      if (actorEmail && inspection.adminEmails.length && !inspection.adminEmails.includes(actorEmail)) {
        inspection.warnings.push(
          `Tu cuenta ${actorEmail} no aparece como administrador en el respaldo. Después de importar deberás iniciar sesión con una de las cuentas administradoras incluidas.`,
        );
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message.slice(0, 200) : 'error desconocido';
      inspection.errors.push(`No se pudo leer el respaldo: ${message}`);
    } finally {
      await client.$disconnect().catch(() => undefined);
    }

    if (!inspection.encrypted && !inspection.errors.length) {
      inspection.warnings.push(
        'Este respaldo no está cifrado: cualquiera con acceso al archivo puede leer los secretos. Crea un respaldo nuevo desde esta versión para cifrarlo.',
      );
    }

    return inspection;
  }

  private async countTables(client: PrismaClient, tables: string[]): Promise<BackupCount[]> {
    const counts: Record<string, number> = {};
    for (const table of tables) {
      if (table === 'Session' || table === 'MfaChallenge' || table === 'SsoLoginState') continue;
      try {
        const rows = await client.$queryRawUnsafe<Array<{ count: number | bigint }>>(
          `SELECT COUNT(*) AS "count" FROM ${sqlIdentifier(table)}`,
        );
        counts[table] = Number(rows[0]?.count ?? 0);
      } catch {
        counts[table] = 0;
      }
    }

    const ordered = [
      ...COUNT_ORDER.filter((table) => table in counts),
      ...Object.keys(counts)
        .filter((table) => !COUNT_ORDER.includes(table))
        .sort(),
    ];
    return ordered.map((table) => ({
      key: table,
      label: TABLE_LABELS[table] ?? table,
      value: counts[table],
    }));
  }

  private async collectEncryptedSamples(client: PrismaClient): Promise<string[]> {
    const samples: string[] = [];
    for (const [table, column] of ENCRYPTED_COLUMNS) {
      try {
        const rows = await client.$queryRawUnsafe<Array<Record<string, unknown>>>(
          `SELECT ${sqlIdentifier(column)} AS "value" FROM ${sqlIdentifier(table)} WHERE ${sqlIdentifier(column)} IS NOT NULL LIMIT 5`,
        );
        for (const row of rows) {
          if (typeof row.value === 'string' && row.value.length) samples.push(row.value);
        }
      } catch {
        /* la tabla puede no existir en un esquema incompatible */
      }
    }
    return samples;
  }

  private async readSchema(client: PrismaClient): Promise<SchemaSnapshot> {
    const rows = await client.$queryRawUnsafe<Array<{ name: string }>>(
      'SELECT "name" FROM "sqlite_master" WHERE "type" = \'table\' AND "name" NOT LIKE \'sqlite_%\' AND "name" != \'_prisma_migrations\' ORDER BY "name"',
    );
    const tables = rows.map((row) => String(row.name));
    const columns: Record<string, string[]> = {};
    for (const table of tables) {
      const definitions = await client.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `PRAGMA table_info(${sqlIdentifier(table)})`,
      );
      columns[table] = definitions.map((definition) => [
        String(definition.name),
        String(definition.type),
        Number(definition.notnull),
        definition.dflt_value === null || definition.dflt_value === undefined ? '' : String(definition.dflt_value),
        Number(definition.pk),
      ].join('|'));
    }
    return { tables, columns };
  }

  /**
   * SQLite comprueba las FKs en el momento de cada INSERT, así que hay que
   * insertar primero las tablas padre y borrar primero las tablas hijas.
   * Las sesiones no se copian: la importación siempre cierra la sesión actual.
   */
  private async tableOrder(client: PrismaClient): Promise<{ insertOrder: string[]; deleteOrder: string[] }> {
    const { tables } = await this.readSchema(client);
    const tableSet = new Set(tables);
    const dependencies = new Map<string, string[]>();
    for (const table of tables) {
      const rows = await client.$queryRawUnsafe<Array<{ table: string }>>(
        `PRAGMA foreign_key_list(${sqlIdentifier(table)})`,
      );
      dependencies.set(
        table,
        [...new Set(rows.map((row) => String(row.table)).filter((parent) => parent && parent !== table && tableSet.has(parent)))],
      );
    }

    const order: string[] = [];
    const state = new Map<string, 'visiting' | 'done'>();
    const visit = (table: string): void => {
      const current = state.get(table);
      if (current === 'done') return;
      if (current === 'visiting') {
        throw new Error(`Ciclo de referencias entre tablas al importar el respaldo: ${table}`);
      }
      state.set(table, 'visiting');
      for (const parent of dependencies.get(table) ?? []) visit(parent);
      state.set(table, 'done');
      order.push(table);
    };
    for (const table of tables) visit(table);

    return {
      insertOrder: order.filter(
        (table) =>
          table !== 'Session' && table !== 'MfaChallenge' && table !== 'SsoLoginState',
      ),
      deleteOrder: [...order].reverse(),
    };
  }

  private schemasEqual(left: SchemaSnapshot, right: SchemaSnapshot): boolean {
    if (left.tables.length !== right.tables.length) return false;
    for (let index = 0; index < left.tables.length; index += 1) {
      const table = left.tables[index];
      if (table !== right.tables[index]) return false;
      const leftColumns = left.columns[table] ?? [];
      const rightColumns = right.columns[table] ?? [];
      if (leftColumns.length !== rightColumns.length) return false;
      for (let column = 0; column < leftColumns.length; column += 1) {
        if (leftColumns[column] !== rightColumns[column]) return false;
      }
    }
    return true;
  }

  private sameList(left: string[], right: string[]): boolean {
    return left.length === right.length && left.every((value, index) => value === right[index]);
  }

  private expectedMigrationNames(): string[] | null {
    try {
      const entries = readdirSync(join(process.cwd(), 'prisma', 'migrations'), { withFileTypes: true });
      return entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
    } catch {
      return null;
    }
  }

  private async createSnapshotAt(filePath: string): Promise<void> {
    ensurePrivateDirectory(dirname(filePath));
    try {
      await this.prisma.$executeRawUnsafe(`VACUUM INTO ${sqlLiteral(filePath)}`);
    } catch (error: unknown) {
      await rm(filePath, { force: true }).catch(() => undefined);
      throw error;
    }
    await chmod(filePath, 0o600).catch(() => undefined);
  }

  private async recordImportAudit(
    actor: Express.User,
    meta: StagedBackupMeta,
    safetyPath: string,
    safetyEncrypted: boolean,
  ): Promise<void> {
    try {
      const actorStillExists = await this.prisma.user.findUnique({ where: { id: actor.id }, select: { id: true } });
      if (!actorStillExists) return;
      await this.audit.record(this.prisma, {
        actorUserId: actor.id,
        action: 'BACKUP_IMPORTED',
        resourceType: 'System',
        resourceId: 'database',
        metadata: {
          fileName: meta.fileName,
          sizeBytes: meta.size,
          encrypted: meta.encrypted ?? false,
          safetyBackup: basename(safetyPath),
          safetyEncrypted,
        },
      });
    } catch (error: unknown) {
      this.logger.warn(`No se pudo registrar la importación en auditoría: ${String(error)}`);
    }
  }

  private async appendRestoreLog(
    actor: Express.User,
    meta: StagedBackupMeta,
    safetyPath: string,
    safetyEncrypted: boolean,
  ): Promise<void> {
    try {
      const logPath = join(dirname(databaseFilePath()), 'restore.log');
      const line = JSON.stringify({
        at: new Date().toISOString(),
        actor: actor.email,
        fileName: meta.fileName,
        sizeBytes: meta.size,
        encrypted: meta.encrypted ?? false,
        safetyBackup: basename(safetyPath),
        safetyEncrypted,
      });
      await appendFile(logPath, `${line}\n`, { mode: 0o600 });
      await chmod(logPath, 0o600).catch(() => undefined);
    } catch (error: unknown) {
      this.logger.warn(`No se pudo escribir el log de restauración: ${String(error)}`);
    }
  }

  private async getStaged(id: string, userId: string): Promise<StagedBackup> {
    if (!/^[a-f0-9]{32}$/.test(id)) {
      throw new NotFoundException('El respaldo cargado no existe o expiró.');
    }
    const stagingDir = backupStagingDirectory();
    let meta: StagedBackupMeta;
    try {
      const raw = await readFile(resolveWithin(stagingDir, `${id}.json`), 'utf8');
      meta = JSON.parse(raw) as StagedBackupMeta;
    } catch {
      throw new NotFoundException('El respaldo cargado no existe o expiró.');
    }
    if (meta.id !== id || meta.createdByUserId !== userId) {
      throw new NotFoundException('El respaldo cargado no existe o expiró.');
    }
    let filePath = resolveWithin(stagingDir, `${id}.upload`);
    if (!(await this.fileExists(filePath))) {
      const legacyPath = resolveWithin(stagingDir, `${id}.db`);
      if (await this.fileExists(legacyPath)) filePath = legacyPath;
    }
    let info;
    try {
      info = await stat(filePath);
    } catch {
      await this.discardStaged(id);
      throw new NotFoundException('El archivo del respaldo ya no está disponible.');
    }
    if (Date.now() - new Date(meta.createdAt).getTime() > BACKUP_STAGING_TTL_MS) {
      await this.discardStaged(id);
      throw new NotFoundException('El respaldo cargado expiró. Vuelve a subirlo.');
    }
    if (meta.size && info.size !== meta.size) {
      throw new BadRequestException('El archivo del respaldo cambió después de la carga. Vuelve a subirlo.');
    }
    return { meta, filePath };
  }

  private async writeMeta(meta: StagedBackupMeta): Promise<void> {
    const metaPath = resolveWithin(backupStagingDirectory(), `${meta.id}.json`);
    await writeFile(metaPath, JSON.stringify(meta), { mode: 0o600 });
    await chmod(metaPath, 0o600).catch(() => undefined);
  }

  private async cleanupStaleFiles(): Promise<void> {
    await this.cleanupDirectory(backupStagingDirectory(), BACKUP_STAGING_TTL_MS);
    await this.cleanupDirectory(backupUploadDirectory(), BACKUP_STAGING_TTL_MS);
    await this.cleanupDirectory(backupExportDirectory(), BACKUP_EXPORT_TTL_MS);
  }

  private async cleanupDirectory(directory: string, ttlMs: number): Promise<void> {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    const now = Date.now();
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const filePath = join(directory, entry.name);
      try {
        const info = await stat(filePath);
        if (now - info.mtimeMs > ttlMs) await rm(filePath, { force: true });
      } catch {
        /* archivo eliminado por otro proceso */
      }
    }
  }

  private async fileExists(filePath: string): Promise<boolean> {
    try {
      await stat(filePath);
      return true;
    } catch {
      return false;
    }
  }
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value.toFixed(index === 0 || value >= 10 ? 0 : 1)} ${units[index]}`;
}
