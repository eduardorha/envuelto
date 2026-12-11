#!/usr/bin/env node
/**
 * Re-cifra con la clave actual todos los valores que aún usan una clave antigua
 * del keyring o el formato v1.
 *
 * Uso:
 *   npm run keys:reencrypt -- --dry-run
 *   npm run keys:reencrypt -- --yes
 *
 * Mantén MASTER_ENCRYPTION_KEYS con las claves antiguas hasta verificar el
 * resultado. No cambies FINGERPRINT_KEY: los fingerprints deben permanecer
 * estables entre rotaciones de la clave de cifrado.
 */
import { PrismaClient, type Prisma } from '../src/prisma/client';
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { CryptoService } from '../src/security/crypto.service';
import { databaseFilePath } from '../src/backups/backup-paths';
import { createCryptoFromEnv } from './crypto-env';
import { createPrismaClient } from '../src/prisma/create-client';

type DbClient = PrismaClient | Prisma.TransactionClient;

type RowKind =
  | 'envVar'
  | 'envVarValue'
  | 'versionItem'
  | 'importEntry'
  | 'integration'
  | 'changeItem'
  | 'userMfa'
  | 'userMfaPending'
  | 'ssoSecret';

interface EncryptedRow {
  kind: RowKind;
  id: string;
  value: string;
}

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const assumeYes = args.has('--yes') || args.has('-y');

async function readRows(client: DbClient): Promise<EncryptedRow[]> {
  const [envVars, envVarValues, versionItems, importEntries, integrations, changeItems, users, sso] =
    await Promise.all([
      client.environmentVariable.findMany({
        select: { id: true, encryptedValue: true },
        orderBy: { id: 'asc' },
      }),
      client.environmentVariableValue.findMany({
        select: { id: true, encryptedValue: true },
        orderBy: { id: 'asc' },
      }),
      client.environmentVersionItem.findMany({
        select: { id: true, encryptedValue: true },
        orderBy: { id: 'asc' },
      }),
      client.envImportEntry.findMany({
        select: { id: true, encryptedValue: true },
        orderBy: { id: 'asc' },
      }),
      client.integrationConfig.findMany({
        select: { id: true, encryptedConfig: true },
        orderBy: { id: 'asc' },
      }),
      client.changeRequestItem.findMany({
        where: { encryptedValue: { not: null } },
        select: { id: true, encryptedValue: true },
        orderBy: { id: 'asc' },
      }),
      client.user.findMany({
        where: {
          OR: [
            { mfaSecretEncrypted: { not: null } },
            { mfaPendingSecretEncrypted: { not: null } },
          ],
        },
        select: { id: true, mfaSecretEncrypted: true, mfaPendingSecretEncrypted: true },
        orderBy: { id: 'asc' },
      }),
      client.ssoConfig.findMany({
        where: { clientSecretEncrypted: { not: null } },
        select: { id: true, clientSecretEncrypted: true },
        orderBy: { id: 'asc' },
      }),
    ]);

  return [
    ...envVars.map((row) => ({ kind: 'envVar' as const, id: row.id, value: row.encryptedValue })),
    ...envVarValues.map((row) => ({
      kind: 'envVarValue' as const,
      id: row.id,
      value: row.encryptedValue,
    })),
    ...versionItems.map((row) => ({
      kind: 'versionItem' as const,
      id: row.id,
      value: row.encryptedValue,
    })),
    ...importEntries.map((row) => ({
      kind: 'importEntry' as const,
      id: row.id,
      value: row.encryptedValue,
    })),
    ...integrations.map((row) => ({
      kind: 'integration' as const,
      id: row.id,
      value: row.encryptedConfig,
    })),
    ...changeItems
      .filter((row): row is { id: string; encryptedValue: string } => typeof row.encryptedValue === 'string')
      .map((row) => ({ kind: 'changeItem' as const, id: row.id, value: row.encryptedValue })),
    ...users.flatMap((row) => [
      ...(row.mfaSecretEncrypted
        ? [{ kind: 'userMfa' as const, id: row.id, value: row.mfaSecretEncrypted }]
        : []),
      ...(row.mfaPendingSecretEncrypted
        ? [{ kind: 'userMfaPending' as const, id: row.id, value: row.mfaPendingSecretEncrypted }]
        : []),
    ]),
    ...sso
      .filter((row): row is { id: string; clientSecretEncrypted: string } =>
        typeof row.clientSecretEncrypted === 'string',
      )
      .map((row) => ({ kind: 'ssoSecret' as const, id: row.id, value: row.clientSecretEncrypted })),
  ];
}

