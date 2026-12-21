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
import { BackupInspector } from './backup-inspector';

export interface UploadedBackupFile {
  originalname: string;
  size: number;
  path: string;
}

interface SchemaSnapshot {
  tables: string[];
  columns: Record<string, string[]>;
}


@Injectable()
export class BackupsService implements OnModuleInit {
  private readonly logger = new Logger(BackupsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly inspector: BackupInspector,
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
    return this.inspector.createFailedInspection(fileName, sizeBytes, encrypted, message);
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
      this.inspector.inspectFile(plainPath, staged.meta.fileName, staged.meta.size, actorEmail, {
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
      const inspection = await this.inspector.inspectFile(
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
    const schema = await this.inspector.readSchema(this.prisma);
    if (!schema.tables.length) throw new Error('No se encontraron tablas de la aplicación en la base actual.');
    const sourceClient = createPrismaClient(sqliteUrl(sourcePath));
    let sourceSchema: SchemaSnapshot;
    try {
      sourceSchema = await this.inspector.readSchema(sourceClient);
    } finally {
      await sourceClient.$disconnect().catch(() => undefined);
    }
    if (!this.inspector.schemasEqual(schema, sourceSchema)) {
      throw new BadRequestException('La estructura del respaldo no coincide con la base actual.');
    }

    const alias = `restore_${randomBytes(8).toString('hex')}`;
    const { insertOrder, deleteOrder } = await this.inspector.tableOrder(this.prisma);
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

