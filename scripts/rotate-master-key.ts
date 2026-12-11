#!/usr/bin/env node
/**
 * Rota la MASTER_ENCRYPTION_KEY de una base SQLite de ENVuelto.
 *
 * Uso:
 *   OLD_MASTER_ENCRYPTION_KEY=<clave-actual> \
 *   NEW_MASTER_ENCRYPTION_KEY=<clave-nueva> \
 *   npm run rotate:master-key
 *
 * Opciones:
 *   --dry-run  Valida claves y datos sin modificar la base.
 *   --yes      No pide confirmación interactiva.
 *
 * Detén la aplicación antes de ejecutar la rotación real.
 */
import { PrismaClient, type Prisma } from '../src/prisma/client';
import { chmodSync, mkdirSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import type { ConfigService } from '@nestjs/config';
import { CryptoService } from '../src/security/crypto.service';
import { createPrismaClient } from '../src/prisma/create-client';

type DbClient = PrismaClient | Prisma.TransactionClient;

interface EncryptedRow {
  id: string;
  encryptedValue: string;
}

interface FingerprintRow extends EncryptedRow {
  valueFingerprint: string | null;
}

interface Snapshot {
  environmentVariables: FingerprintRow[];
  environmentVariableValues: FingerprintRow[];
  environmentVersionItems: EncryptedRow[];
  envImportEntries: EncryptedRow[];
  integrationConfigs: EncryptedRow[];
  changeRequestItems: EncryptedRow[];
  mfaSecrets: Array<{
    id: string;
    mfaSecretEncrypted: string | null;
    mfaPendingSecretEncrypted: string | null;
  }>;
  ssoConfigs: Array<{
    id: string;
    clientSecretEncrypted: string | null;
  }>;
}

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const assumeYes = args.has('--yes') || args.has('-y');

function readKey(name: string): string {
  const value = (process.env[name] ?? '').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error(`${name} debe ser hexadecimal de exactamente 64 caracteres (32 bytes).`);
  }
  return value.toLowerCase();
}

function cryptoFor(keyHex: string): CryptoService {
  return new CryptoService({ getOrThrow: () => keyHex } as unknown as ConfigService);
}

function databaseFilePath(): string {
  const url = process.env.DATABASE_URL ?? '';
  if (!url.startsWith('file:')) throw new Error('DATABASE_URL debe apuntar a SQLite (file:...).');
  const filePath = url.slice('file:'.length).split('?')[0];
  if (!filePath || filePath === ':memory:') throw new Error('La base en memoria no se puede rotar.');
  return isAbsolute(filePath) ? filePath : resolve(join(process.cwd(), 'prisma'), filePath);
}

