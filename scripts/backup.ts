#!/usr/bin/env node
/**
 * Respaldo cifrado de la base SQLite.
 *
 * Usa `VACUUM INTO` para obtener una copia consistente y después la cifra con
 * AES-256-GCM y scrypt. Requiere BACKUP_PASSPHRASE (mínimo 12 caracteres).
 *
 * Uso:
 *   BACKUP_PASSPHRASE="..." npm run db:backup
 *   BACKUP_DIR=/secure/backups BACKUP_PASSPHRASE="..." npm run db:backup
 */
import { PrismaClient } from '../src/prisma/client';
import { chmodSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  BACKUP_FILE_EXTENSION,
  assertBackupPassphrase,
  encryptBackupFile,
} from '../src/backups/backup-crypto';
import { ensurePrivateDirectory } from '../src/backups/backup-paths';
import { createPrismaClient } from '../src/prisma/create-client';

async function main(): Promise<void> {
  const passphrase = process.env.BACKUP_PASSPHRASE ?? '';
  assertBackupPassphrase(passphrase);

  const outputDir = ensurePrivateDirectory(
    process.env.BACKUP_DIR ?? join(process.cwd(), 'backups'),
  );

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const output = join(
    outputDir,
    `environment-${timestamp}${BACKUP_FILE_EXTENSION}`,
  );
  const temporary = join(
    outputDir,
    `environment-${timestamp}-${randomBytes(6).toString('hex')}.tmp.db`,
  );

  const prisma = createPrismaClient();
  try {
    await prisma.$executeRawUnsafe(`VACUUM INTO '${temporary.replace(/'/g, "''")}'`);
  } finally {
    await prisma.$disconnect();
  }

  try {
    chmodSync(temporary, 0o600);
    await encryptBackupFile(temporary, output, passphrase);
    chmodSync(output, 0o600);
  } finally {
    rmSync(temporary, { force: true });
  }

  console.log(`Respaldo cifrado creado: ${output}`);
  console.log('Guarda la contraseña del respaldo por separado. Sin ella no se puede restaurar.');
  console.log(
    `Restaura con: BACKUP_PASSPHRASE="..." npm run db:restore -- "${output}"`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
