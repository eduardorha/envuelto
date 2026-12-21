import { BadRequestException } from '@nestjs/common';
import { CatalogValidationService } from '../catalog/catalog-validation.service';
import { ChangeRequestService } from '../change-requests/change-request.service';
import { EnvFileService } from '../env-file/env-file.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { CryptoService } from '../security/crypto.service';
import { BulkOperationsService } from './bulk.service';

const projectId = 'project-1';
const environmentId = 'env-1';
const actor = { id: 'user-1', email: 'user@example.com', role: 'EDITOR' as const, isActive: true };

function createFixture() {
  const sourceEnvironment = { id: environmentId, name: 'develop', label: 'Develop', project: { name: 'BFF', slug: 'bff' } };
  const targetEnvironment = { id: 'env-2', name: 'staging', label: 'Staging' };
  const selectedVariables = [
    { id: 'v1', key: 'DATABASE_URL', encryptedValue: 'cipher-1', tags: [{ tagId: 'tag-1' }] },
    { id: 'v2', key: 'API_KEY', encryptedValue: 'cipher-2', tags: [] },
  ];
  const prisma = {
    environment: {
      findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
        if (where.name) return where.name === 'staging' ? targetEnvironment : null;
        return sourceEnvironment;
      }),
    },
    environmentVariable: {
      findMany: jest.fn(async ({ select, where }: { select?: unknown; where?: { id?: { in?: string[] } } }) => {
        if (select) return [{ key: 'EXISTING_KEY' }];
        const ids = where?.id?.in ?? [];
        return selectedVariables.filter((variable) => ids.includes(variable.id));
      }),
    },
    projectTag: { findFirst: jest.fn().mockResolvedValue({ id: 'tag-1', name: 'db' }) },
    environmentVariableValue: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const crypto = {
    encrypt: jest.fn((value: string) => `enc:${value}`),
    decrypt: jest.fn((cipher: string) => {
      if (cipher === 'cipher-1') return 'value-1';
      if (cipher === 'cipher-2') return 'value-2';
      if (cipher === 'catalog-cipher') return 'catalog-value';
      return 'value';
    }),
    fingerprint: jest.fn((value: string) => `fp:${value}`),
  };
  const validation = {
    normalizeKey: jest.fn((value: string) => value.toLowerCase()),
    loadDefinitionContexts: jest.fn().mockResolvedValue([]),
    validateValue: jest.fn().mockReturnValue([]),
    isRequired: jest.fn().mockReturnValue(false),
    validateMetadata: jest.fn().mockReturnValue([]),
  };
  const access = { assertPermissions: jest.fn().mockResolvedValue(undefined) };
  const changeRequests = {
    submit: jest.fn().mockResolvedValue({ requestId: 'cr-1', status: 'APPLIED', applied: true, versionId: 'version-1' }),
  };
  const parser = {
    parse: jest.fn().mockReturnValue({ entries: [{ key: 'DATABASE_URL', value: 'new-value', lineNumber: 1 }], errors: [] }),
  };
  const service = new BulkOperationsService(
    prisma as unknown as PrismaService,
    crypto as unknown as CryptoService,
    validation as unknown as CatalogValidationService,
    access as unknown as ProjectAccessService,
    changeRequests as unknown as ChangeRequestService,
    parser as unknown as EnvFileService,
  );
  return { service, prisma, crypto, validation, access, changeRequests, parser };
}

