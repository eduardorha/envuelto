import { BadRequestException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { CatalogValidationService } from '../catalog/catalog-validation.service';
import { ChangeRequestService } from '../change-requests/change-request.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { CryptoService } from '../security/crypto.service';
import { EnvFileService } from './env-file.service';
import { EnvImportsService } from './env-imports.service';

describe('EnvImportsService diff, selection and change requests', () => {
  const projectId = 'project-1';
  const environmentId = 'environment-1';
  const importId = 'import-1';
  const userId = 'user-1';
  const actor = { id: userId, email: 'actor@example.com', role: 'ADMIN' as const, isActive: true };
  const key = 'EDGE_SERVER_BACKEND_URL';

  function createValidationMock(overrides: Partial<Record<string, jest.Mock>> = {}) {
    return {
      normalizeKey: jest.fn((value: string) => value.toLowerCase()),
      loadDefinitionContexts: jest.fn().mockResolvedValue([]),
      validatePresence: jest.fn().mockReturnValue([]),
      validateValue: jest.fn().mockReturnValue([]),
      ...overrides,
    };
  }

  function createFixture(
    options: {
      canonicalValues?: unknown[];
      entries?: Array<{ key: string; encryptedValue: string; lineNumber: number }>;
      existingVariables?: unknown[];
      validation?: ReturnType<typeof createValidationMock>;
    } = {},
  ) {
    const entries = options.entries ?? [{ key, encryptedValue: 'incoming-cipher', lineNumber: 1 }];
    const submission = {
      id: importId,
      status: 'PENDING',
      changeRequestId: null,
      expiresAt: new Date(Date.now() + 60_000),
      originalFilename: 'staging.env',
      contentChecksum: 'checksum-1',
      entries,
      environment: { name: 'STAGING', project: { name: 'BFF', slug: 'bff' } },
    };
    const prisma = {
      envImport: {
        findFirst: jest.fn().mockResolvedValue(submission),
        update: jest.fn().mockResolvedValue(undefined),
      },
      environment: {
        findUnique: jest.fn().mockResolvedValue({ name: 'STAGING' }),
      },
      environmentVariableValue: {
        findMany: jest.fn().mockResolvedValue(options.canonicalValues ?? []),
      },
      environmentVariable: {
        findMany: jest.fn().mockResolvedValue(options.existingVariables ?? []),
      },
    };
    const crypto = {
      decrypt: jest.fn((cipher: string) => {
        if (cipher === 'catalog-cipher') return 'catalog-value';
        if (cipher === 'empty-cipher') return '';
        if (cipher === 'current-cipher') return 'current-value';
        return 'incoming-value';
      }),
      fingerprint: jest.fn((value: string) => `fingerprint:${value}`),
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const validation = options.validation ?? createValidationMock();
    const hookClient = { envImport: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) } };
    const changeRequests = {
      submit: jest.fn(async (input: Record<string, any>) => {
        if (input.onRequestCreated) await input.onRequestCreated(hookClient, 'request-1');
        return { requestId: 'request-1', status: 'APPLIED', applied: true, versionId: 'version-1' };
      }),
    };
    const service = new EnvImportsService(
      prisma as unknown as PrismaService,
      crypto as unknown as CryptoService,
      {} as unknown as EnvFileService,
      audit as unknown as AuditService,
      validation as unknown as CatalogValidationService,
      { assertPermissions: jest.fn().mockResolvedValue(undefined) } as unknown as ProjectAccessService,
      changeRequests as unknown as ChangeRequestService,
    );
    return { service, prisma, crypto, audit, validation, changeRequests, submission };
  }

  it('submits the environment catalog value instead of the incoming .env value', async () => {
    const fixture = createFixture({
      canonicalValues: [{
        encryptedValue: 'catalog-cipher',
        valueFingerprint: 'fingerprint:catalog-value',
        definition: { key },
      }],
    });

    const result = await fixture.service.apply(projectId, environmentId, importId, actor);

    expect(result).toEqual({ requestId: 'request-1', status: 'APPLIED', applied: true, versionId: 'version-1' });
    expect(fixture.changeRequests.submit).toHaveBeenCalledWith(expect.objectContaining({
      operationType: 'IMPORT',
      executionPermission: 'WRITE_VARIABLES',
      items: [expect.objectContaining({ action: 'CREATE', key, encryptedValue: 'catalog-cipher' })],
      summary: expect.objectContaining({ catalogOverrides: 1, importId }),
      onRequestCreated: expect.any(Function),
    }));
    expect(fixture.prisma.envImport.update).not.toHaveBeenCalled();
  });

  it('submits the incoming .env value when the environment has no catalog value', async () => {
    const fixture = createFixture({ canonicalValues: [] });

    await fixture.service.apply(projectId, environmentId, importId, actor);

    expect(fixture.changeRequests.submit).toHaveBeenCalledWith(expect.objectContaining({
      items: [expect.objectContaining({ action: 'CREATE', key, encryptedValue: 'incoming-cipher' })],
      summary: expect.objectContaining({ catalogOverrides: 0 }),
    }));
  });

  it('submits the incoming .env value when the catalog value is empty', async () => {
    const fixture = createFixture({
      canonicalValues: [{
        encryptedValue: 'empty-cipher',
        valueFingerprint: 'fingerprint:',
        definition: { key },
      }],
    });

    await fixture.service.apply(projectId, environmentId, importId, actor);

    expect(fixture.changeRequests.submit).toHaveBeenCalledWith(expect.objectContaining({
      items: [expect.objectContaining({ action: 'CREATE', key, encryptedValue: 'incoming-cipher' })],
    }));
  });

  it('updates the existing variable when the imported key differs only by case', async () => {
    const fixture = createFixture({
      entries: [{ key: 'edge_server_backend_url', encryptedValue: 'incoming-cipher', lineNumber: 1 }],
      existingVariables: [{ key, encryptedValue: 'current-cipher' }],
    });

    await fixture.service.apply(projectId, environmentId, importId, actor);

    expect(fixture.changeRequests.submit).toHaveBeenCalledWith(expect.objectContaining({
      items: [expect.objectContaining({ action: 'UPDATE', key, encryptedValue: 'incoming-cipher' })],
    }));
  });

  it('exposes NEW, UPDATED and MISSING_FROM_FILE categories in the preview', async () => {
    const fixture = createFixture({
      entries: [
        { key: 'database_url', encryptedValue: 'incoming-cipher', lineNumber: 1 },
        { key: 'NEW_KEY', encryptedValue: 'incoming-cipher', lineNumber: 2 },
      ],
      existingVariables: [
        { key: 'DATABASE_URL', encryptedValue: 'current-cipher' },
        { key: 'ONLY_IN_DB', encryptedValue: 'current-cipher' },
      ],
    });

    const result = await fixture.service.getPreview(projectId, environmentId, importId);

    expect(result.entries).toEqual([
      expect.objectContaining({ key: 'database_url', category: 'UPDATED', isNew: false, existingKey: 'DATABASE_URL', defaultSelected: true }),
      expect.objectContaining({ key: 'NEW_KEY', category: 'NEW', isNew: true, existingKey: undefined, defaultSelected: true }),
      expect.objectContaining({ key: 'ONLY_IN_DB', category: 'MISSING_FROM_FILE', deletable: true, defaultSelected: false, lineNumber: null }),
    ]);
    expect(result.summary).toEqual(expect.objectContaining({
      entries: 2,
      newVariables: 1,
      updated: 1,
      missingFromFile: 1,
      applicable: 2,
      deletable: 1,
    }));
  });

  it('marks rows as CATALOG_PRECEDENCE when the canonical value already matches the database', async () => {
    const fixture = createFixture({
      entries: [{ key, encryptedValue: 'incoming-cipher', lineNumber: 1 }],
      canonicalValues: [{
        encryptedValue: 'catalog-cipher',
        valueFingerprint: 'fingerprint:catalog-value',
        definition: { key },
      }],
      existingVariables: [{ key, encryptedValue: 'catalog-cipher' }],
    });

    const result = await fixture.service.getPreview(projectId, environmentId, importId);

    expect(result.entries).toEqual([
      expect.objectContaining({ key, category: 'CATALOG_PRECEDENCE', catalogPrecedence: true, defaultSelected: false }),
    ]);
    expect(result.summary.catalogPrecedence).toBe(1);
    expect(result.summary.applicable).toBe(0);
  });

  it('attaches catalog warnings to preview rows without exposing values', async () => {
    const validation = createValidationMock({
      validateValue: jest.fn().mockReturnValue([
        { key, code: 'EMPTY_VALUE', severity: 'WARNING', message: `Variable ${key} has an empty value` },
      ]),
    });
    const fixture = createFixture({ validation });

    const result = await fixture.service.getPreview(projectId, environmentId, importId);

    expect(result.entries[0].warnings).toEqual([
      { key, code: 'EMPTY_VALUE', severity: 'WARNING', message: `Variable ${key} has an empty value` },
    ]);
    expect(JSON.stringify(result)).not.toContain('incoming-value');
  });

  it('submits only the selected keys', async () => {
    const entries = [
      { key: 'FIRST_KEY', encryptedValue: 'incoming-cipher', lineNumber: 1 },
      { key: 'SECOND_KEY', encryptedValue: 'incoming-cipher', lineNumber: 2 },
    ];
    const fixture = createFixture({ entries });

    await fixture.service.apply(projectId, environmentId, importId, actor, { selectedKeys: ['SECOND_KEY'] });

    const call = fixture.changeRequests.submit.mock.calls[0][0];
    expect(call.items).toHaveLength(1);
    expect(call.items[0]).toEqual(expect.objectContaining({ action: 'CREATE', key: 'SECOND_KEY' }));
  });

  it('rejects selection keys that are not part of the import', async () => {
    const fixture = createFixture();

    await expect(
      fixture.service.apply(projectId, environmentId, importId, actor, { selectedKeys: ['NOT_IN_FILE'] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fixture.changeRequests.submit).not.toHaveBeenCalled();
  });

  it('applies nothing when the submitted selection is empty', async () => {
    const fixture = createFixture();

    await expect(
      fixture.service.apply(projectId, environmentId, importId, actor, { selectedKeys: [] }),
    ).rejects.toThrow('No applicable changes selected');
  });

  it('requires the ELIMINAR phrase before deleting missing variables', async () => {
    const fixture = createFixture({
      existingVariables: [{ key: 'ONLY_IN_DB', encryptedValue: 'current-cipher' }],
    });

    await expect(
      fixture.service.apply(projectId, environmentId, importId, actor, {
        selectedKeys: [key],
        deleteKeys: ['ONLY_IN_DB'],
        deleteConfirmation: 'no',
      }),
    ).rejects.toThrow('Type ELIMINAR to confirm deletions');
    expect(fixture.changeRequests.submit).not.toHaveBeenCalled();
  });

  it('submits DELETE items after explicit confirmation', async () => {
    const fixture = createFixture({
      existingVariables: [{ key: 'ONLY_IN_DB', encryptedValue: 'current-cipher' }],
    });

    await fixture.service.apply(projectId, environmentId, importId, actor, {
      selectedKeys: [key],
      deleteKeys: ['ONLY_IN_DB'],
      deleteConfirmation: 'ELIMINAR',
    });

    const call = fixture.changeRequests.submit.mock.calls[0][0];
    expect(call.items).toEqual([
      expect.objectContaining({ action: 'CREATE', key }),
      expect.objectContaining({ action: 'DELETE', key: 'ONLY_IN_DB' }),
    ]);
    expect(call.summary).toEqual(expect.objectContaining({ deletedCount: 1 }));
  });

  it('rejects deletions for keys that are still present in the file', async () => {
    const fixture = createFixture();

    await expect(
      fixture.service.apply(projectId, environmentId, importId, actor, {
        deleteKeys: [key],
        deleteConfirmation: 'ELIMINAR',
      }),
    ).rejects.toThrow('Keys are not missing from the file');
  });

  it('reports presence warnings from the validation engine without blocking submission', async () => {
    const validation = createValidationMock({
      validatePresence: jest.fn().mockReturnValue([
        { key: 'MISSING_KEY', code: 'MISSING_REQUIRED', severity: 'WARNING', message: 'Required variable MISSING_KEY is missing' },
      ]),
    });
    const fixture = createFixture({ validation });

    const preview = await fixture.service.getPreview(projectId, environmentId, importId);
    expect(preview.missingRequired).toEqual(['MISSING_KEY']);
    expect(preview.summary.warnings).toBe(1);

    await expect(fixture.service.apply(projectId, environmentId, importId, actor)).resolves.toEqual(expect.anything());
    expect(fixture.changeRequests.submit).toHaveBeenCalledWith(expect.objectContaining({
      summary: expect.objectContaining({ warnings: 1 }),
    }));
  });

  it('streams current entries page by page without loading the whole environment', async () => {
    const prisma = {
      environment: { findFirst: jest.fn().mockResolvedValue({ id: environmentId }) },
      environmentVariable: {
        findMany: jest.fn().mockResolvedValueOnce([
          { id: 'v1', key: 'A', encryptedValue: 'cipher-a' },
          { id: 'v2', key: 'B', encryptedValue: 'cipher-b' },
        ]),
      },
    };
    const crypto = { decrypt: jest.fn((cipher: string) => cipher.replace('cipher-', 'value-')) };
    const service = new EnvImportsService(
      prisma as unknown as PrismaService,
      crypto as unknown as CryptoService,
      {} as unknown as EnvFileService,
      {} as unknown as AuditService,
      {} as unknown as CatalogValidationService,
      {} as unknown as ProjectAccessService,
      {} as unknown as ChangeRequestService,
    );

    const entries: Array<{ key: string; value: string }> = [];
    for await (const entry of service.streamCurrentEntries(projectId, environmentId)) {
      entries.push(entry);
    }

    expect(entries).toEqual([
      { key: 'A', value: 'value-a' },
      { key: 'B', value: 'value-b' },
    ]);
    expect(prisma.environmentVariable.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { environmentId },
        orderBy: [{ key: 'asc' }, { id: 'asc' }],
        take: 200,
      }),
    );
  });
});
