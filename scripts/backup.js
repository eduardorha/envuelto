#!/usr/bin/env node
/**
 * Backup portable de la base SQLite.
 *
 * Usa `VACUUM INTO`, que genera una copia íntegra y consistente aunque la
 * aplicación esté escribiendo (modo WAL), sin depender de sqlite3 ni Docker.
 *
 * Uso: npm run db:backup
 */
const { PrismaClient } = require('@prisma/client');
const { mkdirSync } = require('node:fs');
const { dirname, isAbsolute, join, resolve } = require('node:path');

function databaseFilePath() {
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

async function main() {
  const outputDir = process.env.BACKUP_DIR ?? join(process.cwd(), 'backups');
  mkdirSync(outputDir, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const output = join(outputDir, `environment-${timestamp}.db`);
  const escaped = output.replace(/'/g, "''");

  const prisma = new PrismaClient();
  try {
    await prisma.$executeRawUnsafe(`VACUUM INTO '${escaped}'`);
  } finally {
    await prisma.$disconnect();
  }

  console.log(`Backup creado: ${output}`);
  console.log(`Restaura con: npm run db:restore -- "${output}"`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
