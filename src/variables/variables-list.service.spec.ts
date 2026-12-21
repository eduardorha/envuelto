import { AuditService } from '../audit/audit.service';
import { CanonicalValuesService } from '../catalog/canonical-values.service';
import { CatalogValidationService } from '../catalog/catalog-validation.service';
import { ChangeRequestService } from '../change-requests/change-request.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { CryptoService } from '../security/crypto.service';
import { VersionsService } from '../versions/versions.service';
import { VariablesService } from './variables.service';

const projectId = 'project-1';
const environmentId = 'env-1';
const d1 = new Date('2026-01-01T00:00:00Z');
const d2 = new Date('2026-02-01T00:00:00Z');

function createFixture() {
  const environment = {
    id: environmentId,
    projectId,
    name: 'staging',
    label: 'Staging',
    position: 1,
    project: { id: projectId, name: 'BFF', slug: 'bff' },
  };
  const variables = [
    {
      id: 'v1',
      key: 'DATABASE_URL',
      valueFingerprint: 'fp:secret',
      createdAt: d1,
      updatedAt: d1,
      tags: [{ tag: { id: 'tag-1', name: 'db', color: '#000000' } }],
    },
    {
      id: 'v2',
      key: 'API_KEY',
      valueFingerprint: 'fp:',
      createdAt: d2,
      updatedAt: d2,
      tags: [],
    },
  ];
  const prisma = {
    environment: {
      findFirst: jest.fn().mockResolvedValue(environment),
      findMany: jest.fn().mockResolvedValue([
        { id: 'env-0', name: 'develop', label: 'Develop', position: 0 },
        environment,
        { id: 'env-2', name: 'production', label: 'Production', position: 2 },
      ]),
    },
    environmentVariable: { findMany: jest.fn().mockResolvedValue(variables) },
    environmentVariableValue: {
      findMany: jest.fn().mockResolvedValue([
        { valueFingerprint: 'fp:catalog', definition: { key: 'DATABASE_URL' } },
      ]),
    },
    projectTag: { findMany: jest.fn().mockResolvedValue([{ id: 'tag-1', name: 'db', color: '#000000' }]) },
  };
  const validation = {
    normalizeKey: jest.fn((value: string) => value.toLowerCase()),
    loadDefinitionContexts: jest.fn().mockResolvedValue([
      { id: 'def-1', key: 'DATABASE_URL', isSensitive: true, requiredMode: 'NONE', requiredProjectIds: [], rules: [] },
    ]),
    isRequired: jest.fn().mockReturnValue(false),
    validateMetadata: jest.fn().mockReturnValue([]),
  };
  const crypto = {
    fingerprint: jest.fn((value: string) => `fp:${value}`),
    decrypt: jest.fn(),
  };
  const service = new VariablesService(
    prisma as unknown as PrismaService,
    crypto as unknown as CryptoService,
    {} as unknown as VersionsService,
    {} as unknown as CanonicalValuesService,
    {} as unknown as AuditService,
    { assertPermissions: jest.fn() } as unknown as ProjectAccessService,
    validation as unknown as CatalogValidationService,
    {} as unknown as ChangeRequestService,
  );
  return { service, prisma, validation, crypto };
}

describe('VariablesService search and filters', () => {
  it('searches keys case-insensitively', async () => {
    const fixture = createFixture();

    const result = await fixture.service.list(projectId, environmentId, { search: 'database' });

    expect(result.variables.map((variable) => variable.key)).toEqual(['DATABASE_URL']);
    expect(result.pagination.total).toBe(1);
  });

  it('filters by tag', async () => {
    const fixture = createFixture();

    const result = await fixture.service.list(projectId, environmentId, { tagId: 'tag-1' });

    expect(result.variables.map((variable) => variable.key)).toEqual(['DATABASE_URL']);
    expect(result.variables[0].tags).toEqual([{ id: 'tag-1', name: 'db', color: '#000000' }]);
  });

  it('marks empty and catalog values without decrypting', async () => {
    const fixture = createFixture();

    const result = await fixture.service.list(projectId, environmentId);

    const byKey = new Map(result.variables.map((variable) => [variable.key, variable]));
    expect(byKey.get('API_KEY')?.hasValue).toBe(false);
    expect(byKey.get('DATABASE_URL')?.hasValue).toBe(true);
    expect(byKey.get('DATABASE_URL')?.hasCatalogValue).toBe(true);
    expect(byKey.get('API_KEY')?.hasCatalogValue).toBe(false);
    expect(fixture.crypto.decrypt).not.toHaveBeenCalled();
  });

  it('filters by catalog value presence', async () => {
    const fixture = createFixture();

    const result = await fixture.service.list(projectId, environmentId, { hasCatalogValue: true });

    expect(result.variables.map((variable) => variable.key)).toEqual(['DATABASE_URL']);
  });

  it('paginates deterministically by key', async () => {
    const fixture = createFixture();

    const first = await fixture.service.list(projectId, environmentId, { pageSize: 1, page: 1 });
    const second = await fixture.service.list(projectId, environmentId, { pageSize: 1, page: 2 });

    expect(first.variables.map((variable) => variable.key)).toEqual(['API_KEY']);
    expect(second.variables.map((variable) => variable.key)).toEqual(['DATABASE_URL']);
    expect(first.pagination).toEqual({ page: 1, pageSize: 1, total: 2, totalPages: 2 });
  });

  it('caps the page size at the defensive maximum', async () => {
    const fixture = createFixture();

    const result = await fixture.service.list(projectId, environmentId, { pageSize: 5000 });

    expect(result.pagination.pageSize).toBe(100);
  });
});
