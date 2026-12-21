import { cpSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '../prisma/client';
import { createPrismaClient } from '../prisma/create-client';
import type { ConfigService } from '@nestjs/config';
import { AuditService } from '../audit/audit.service';
import { CryptoService } from '../security/crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import { BackupInspector } from './backup-inspector';
import { BackupsService } from './backups.service';
import { decryptBackupFile, encryptBackupFile } from './backup-crypto';

jest.setTimeout(60_000);

const KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const OTHER_KEY = 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';

describe('BackupsService inspection', () => {
  let root: string;
  let currentPath: string;
  let sourcePath: string;
  let currentClient: PrismaClient;
  let sourceClient: PrismaClient;
  let crypto: CryptoService;
  let service: BackupsService;
  let inspector: BackupInspector;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'envuelto-backup-test-'));
    currentPath = join(root, 'current.db');
    sourcePath = join(root, 'source.db');
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: `file:${currentPath}` },
      stdio: 'pipe',
    });
    cpSync(currentPath, sourcePath);

    currentClient = createPrismaClient(`file:${currentPath}`);
    sourceClient = createPrismaClient(`file:${sourcePath}`);
    crypto = new CryptoService({ getOrThrow: () => KEY } as unknown as ConfigService);
    inspector = new BackupInspector(currentClient as unknown as PrismaService, crypto);
    service = new BackupsService(
      currentClient as unknown as PrismaService,
      crypto,
      { record: async () => undefined } as unknown as AuditService,
      inspector,
    );

    await sourceClient.user.create({
      data: {
        email: 'admin@example.com',
        passwordHash: 'not-used-in-this-test',
        role: 'ADMIN',
        isActive: true,
      },
    });
    await sourceClient.integrationConfig.create({
      data: {
        type: 'S3',
        name: 'Test S3',
        encryptedConfig: crypto.encrypt(JSON.stringify({ region: 'us-east-1', bucket: 'test' })),
      },
    });
  });

  afterAll(async () => {
    await currentClient.$disconnect().catch(() => undefined);
    await sourceClient.$disconnect().catch(() => undefined);
    if (root) rmSync(root, { recursive: true, force: true });
  });

  async function inspect(path: string, name = 'backup.db', actorEmail = 'admin@example.com') {
    const inspectFile = (
      inspector as unknown as {
        inspectFile: (filePath: string, fileName: string, size: number, email?: string) => Promise<unknown>;
      }
    ).inspectFile.bind(inspector);
    return inspectFile(path, name, statSync(path).size, actorEmail) as Promise<{
      schemaMatches: boolean;
      keyVerified: boolean;
      adminEmails: string[];
      errors: string[];
      warnings: string[];
      encrypted: boolean;
      sizeBytes: number;
    }>;
  }

  it('accepts a backup with the same schema, key and an active administrator', async () => {
    const inspection = await inspect(sourcePath);
    expect(inspection.schemaMatches).toBe(true);
    expect(inspection.keyVerified).toBe(true);
    expect(inspection.adminEmails).toEqual(['admin@example.com']);
    expect(inspection.errors).toEqual([]);
    expect(inspection.warnings.join(' ')).toContain('no está cifrado');
  });

  it('inspects a decrypted encrypted backup and keeps the encrypted file size', async () => {
    const encryptedPath = join(root, 'encrypted.envuelto-backup');
    const decryptedPath = join(root, 'encrypted-decrypted.db');
    const passphrase = 'correct horse battery staple';
    await encryptBackupFile(sourcePath, encryptedPath, passphrase);
    await decryptBackupFile(encryptedPath, decryptedPath, passphrase);
    const encryptedSize = statSync(encryptedPath).size;

    const inspectFile = (
      inspector as unknown as {
        inspectFile: (
          filePath: string,
          fileName: string,
          size: number,
          email?: string,
          options?: { encrypted?: boolean; displaySize?: number },
        ) => Promise<{
          schemaMatches: boolean;
          keyVerified: boolean;
          errors: string[];
          warnings: string[];
          encrypted: boolean;
          sizeBytes: number;
        }>;
      }
    ).inspectFile.bind(inspector);
    const inspection = await inspectFile(
      decryptedPath,
      'backup.envuelto-backup',
      encryptedSize,
      'admin@example.com',
      { encrypted: true, displaySize: encryptedSize },
    );

    expect(inspection.encrypted).toBe(true);
    expect(inspection.sizeBytes).toBe(encryptedSize);
    expect(inspection.schemaMatches).toBe(true);
    expect(inspection.keyVerified).toBe(true);
    expect(inspection.errors).toEqual([]);
    expect(inspection.warnings).toEqual([]);
  });

  it('rejects a backup encrypted with another key', async () => {
    const otherCrypto = new CryptoService({ getOrThrow: () => OTHER_KEY } as unknown as ConfigService);
    const otherInspector = new BackupInspector(currentClient as unknown as PrismaService, otherCrypto);
    const otherService = new BackupsService(
      currentClient as unknown as PrismaService,
      otherCrypto,
      { record: async () => undefined } as unknown as AuditService,
      otherInspector,
    );
    const inspectFile = (
      otherInspector as unknown as {
        inspectFile: (filePath: string, fileName: string, size: number, email?: string) => Promise<{ keyVerified: boolean; errors: string[] }>;
      }
    ).inspectFile.bind(otherInspector);
    const inspection = await inspectFile(sourcePath, 'backup.db', statSync(sourcePath).size, 'admin@example.com');
    expect(inspection.keyVerified).toBe(false);
    expect(inspection.errors.join(' ')).toContain('MASTER_ENCRYPTION_KEY');
  });

  it('rejects a backup with a different table structure', async () => {
    const mismatchPath = join(root, 'mismatch.db');
    cpSync(sourcePath, mismatchPath);
    const client = createPrismaClient(`file:${mismatchPath}`);
    try {
      await client.$executeRawUnsafe('DROP TABLE "ProjectTag"');
    } finally {
      await client.$disconnect();
    }
    const inspection = await inspect(mismatchPath, 'mismatch.db');
    expect(inspection.schemaMatches).toBe(false);
    expect(inspection.errors.join(' ')).toContain('estructura de tablas');
  });

  it('rejects a backup without an active administrator', async () => {
    const noAdminPath = join(root, 'no-admin.db');
    cpSync(sourcePath, noAdminPath);
    const client = createPrismaClient(`file:${noAdminPath}`);
    try {
      await client.user.deleteMany();
    } finally {
      await client.$disconnect();
    }
    const inspection = await inspect(noAdminPath, 'no-admin.db');
    expect(inspection.adminEmails).toEqual([]);
    expect(inspection.errors.join(' ')).toContain('administrador activo');
  });

  it('rejects a file that is not SQLite', async () => {
    const invalidPath = join(root, 'invalid.db');
    writeFileSync(invalidPath, 'this is not a sqlite database');
    const inspection = await inspect(invalidPath, 'invalid.db');
    expect(inspection.errors.join(' ')).toContain('SQLite');
  });

  it('copies all tables and clears sessions when applying a backup', async () => {
    const targetPath = join(root, 'apply-target.db');
    const applySourcePath = join(root, 'apply-source.db');
    cpSync(currentPath, targetPath);
    cpSync(sourcePath, applySourcePath);

    const targetClient = createPrismaClient(`file:${targetPath}`);
    const applySourceClient = createPrismaClient(`file:${applySourcePath}`);
    try {
      const sourceUser = await applySourceClient.user.findFirstOrThrow();
      await applySourceClient.session.create({
        data: {
          userId: sourceUser.id,
          tokenHash: 'session-from-backup',
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      await targetClient.workspace.create({
        data: { name: 'Marcador', slug: 'marcador-objetivo' },
      });

      const applyService = new BackupsService(
        targetClient as unknown as PrismaService,
        crypto,
        { record: async () => undefined } as unknown as AuditService,
        new BackupInspector(targetClient as unknown as PrismaService, crypto),
      );
      await (
        applyService as unknown as { copyBackupIntoCurrentDatabase: (source: string) => Promise<void> }
      ).copyBackupIntoCurrentDatabase(applySourcePath);

      expect(await targetClient.workspace.count({ where: { slug: 'marcador-objetivo' } })).toBe(0);
      expect(await targetClient.workspace.count()).toBe(await applySourceClient.workspace.count());
      expect(await targetClient.user.count()).toBe(1);
      expect(await targetClient.user.findFirstOrThrow()).toMatchObject({ email: 'admin@example.com' });
      expect(await targetClient.integrationConfig.count()).toBe(1);
      expect(await targetClient.session.count()).toBe(0);
      expect(await targetClient.$queryRawUnsafe('PRAGMA foreign_key_check')).toEqual([]);
    } finally {
      await targetClient.$disconnect().catch(() => undefined);
      await applySourceClient.$disconnect().catch(() => undefined);
    }
  });
});
