#!/usr/bin/env node
/**
 * Restaura un respaldo cifrado o un .db antiguo.
 *
 * Detén la aplicación antes de restaurar. El archivo actual se conserva como
 * `<base>.db.before-restore` para poder revertir el cambio.
 *
 * Uso:
 *   BACKUP_PASSPHRASE="..." npm run db:restore -- backups/environment-....envuelto-backup
 *   npm run db:restore -- backups/environment-....db   # respaldo antiguo sin cifrar
 */
import { chmodSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { databaseFilePath } from '../src/backups/backup-paths';
import {
  decryptBackupFile,
  isEncryptedBackupFile,
  isSqliteFile,
} from '../src/backups/backup-crypto';

async function main(): Promise<void> {
  const source = process.argv[2];
  if (!source) {
    console.error('Indica el archivo de respaldo. Ej.: npm run db:restore -- backups/environment-....envuelto-backup');
    process.exitCode = 1;
    return;
  }
  if (!existsSync(source)) {
    console.error(`No existe el respaldo: ${source}`);
    process.exitCode = 1;
    return;
  }

  const target = databaseFilePath();
  const encrypted = await isEncryptedBackupFile(source);
  let plaintextPath = source;
  let temporary: string | undefined;

  if (encrypted) {
    const passphrase = process.env.BACKUP_PASSPHRASE ?? '';
    if (!passphrase) {
      console.error('El respaldo está cifrado. Define BACKUP_PASSPHRASE para restaurarlo.');
      process.exitCode = 1;
      return;
    }
    temporary = join(dirname(target), `.restore-${randomBytes(6).toString('hex')}.tmp.db`);
    await decryptBackupFile(source, temporary, passphrase);
    plaintextPath = temporary;
  } else if (!(await isSqliteFile(source))) {
    console.error('El archivo no es un respaldo SQLite válido de ENVuelto.');
    process.exitCode = 1;
    return;
  }

  try {
    if (existsSync(target)) copyFileSync(target, `${target}.before-restore`);
    for (const suffix of ['-wal', '-shm']) rmSync(`${target}${suffix}`, { force: true });
    copyFileSync(plaintextPath, target);
    chmodSync(target, 0o600);

    console.log(`Base restaurada en: ${target}`);
    console.log(`Copia previa conservada en: ${target}.before-restore`);
    if (!encrypted) {
      console.warn('Aviso: el respaldo restaurado no estaba cifrado.');
    }
  } finally {
    if (temporary) rmSync(temporary, { force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