describe('BulkOperationsService', () => {
  it('previews and applies TAG_ADD, skipping variables that already have the tag', async () => {
    const fixture = createFixture();

    const preview = await fixture.service.preview(projectId, environmentId, actor, {
      operation: 'TAG_ADD',
      variableIds: ['v1', 'v2'],
      tagId: 'tag-1',
    });

    expect(preview.rows).toEqual([
      expect.objectContaining({ variableId: 'v1', status: 'SKIP' }),
      expect.objectContaining({ variableId: 'v2', status: 'APPLY', action: 'TAG_ADD' }),
    ]);
    expect(preview.summary.applicable).toBe(1);

    await fixture.service.apply(projectId, environmentId, actor, { operation: 'TAG_ADD', variableIds: ['v1', 'v2'], tagId: 'tag-1' });

    expect(fixture.changeRequests.submit).toHaveBeenCalledWith(expect.objectContaining({
      operationType: 'BULK_TAG',
      items: [expect.objectContaining({ action: 'TAG_ADD', key: 'API_KEY', variableId: 'v2' })],
    }));
  });

  it('previews TAG_REMOVE only for variables that have the tag', async () => {
    const fixture = createFixture();

    const preview = await fixture.service.preview(projectId, environmentId, actor, {
      operation: 'TAG_REMOVE',
      variableIds: ['v1', 'v2'],
      tagId: 'tag-1',
    });

    expect(preview.rows).toEqual([
      expect.objectContaining({ variableId: 'v1', status: 'APPLY', action: 'TAG_REMOVE' }),
      expect.objectContaining({ variableId: 'v2', status: 'SKIP' }),
    ]);
  });

  it('requires a tag for tag operations', async () => {
    const fixture = createFixture();

    await expect(
      fixture.service.preview(projectId, environmentId, actor, { operation: 'TAG_ADD', variableIds: ['v1'] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('builds UPDATE items from a partial .env and skips selected keys not present in the file', async () => {
    const fixture = createFixture();

    const preview = await fixture.service.preview(projectId, environmentId, actor, {
      operation: 'UPDATE',
      variableIds: ['v1', 'v2'],
      content: 'DATABASE_URL=new-value',
    });

    expect(preview.rows).toEqual([
      expect.objectContaining({ variableId: 'v1', status: 'APPLY', action: 'UPDATE' }),
      expect.objectContaining({ variableId: 'v2', status: 'SKIP' }),
    ]);

    await fixture.service.apply(projectId, environmentId, actor, {
      operation: 'UPDATE',
      variableIds: ['v1', 'v2'],
      content: 'DATABASE_URL=new-value',
    });

    expect(fixture.changeRequests.submit).toHaveBeenCalledWith(expect.objectContaining({
      operationType: 'BULK_UPDATE',
      items: [expect.objectContaining({ action: 'UPDATE', key: 'DATABASE_URL', encryptedValue: 'enc:new-value' })],
    }));
  });

  it('rejects .env keys that are not part of the selection', async () => {
    const fixture = createFixture();
    fixture.parser.parse.mockReturnValue({ entries: [{ key: 'UNKNOWN_KEY', value: 'x', lineNumber: 1 }], errors: [] });

    await expect(
      fixture.service.preview(projectId, environmentId, actor, { operation: 'UPDATE', variableIds: ['v1'], content: 'UNKNOWN_KEY=x' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('requires the ELIMINAR phrase for DELETE', async () => {
    const fixture = createFixture();

    await expect(
      fixture.service.preview(projectId, environmentId, actor, { operation: 'DELETE', variableIds: ['v1', 'v2'], confirmation: 'no' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('builds DELETE items after explicit confirmation', async () => {
    const fixture = createFixture();

    await fixture.service.apply(projectId, environmentId, actor, {
      operation: 'DELETE',
      variableIds: ['v1', 'v2'],
      confirmation: 'ELIMINAR',
    });

    expect(fixture.changeRequests.submit).toHaveBeenCalledWith(expect.objectContaining({
      operationType: 'BULK_DELETE',
      items: [
        expect.objectContaining({ action: 'DELETE', key: 'DATABASE_URL' }),
        expect.objectContaining({ action: 'DELETE', key: 'API_KEY' }),
      ],
    }));
  });

  it('detects conflicts when copying to an environment where the key already exists', async () => {
    const fixture = createFixture();
    fixture.prisma.environmentVariable.findMany.mockImplementation(async ({ select, where }: { select?: unknown; where?: { id?: { in?: string[] } } }) => {
      if (select) return [{ key: 'DATABASE_URL' }];
      const ids = where?.id?.in ?? [];
      return [
        { id: 'v1', key: 'DATABASE_URL', encryptedValue: 'cipher-1', tags: [] },
        { id: 'v2', key: 'API_KEY', encryptedValue: 'cipher-2', tags: [] },
      ].filter((variable) => ids.includes(variable.id));
    });

    const preview = await fixture.service.preview(projectId, environmentId, actor, {
      operation: 'COPY',
      variableIds: ['v1', 'v2'],
      targetEnvironment: 'staging',
    });

    expect(preview.target).toEqual({ id: 'env-2', name: 'staging', label: 'Staging' });
    expect(preview.rows).toEqual([
      expect.objectContaining({ variableId: 'v1', status: 'CONFLICT' }),
      expect.objectContaining({ variableId: 'v2', status: 'APPLY', action: 'COPY' }),
    ]);
    expect(preview.summary.conflicts).toBe(1);
  });

  it('uses the target catalog value when copying', async () => {
    const fixture = createFixture();
    fixture.prisma.environmentVariableValue.findMany.mockResolvedValue([
      { encryptedValue: 'catalog-cipher', valueFingerprint: 'fp:catalog', definition: { key: 'API_KEY' } },
    ]);

    await fixture.service.apply(projectId, environmentId, actor, {
      operation: 'COPY',
      variableIds: ['v2'],
      targetEnvironment: 'staging',
    });

    expect(fixture.changeRequests.submit).toHaveBeenCalledWith(expect.objectContaining({
      operationType: 'BULK_COPY',
      items: [expect.objectContaining({ action: 'COPY', key: 'API_KEY', encryptedValue: 'catalog-cipher', sourceEnvironmentId: environmentId })],
    }));
  });

  it('rejects copying into the same environment', async () => {
    const fixture = createFixture();

    await expect(
      fixture.service.preview(projectId, environmentId, actor, { operation: 'COPY', variableIds: ['v1'], targetEnvironment: 'develop' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('enforces the maximum number of variables per operation', async () => {
    const fixture = createFixture();
    const variableIds = Array.from({ length: 101 }, (_, index) => `v${index}`);

    await expect(
      fixture.service.preview(projectId, environmentId, actor, { operation: 'TAG_ADD', variableIds, tagId: 'tag-1' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fixture.changeRequests.submit).not.toHaveBeenCalled();
  });
});
