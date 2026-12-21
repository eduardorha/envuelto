#!/usr/bin/env node
/**
 * Restaura un backup SQLite generado por `npm run db:backup`.
 *
 * Detén la aplicación antes de restaurar. El archivo actual se conserva como
 * `<base>.db.before-restore` para poder revertir el cambio.
 *
 * Uso: npm run db:restore -- backups/environment-2026-01-01T00-00-00-000Z.db
 */
const { copyFileSync, existsSync, rmSync } = require('node:fs');
const { isAbsolute, join, resolve } = require('node:path');

function databaseFilePath() {
  const url = process.env.DATABASE_URL ?? '';
  if (!url.startsWith('file:')) {
    throw new Error('DATABASE_URL debe apuntar a un archivo SQLite (file:...).');
  }
  const filePath = url.slice('file:'.length).split('?')[0];
  if (!filePath || filePath === ':memory:') {
    throw new Error('La base de datos en memoria no se puede restaurar.');
  }
  return isAbsolute(filePath) ? filePath : resolve(join(process.cwd(), 'prisma'), filePath);
}

function main() {
  const source = process.argv[2];
  if (!source) {
    console.error('Indica el archivo de backup. Ej.: npm run db:restore -- backups/environment-....db');
    process.exitCode = 1;
    return;
  }
  if (!existsSync(source)) {
    console.error(`No existe el backup: ${source}`);
    process.exitCode = 1;
    return;
  }

  const target = databaseFilePath();
  if (existsSync(target)) copyFileSync(target, `${target}.before-restore`);
  for (const suffix of ['-wal', '-shm']) rmSync(`${target}${suffix}`, { force: true });
  copyFileSync(source, target);

  console.log(`Base restaurada en: ${target}`);
  console.log(`Copia previa conservada en: ${target}.before-restore`);
}

main();
