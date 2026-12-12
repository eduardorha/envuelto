import { chmodSync, mkdirSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { BACKUP_HARD_MAX_SIZE_MB, DEFAULT_BACKUP_MAX_SIZE_MB } from './backup.constants';

/**
 * Resuelve `segments` dentro de `directory` y verifica que el resultado no
 * escape del directorio base. Evita path traversal al construir rutas a partir
 * de identificadores o nombres recibidos por HTTP.
 */
export function resolveWithin(directory: string, ...segments: string[]): string {
  const base = resolve(directory);
  const target = resolve(base, ...segments);
  if (target !== base && !target.startsWith(base + sep)) {
    throw new Error('La ruta calculada escapa del directorio permitido.');
  }
  return target;
}

/**
 * Ruta absoluta de la base SQLite configurada por DATABASE_URL.
 * Prisma resuelve las rutas relativas tomando prisma/schema.prisma como base.
 */
export function databaseFilePath(): string {
  const url = process.env.DATABASE_URL ?? '';
  if (!url.startsWith('file:')) {
    throw new Error('DATABASE_URL debe apuntar a un archivo SQLite (file:...).');
  }
  const filePath = url.slice('file:'.length).split('?')[0];
  if (!filePath || filePath === ':memory:') {
    throw new Error('La base de datos en memoria no se puede respaldar.');
  }
  return isAbsolute(filePath) ? filePath : resolve(join(process.cwd(), 'prisma'), filePath);
}

export function ensurePrivateDirectory(directory: string): string {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  try {
    chmodSync(directory, 0o700);
  } catch {
    /* el sistema de archivos puede no permitir chmod */
  }
  return directory;
}

/**
 * Directorio fijo dentro de data/ para no depender de que ConfigModule ya
 * haya cargado .env cuando se evalúan los decoradores de Nest.
 */
export function backupStagingDirectory(): string {
  return ensurePrivateDirectory(join(process.cwd(), 'data', 'backup-imports'));
}

export function backupUploadDirectory(): string {
  return ensurePrivateDirectory(join(backupStagingDirectory(), 'uploads'));
}

export function backupExportDirectory(): string {
  return ensurePrivateDirectory(join(process.cwd(), 'data', 'backup-exports'));
}

export function backupMaxSizeMb(): number {
  const configured = Number(process.env.BACKUP_MAX_SIZE_MB ?? DEFAULT_BACKUP_MAX_SIZE_MB);
  if (!Number.isFinite(configured) || configured <= 0) return DEFAULT_BACKUP_MAX_SIZE_MB;
  return Math.floor(configured);
}

export function backupMaxSizeBytes(): number {
  return backupMaxSizeMb() * 1024 * 1024;
}

export function backupHardMaxSizeBytes(): number {
  return BACKUP_HARD_MAX_SIZE_MB * 1024 * 1024;
}

export function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function sqliteUrl(filePath: string): string {
  return `file:${filePath.replace(/\\/g, '/')}`;
}

export function sqlIdentifier(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

export function safeOriginalName(value: string): string {
  const name = value.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 200);
  return name || 'backup.db';
}

export function preImportBackupPath(databasePath: string): string {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  return join(dirname(databasePath), `${basename(databasePath)}.before-import-${timestamp}`);
}
