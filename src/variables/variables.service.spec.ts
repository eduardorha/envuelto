import { ForbiddenException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { CanonicalValuesService } from '../catalog/canonical-values.service';
import { CatalogValidationService } from '../catalog/catalog-validation.service';
import { ChangeRequestService } from '../change-requests/change-request.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { CryptoService } from '../security/crypto.service';
import { VersionsService } from '../versions/versions.service';
import { VariablesService } from './variables.service';

const actor = { id: 'user-1', email: 'actor@example.com', role: 'ADMIN' as const, isActive: true };
const accessMock = () => ({ assertPermissions: jest.fn().mockResolvedValue(undefined) });

describe('VariablesService production restrictions', () => {
  const editor = { id: 'editor-1', email: 'editor@example.com', role: 'EDITOR' as const, isActive: true };
  const production = {
    id: 'env-prod',
    projectId: 'project-1',
    name: 'production',
    label: 'Production',
    isProtected: true,
  };

  function createService() {
    const prisma = {
      environment: { findFirst: jest.fn().mockResolvedValue(production) },
      $transaction: jest.fn(),
    };
    const service = new VariablesService(
      prisma as unknown as PrismaService,
      {} as unknown as CryptoService,
      {} as unknown as VersionsService,
      {} as unknown as CanonicalValuesService,
      {} as unknown as AuditService,
      accessMock() as unknown as ProjectAccessService,
      {} as unknown as CatalogValidationService,
      {} as unknown as ChangeRequestService,
    );
    return { service, prisma };
  }

  it('blocks editors from creating variables in production', async () => {
    const { service, prisma } = createService();

    await expect(
      service.create('project-1', 'env-prod', editor, { key: 'API_KEY', value: 'secret' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('blocks editors from updating variables in production', async () => {
    const { service, prisma } = createService();

    await expect(
      service.update('project-1', 'env-prod', 'var-1', editor, { value: 'secret' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('blocks editors from deleting variables in production', async () => {
    const { service, prisma } = createService();

    await expect(
      service.remove('project-1', 'env-prod', 'var-1', editor),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('VariablesService environment transfer', () => {
  it('uses the target catalog value instead of the source value and submits a change request', async () => {
    const source = { id: 'develop-1', projectId: 'project-1', name: 'develop', isProtected: false };
    const target = { id: 'staging-1', projectId: 'project-1', name: 'staging', isProtected: false };
    const prisma = {
      environment: {
        findFirst: jest.fn()
          .mockResolvedValueOnce(source)
          .mockResolvedValueOnce(target),
      },
      environmentVariable: {
        findMany: jest.fn().mockResolvedValue([{ key: 'AUTH_SERVICE_URL', encryptedValue: 'source-cipher' }]),
      },
      environmentVariableDefinition: {
        findMany: jest.fn().mockResolvedValue([{
          key: 'AUTH_SERVICE_URL',
          values: [{ encryptedValue: 'catalog-staging-cipher' }],
        }]),
      },
    };
    const crypto = {
      decrypt: jest.fn((cipher: string) => cipher === 'catalog-staging-cipher' ? 'http://iam-service-edge-app-staging:3002/graphql' : 'http://54.208.109.128:3002/graphql'),
    };
    const changeRequests = {
      submit: jest.fn().mockResolvedValue({ requestId: 'cr-1', status: 'APPLIED', applied: true, versionId: 'version-1' }),
    };
    const service = new VariablesService(
      prisma as unknown as PrismaService,
      crypto as unknown as CryptoService,
      {} as unknown as VersionsService,
      {} as unknown as CanonicalValuesService,
      {} as unknown as AuditService,
      accessMock() as unknown as ProjectAccessService,
      {} as unknown as CatalogValidationService,
      changeRequests as unknown as ChangeRequestService,
    );

    const result = await service.applyTransfer('project-1', 'develop-1', 'staging', actor);

    expect(result.catalogValues).toBe(1);
    expect(result.applied).toBe(true);
    expect(changeRequests.submit).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'project-1',
      environmentId: 'staging-1',
      actor,
      operationType: 'BULK_COPY',
      changeType: 'IMPORT',
      executionPermission: 'EXECUTE_BULK_OPERATIONS',
      items: [expect.objectContaining({
        action: 'COPY',
        key: 'AUTH_SERVICE_URL',
        encryptedValue: 'catalog-staging-cipher',
      })],
      summary: expect.objectContaining({ entryCount: 1, catalogValues: 1 }),
    }));
  });

  it('lists variables missing from either develop or staging', async () => {
    const prisma = {
      environment: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'develop-1',
            name: 'develop',
            label: 'Develop',
            variables: [{ key: 'APP_PORT' }, { key: 'ONLY_DEVELOP' }],
            project: { id: 'project-1', name: 'BFF', slug: 'bff' },
          },
          {
            id: 'staging-1',
            name: 'staging',
            label: 'Staging',
            variables: [{ key: 'APP_PORT' }, { key: 'ONLY_STAGING' }],
            project: { id: 'project-1', name: 'BFF', slug: 'bff' },
          },
        ]),
      },
    };
    const service = new VariablesService(prisma as unknown as PrismaService, {} as unknown as CryptoService, {} as unknown as VersionsService, {} as unknown as CanonicalValuesService, {} as unknown as AuditService, accessMock() as unknown as ProjectAccessService, {} as unknown as CatalogValidationService, {} as unknown as ChangeRequestService);

    const result = await service.compareEnvironments('project-1');

    expect(result.onlyInSource).toEqual(['ONLY_DEVELOP']);
    expect(result.onlyInTarget).toEqual(['ONLY_STAGING']);
    expect(result.rows).toEqual([
      { key: 'APP_PORT', inSource: true, inTarget: true, missingIn: undefined },
      { key: 'ONLY_DEVELOP', inSource: true, inTarget: false, missingIn: 'TARGET' },
      { key: 'ONLY_STAGING', inSource: false, inTarget: true, missingIn: 'SOURCE' },
    ]);
  });

  it('copies a missing variable through the approval workflow', async () => {
    const prisma = {
      environment: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'develop-1', name: 'develop', projectId: 'project-1', isProtected: false },
          { id: 'staging-1', name: 'staging', projectId: 'project-1', isProtected: false },
        ]),
      },
      environmentVariable: {
        findFirst: jest.fn()
          .mockResolvedValueOnce({ id: 'source-variable', encryptedValue: 'source-cipher' })
          .mockResolvedValueOnce(null),
      },
      environmentVariableDefinition: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
    };
    const crypto = {
      decrypt: jest.fn().mockReturnValue('source-value'),
    };
    const changeRequests = {
      submit: jest.fn().mockResolvedValue({ requestId: 'cr-1', status: 'PENDING_APPROVAL', applied: false }),
    };
    const service = new VariablesService(
      prisma as unknown as PrismaService,
      crypto as unknown as CryptoService,
      {} as unknown as VersionsService,
      {} as unknown as CanonicalValuesService,
      {} as unknown as AuditService,
      accessMock() as unknown as ProjectAccessService,
      {} as unknown as CatalogValidationService,
      changeRequests as unknown as ChangeRequestService,
    );

    const result = await service.copyMissingVariable('project-1', actor, {
      sourceEnvironment: 'develop',
      targetEnvironment: 'staging',
      key: 'ONLY_DEVELOP',
    });

    expect(result.applied).toBe(false);
    expect(result.requestId).toBe('cr-1');
    expect(changeRequests.submit).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'project-1',
      environmentId: 'staging-1',
      actor,
      executionPermission: 'WRITE_VARIABLES',
      items: [expect.objectContaining({
        action: 'COPY',
        key: 'ONLY_DEVELOP',
        encryptedValue: 'source-cipher',
        sourceEnvironmentId: 'develop-1',
      })],
    }));
  });

  it('returns project context when loading a variable for editing', async () => {
    const environment = {
      id: 'environment-1',
      projectId: 'project-1',
      name: 'staging',
      project: { name: 'BFF', slug: 'bff' },
    };
    const variable = {
      id: 'variable-1',
      environmentId: 'environment-1',
      key: 'DATABASE_URL',
      encryptedValue: 'cipher',
    };
    const prisma = {
      environment: { findFirst: jest.fn().mockResolvedValue(environment) },
      environmentVariable: { findFirst: jest.fn().mockResolvedValue(variable) },
    };
    const crypto = { decrypt: jest.fn().mockReturnValue('database-value') };
    const service = new VariablesService(prisma as unknown as PrismaService, crypto as unknown as CryptoService, {} as unknown as VersionsService, {} as unknown as CanonicalValuesService, {} as unknown as AuditService, accessMock() as unknown as ProjectAccessService, {} as unknown as CatalogValidationService, {} as unknown as ChangeRequestService);

    const result = await service.findForEdit('project-1', 'environment-1', 'variable-1');

    expect(result).toEqual({
      environment,
      variable: { ...variable, value: 'database-value' },
    });
  });

});