async function updateRow(
  client: Prisma.TransactionClient,
  row: EncryptedRow,
  value: string,
): Promise<void> {
  switch (row.kind) {
    case 'envVar':
      await client.environmentVariable.update({ where: { id: row.id }, data: { encryptedValue: value } });
      return;
    case 'envVarValue':
      await client.environmentVariableValue.update({ where: { id: row.id }, data: { encryptedValue: value } });
      return;
    case 'versionItem':
      await client.environmentVersionItem.update({ where: { id: row.id }, data: { encryptedValue: value } });
      return;
    case 'importEntry':
      await client.envImportEntry.update({ where: { id: row.id }, data: { encryptedValue: value } });
      return;
    case 'integration':
      await client.integrationConfig.update({ where: { id: row.id }, data: { encryptedConfig: value } });
      return;
    case 'changeItem':
      await client.changeRequestItem.update({ where: { id: row.id }, data: { encryptedValue: value } });
      return;
    case 'userMfa':
      await client.user.update({ where: { id: row.id }, data: { mfaSecretEncrypted: value } });
      return;
    case 'userMfaPending':
      await client.user.update({ where: { id: row.id }, data: { mfaPendingSecretEncrypted: value } });
      return;
    case 'ssoSecret':
      await client.ssoConfig.update({ where: { id: row.id }, data: { clientSecretEncrypted: value } });
  }
}

function countByKey(rows: EncryptedRow[], crypto: CryptoService): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const keyId = crypto.payloadKeyId(row.value);
    counts.set(keyId, (counts.get(keyId) ?? 0) + 1);
  }
  return counts;
}

async function createBackup(prisma: PrismaClient): Promise<string> {
  const outputDir = process.env.BACKUP_DIR ?? join(process.cwd(), 'backups');
  mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const output = join(outputDir, `environment-${timestamp}-pre-key-reencrypt.db`);
  await prisma.$executeRawUnsafe(`VACUUM INTO '${output.replace(/'/g, "''")}'`);
  chmodSync(output, 0o600);
  return output;
}

async function confirm(): Promise<void> {
  if (assumeYes) return;
  const terminal = createInterface({ input, output });
  try {
    const answer = await terminal.question('Escribe REENCIFRAR para confirmar: ');
    if (answer.trim().toUpperCase() !== 'REENCIFRAR') throw new Error('Re-cifrado cancelado.');
  } finally {
    terminal.close();
  }
}

async function main(): Promise<void> {
  const crypto = await createCryptoFromEnv();
  const status = crypto.keyStatus();
  const prisma = createPrismaClient();

  try {
    const rows = await readRows(prisma);
    const counts = countByKey(rows, crypto);
    const pending = rows.filter((row) => crypto.needsReencryption(row.value));

    console.log(`Base de datos: ${databaseFilePath()}`);
    console.log(`Proveedor: ${status.provider}`);
    console.log(`Clave actual: ${status.currentKeyId}`);
    console.log(`Keyring: ${status.keyIds.join(', ')}`);
    console.log(`Payloads: ${rows.length}`);
    for (const [keyId, count] of counts) console.log(`  ${keyId}: ${count}`);
    console.log(`Pendientes de re-cifrar: ${pending.length}`);

    for (const row of rows) {
      try {
        crypto.decrypt(row.value);
      } catch {
        throw new Error(
          `No se pudo descifrar ${row.kind} (id=${row.id}). Agrega la clave correcta al keyring antes de continuar.`,
        );
      }
    }

    if (dryRun) {
      console.log('\nDry run correcto: todos los payloads son legibles con el keyring actual.');
      return;
    }
    if (!pending.length) {
      console.log('No hay nada que re-cifrar.');
      return;
    }

    await confirm();
    const backupPath = await createBackup(prisma);
    await prisma.$transaction(
      async (transaction) => {
        for (const row of pending) {
          const plain = crypto.decrypt(row.value);
          await updateRow(transaction, row, crypto.encrypt(plain));
        }
      },
      { maxWait: 10_000, timeout: 600_000 },
    );

    const verified = await readRows(prisma);
    const remaining = verified.filter((row) => crypto.needsReencryption(row.value));
    if (remaining.length) {
      throw new Error(`Quedaron ${remaining.length} payloads sin re-cifrar.`);
    }
    for (const row of verified) crypto.decrypt(row.value);

    console.log('\nRe-cifrado completado y verificado.');
    console.log(`Backup previo: ${backupPath}`);
    console.log('Cuando confirmes que todo funciona, elimina las claves antiguas de MASTER_ENCRYPTION_KEYS.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