async function createBackup(prisma: PrismaClient): Promise<string> {
  const outputDir = process.env.BACKUP_DIR ?? join(process.cwd(), 'backups');
  mkdirSync(outputDir, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const output = join(outputDir, `environment-${timestamp}-pre-key-rotation.db`);
  await prisma.$executeRawUnsafe(`VACUUM INTO '${output.replace(/'/g, "''")}'`);
  chmodSync(output, 0o600);
  return output;
}

async function readSnapshot(client: DbClient): Promise<Snapshot> {
  const [environmentVariables, environmentVariableValues, environmentVersionItems, envImportEntries, integrationConfigs, changeRequestItems, mfaSecrets, ssoConfigs] =
    await Promise.all([
      client.environmentVariable.findMany({ select: { id: true, encryptedValue: true, valueFingerprint: true }, orderBy: { id: 'asc' } }),
      client.environmentVariableValue.findMany({ select: { id: true, encryptedValue: true, valueFingerprint: true }, orderBy: { id: 'asc' } }),
      client.environmentVersionItem.findMany({ select: { id: true, encryptedValue: true }, orderBy: { id: 'asc' } }),
      client.envImportEntry.findMany({ select: { id: true, encryptedValue: true }, orderBy: { id: 'asc' } }),
      client.integrationConfig.findMany({ select: { id: true, encryptedConfig: true }, orderBy: { id: 'asc' } }),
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

  return {
    environmentVariables,
    environmentVariableValues,
    environmentVersionItems,
    envImportEntries,
    integrationConfigs: integrationConfigs.map((row) => ({ id: row.id, encryptedValue: row.encryptedConfig })),
    changeRequestItems: changeRequestItems.filter(
      (row): row is { id: string; encryptedValue: string } => typeof row.encryptedValue === 'string',
    ),
    mfaSecrets,
    ssoConfigs,
  };
}

function mfaEncryptedRows(snapshot: Snapshot): EncryptedRow[] {
  return snapshot.mfaSecrets.flatMap((row) => [
    ...(row.mfaSecretEncrypted
      ? [{ id: `${row.id}:mfa`, encryptedValue: row.mfaSecretEncrypted }]
      : []),
    ...(row.mfaPendingSecretEncrypted
      ? [{ id: `${row.id}:pending`, encryptedValue: row.mfaPendingSecretEncrypted }]
      : []),
  ]);
}

function ssoEncryptedRows(snapshot: Snapshot): EncryptedRow[] {
  return snapshot.ssoConfigs.flatMap((row) =>
    row.clientSecretEncrypted
      ? [{ id: row.id, encryptedValue: row.clientSecretEncrypted }]
      : [],
  );
}

function verifyOldKey(snapshot: Snapshot, crypto: CryptoService): void {
  const tables: Array<[string, EncryptedRow[]]> = [
    ['EnvironmentVariable', snapshot.environmentVariables],
    ['EnvironmentVariableValue', snapshot.environmentVariableValues],
    ['EnvironmentVersionItem', snapshot.environmentVersionItems],
    ['EnvImportEntry', snapshot.envImportEntries],
    ['IntegrationConfig', snapshot.integrationConfigs],
    ['ChangeRequestItem', snapshot.changeRequestItems],
    ['User.mfa', mfaEncryptedRows(snapshot)],
    ['SsoConfig.clientSecret', ssoEncryptedRows(snapshot)],
  ];
  for (const [table, rows] of tables) {
    for (const row of rows) {
      try {
        crypto.decrypt(row.encryptedValue);
      } catch {
        throw new Error(`No se pudo descifrar ${table} (id=${row.id}) con la clave antigua. Abortado sin cambios.`);
      }
    }
  }
}

async function rotate(snapshot: Snapshot, oldCrypto: CryptoService, newCrypto: CryptoService, tx: Prisma.TransactionClient): Promise<void> {
  for (const row of snapshot.environmentVariables) {
    const plain = oldCrypto.decrypt(row.encryptedValue);
    await tx.environmentVariable.update({
      where: { id: row.id },
      data: { encryptedValue: newCrypto.encrypt(plain), valueFingerprint: newCrypto.fingerprint(plain) },
    });
  }
  for (const row of snapshot.environmentVariableValues) {
    const plain = oldCrypto.decrypt(row.encryptedValue);
    await tx.environmentVariableValue.update({
      where: { id: row.id },
      data: { encryptedValue: newCrypto.encrypt(plain), valueFingerprint: newCrypto.fingerprint(plain) },
    });
  }
  for (const row of snapshot.environmentVersionItems) {
    const plain = oldCrypto.decrypt(row.encryptedValue);
    await tx.environmentVersionItem.update({ where: { id: row.id }, data: { encryptedValue: newCrypto.encrypt(plain) } });
  }
  for (const row of snapshot.envImportEntries) {
    const plain = oldCrypto.decrypt(row.encryptedValue);
    await tx.envImportEntry.update({ where: { id: row.id }, data: { encryptedValue: newCrypto.encrypt(plain) } });
  }
  for (const row of snapshot.integrationConfigs) {
    const plain = oldCrypto.decrypt(row.encryptedValue);
    await tx.integrationConfig.update({ where: { id: row.id }, data: { encryptedConfig: newCrypto.encrypt(plain) } });
  }
  for (const row of snapshot.changeRequestItems) {
    const plain = oldCrypto.decrypt(row.encryptedValue);
    await tx.changeRequestItem.update({ where: { id: row.id }, data: { encryptedValue: newCrypto.encrypt(plain) } });
  }
  for (const row of snapshot.mfaSecrets) {
    const data: { mfaSecretEncrypted?: string; mfaPendingSecretEncrypted?: string } = {};
    if (row.mfaSecretEncrypted) {
      data.mfaSecretEncrypted = newCrypto.encrypt(oldCrypto.decrypt(row.mfaSecretEncrypted));
    }
    if (row.mfaPendingSecretEncrypted) {
      data.mfaPendingSecretEncrypted = newCrypto.encrypt(
        oldCrypto.decrypt(row.mfaPendingSecretEncrypted),
      );
    }
    if (Object.keys(data).length) {
      await tx.user.update({ where: { id: row.id }, data });
    }
  }
  for (const row of snapshot.ssoConfigs) {
    if (!row.clientSecretEncrypted) continue;
    await tx.ssoConfig.update({
      where: { id: row.id },
      data: {
        clientSecretEncrypted: newCrypto.encrypt(oldCrypto.decrypt(row.clientSecretEncrypted)),
      },
    });
  }
}

async function verifyNewKey(client: DbClient, crypto: CryptoService): Promise<void> {
  const snapshot = await readSnapshot(client);
  for (const row of [...snapshot.environmentVariables, ...snapshot.environmentVariableValues]) {
    const plain = crypto.decrypt(row.encryptedValue);
    if (row.valueFingerprint !== null && row.valueFingerprint !== crypto.fingerprint(plain)) {
      throw new Error(`Fingerprint inválido tras la rotación (id=${row.id}).`);
    }
  }
  for (const row of [
    ...snapshot.environmentVersionItems,
    ...snapshot.envImportEntries,
    ...snapshot.integrationConfigs,
    ...snapshot.changeRequestItems,
    ...mfaEncryptedRows(snapshot),
    ...ssoEncryptedRows(snapshot),
  ]) {
    crypto.decrypt(row.encryptedValue);
  }
}

async function confirmRotation(): Promise<void> {
  if (assumeYes) return;
  const terminal = createInterface({ input, output });
  try {
    const answer = await terminal.question('Escribe ROTAR para confirmar la rotación de la clave: ');
    if (answer.trim().toUpperCase() !== 'ROTAR') throw new Error('Rotación cancelada.');
  } finally {
    terminal.close();
  }
}

function printSummary(snapshot: Snapshot): void {
  console.log(`Base de datos: ${databaseFilePath()}`);
  console.log(`EnvironmentVariable: ${snapshot.environmentVariables.length}`);
  console.log(`EnvironmentVariableValue: ${snapshot.environmentVariableValues.length}`);
  console.log(`EnvironmentVersionItem: ${snapshot.environmentVersionItems.length}`);
  console.log(`EnvImportEntry: ${snapshot.envImportEntries.length}`);
  console.log(`IntegrationConfig: ${snapshot.integrationConfigs.length}`);
  console.log(`ChangeRequestItem: ${snapshot.changeRequestItems.length}`);
  console.log(`User.mfa: ${mfaEncryptedRows(snapshot).length}`);
  console.log(`SsoConfig.clientSecret: ${ssoEncryptedRows(snapshot).length}`);
  console.log(`Total cifrado: ${Object.values(snapshot).reduce((total, rows) => total + rows.length, 0)}`);
}

async function main(): Promise<void> {
  const oldKey = readKey('OLD_MASTER_ENCRYPTION_KEY');
  const newKey = readKey('NEW_MASTER_ENCRYPTION_KEY');
  if (oldKey === newKey) throw new Error('La clave nueva debe ser diferente de la antigua.');

  const oldCrypto = cryptoFor(oldKey);
  const newCrypto = cryptoFor(newKey);
  const prisma = createPrismaClient();

  try {
    const snapshot = await readSnapshot(prisma);
    verifyOldKey(snapshot, oldCrypto);
    printSummary(snapshot);

    if (dryRun) {
      console.log('\nDry run correcto: todos los valores se descifran con la clave antigua.');
      return;
    }

    await confirmRotation();
    const backupPath = await createBackup(prisma);
    await prisma.$transaction(
      async (tx) => {
        const fresh = await readSnapshot(tx);
        verifyOldKey(fresh, oldCrypto);
        await rotate(fresh, oldCrypto, newCrypto, tx);
        await verifyNewKey(tx, newCrypto);
      },
      { maxWait: 10_000, timeout: 600_000 },
    );

    console.log('\nRotación completada correctamente.');
    console.log(`Backup previo: ${backupPath}`);
    console.log('Actualiza MASTER_ENCRYPTION_KEY en .env con la clave nueva y reinicia la aplicación.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
