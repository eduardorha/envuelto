import { BadRequestException, ConflictException } from '@nestjs/common';
import { CatalogRequiredMode, CatalogRuleType } from '../prisma/client';
import { AuditService } from '../audit/audit.service';
import { ChangeRequestService } from '../change-requests/change-request.service';
import { PrismaService } from '../prisma/prisma.service';
import { CryptoService } from '../security/crypto.service';
import { VersionsService } from '../versions/versions.service';
import { CatalogService } from './catalog.service';

describe('CatalogService CRUD', () => {
  const projectId = 'project-1';
  const environmentId = 'environment-1';
  const definitionId = 'definition-1';
  const actorUserId = 'user-1';

  it('creates the variable only in the target environment names across projects', async () => {
    const allEnvironments = [
      { id: 'env-develop-a', projectId: 'project-a', name: 'develop' },
      { id: 'env-staging-a', projectId: 'project-a', name: 'staging' },
      { id: 'env-production-a', projectId: 'project-a', name: 'production' },
      { id: 'env-develop-b', projectId: 'project-b', name: 'develop' },
    ];
    const transaction = {
      environment: {
        findMany: jest.fn(async ({ where }: { where?: { name?: string } }) =>
          allEnvironments.filter((environment) => !where?.name || environment.name === where.name)),
      },
      environmentVariableDefinition: {
        create: jest.fn().mockResolvedValue({ id: definitionId, key: 'API_URL' }),
      },
      environmentVariableDefinitionProject: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
        createMany: jest.fn().mockResolvedValue(undefined),
      },
      environmentVariable: {
        findUnique: jest.fn().mockImplementation(({ where }: { where: { environmentId_key: { environmentId: string } } }) =>
          where.environmentId_key.environmentId === 'env-staging-a'
            ? { encryptedValue: 'existing-cipher' }
            : null),
        create: jest.fn().mockResolvedValue(undefined),
      },
      environmentVariableValue: {
        create: jest.fn().mockResolvedValue(undefined),
      },
    };
    const prisma = { $transaction: jest.fn(async (callback: (client: typeof transaction) => Promise<unknown>) => callback(transaction)) };
    const crypto = {
      encrypt: jest.fn((value: string) => `encrypted:${value}`),
      decrypt: jest.fn().mockReturnValue('existing-value'),
      fingerprint: jest.fn((value: string) => `fingerprint:${value}`),
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const versions = { createSnapshot: jest.fn().mockResolvedValue({ id: 'version-1' }) };
    const service = new CatalogService(prisma as unknown as PrismaService, crypto as unknown as CryptoService, audit as unknown as AuditService, versions as unknown as VersionsService, {} as unknown as ChangeRequestService);

    await service.createDefinition(actorUserId, {
      key: 'API_URL',
      targetEnvironment: 'develop',
      value: 'https://develop.example.test',
      requiredMode: CatalogRequiredMode.NONE,
      isSensitive: true,
    });

    expect(transaction.environmentVariable.create).toHaveBeenNthCalledWith(1, {
      data: { environmentId: 'env-develop-a', key: 'API_URL', encryptedValue: 'encrypted:https://develop.example.test', valueFingerprint: 'fingerprint:https://develop.example.test' },
    });
    expect(transaction.environmentVariable.create).toHaveBeenNthCalledWith(2, {
      data: { environmentId: 'env-develop-b', key: 'API_URL', encryptedValue: 'encrypted:https://develop.example.test', valueFingerprint: 'fingerprint:https://develop.example.test' },
    });
    expect(transaction.environmentVariable.create).toHaveBeenCalledTimes(2);
    expect(transaction.environmentVariableValue.create).toHaveBeenCalledTimes(2);
    expect(transaction.environmentVariable.create).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ environmentId: 'env-production-a' }),
    }));
    expect(transaction.environmentVariableValue.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        definitionId,
        encryptedValue: 'encrypted:https://develop.example.test',
        valueFingerprint: 'fingerprint:https://develop.example.test',
      }),
    });
    expect(versions.createSnapshot).toHaveBeenCalledTimes(2);
    expect(audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      metadata: expect.objectContaining({ propagatedEnvironmentIds: ['env-develop-a', 'env-develop-b'] }),
    }));
  });

  it('renames a definition and updates legacy keys in the project', async () => {
    const transaction = {
      environmentVariableDefinition: {
        findUnique: jest.fn().mockResolvedValue({ id: definitionId, projectId, key: 'OLD_KEY' }),
        update: jest.fn().mockResolvedValue({ id: definitionId, key: 'NEW_KEY' }),
      },
      environment: { findMany: jest.fn().mockResolvedValue([{ id: environmentId }]) },
      environmentVariable: {
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      environmentVariableDefinitionProject: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
        createMany: jest.fn().mockResolvedValue(undefined),
      },
    };
    const prisma = { $transaction: jest.fn(async (callback: (client: typeof transaction) => Promise<unknown>) => callback(transaction)) };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new CatalogService(prisma as unknown as PrismaService, {} as unknown as CryptoService, audit as unknown as AuditService, {} as unknown as VersionsService, {} as unknown as ChangeRequestService);

    await service.updateDefinition(definitionId, actorUserId, {
      key: 'NEW_KEY', description: 'Updated', requiredMode: CatalogRequiredMode.ALL, isSensitive: false,
    });

    expect(transaction.environmentVariable.updateMany).toHaveBeenCalledWith({
      where: { key: 'OLD_KEY' },
      data: { key: 'NEW_KEY' },
    });
    expect(transaction.environmentVariableDefinition.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ key: 'NEW_KEY', requiredMode: CatalogRequiredMode.ALL, isSensitive: false }),
    }));
    expect(audit.record).toHaveBeenCalled();
  });

  it('removes a definition and its legacy variables', async () => {
    const transaction = {
      environmentVariableDefinition: {
        findUnique: jest.fn().mockResolvedValue({ id: definitionId, projectId, key: 'API_URL' }),
        delete: jest.fn().mockResolvedValue(undefined),
      },
      environment: { findMany: jest.fn().mockResolvedValue([{ id: environmentId }]) },
      environmentVariable: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = { $transaction: jest.fn(async (callback: (client: typeof transaction) => Promise<unknown>) => callback(transaction)) };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new CatalogService(prisma as unknown as PrismaService, {} as unknown as CryptoService, audit as unknown as AuditService, {} as unknown as VersionsService, {} as unknown as ChangeRequestService);

    await service.removeDefinition(definitionId, actorUserId);

    expect(transaction.environmentVariable.deleteMany).toHaveBeenCalledWith({
      where: { key: 'API_URL' },
    });
    expect(transaction.environmentVariableDefinition.delete).toHaveBeenCalledWith({ where: { id: definitionId } });
    expect(audit.record).toHaveBeenCalled();
  });

  it('returns canonical values decrypted for the catalog edit screen', async () => {
    const updatedAt = new Date('2026-10-05T12:00:00.000Z');
    const prisma = {
      environmentVariableDefinition: {
        findUnique: jest.fn().mockResolvedValue({
          id: definitionId,
          key: 'API_URL',
          requiredMode: CatalogRequiredMode.SPECIFIC,
          requiredProjects: [{ projectId, project: { id: projectId, name: 'ENVuelto', slug: 'envuelto' } }],
          rules: [],
          values: [{
            id: 'value-1',
            environmentId,
            encryptedValue: 'cipher',
            updatedAt,
            environment: { id: environmentId, name: 'STAGING', project: { id: projectId, name: 'ENVuelto', slug: 'envuelto' } },
          }],
        }),
      },
    };
    const crypto = { decrypt: jest.fn().mockReturnValue('https://api.example.test') };
    const service = new CatalogService(prisma as unknown as PrismaService, crypto as unknown as CryptoService, {} as unknown as AuditService, {} as unknown as VersionsService, {} as unknown as ChangeRequestService);

    const result = await service.getDefinition(definitionId);

    expect(result.requiredProjectIds).toEqual([projectId]);
    expect(result.values[0]).toEqual(expect.objectContaining({ value: 'https://api.example.test', project: expect.objectContaining({ id: projectId }) }));
    expect(result.values[0]).not.toHaveProperty('encryptedValue');
    expect(crypto.decrypt).toHaveBeenCalledWith('cipher');
  });

  it('routes catalog value updates through the approval workflow', async () => {
    const prisma = {
      environmentVariableDefinition: {
        findUnique: jest.fn().mockResolvedValue({ id: definitionId, key: 'API_URL' }),
      },
      environment: {
        findUnique: jest.fn().mockResolvedValue({ id: environmentId, projectId }),
      },
    };
    const crypto = {
      encrypt: jest.fn().mockReturnValue('encrypted-new-value'),
    };
    const changeRequests = {
      submit: jest.fn().mockResolvedValue({ requestId: 'cr-1', status: 'PENDING_APPROVAL', applied: false }),
    };
    const service = new CatalogService(prisma as unknown as PrismaService, crypto as unknown as CryptoService, {} as unknown as AuditService, {} as unknown as VersionsService, changeRequests as unknown as ChangeRequestService);
    const actor = { id: actorUserId, email: 'admin@example.com', role: 'ADMIN' as const, isActive: true };

    const result = await service.updateCatalogValue(definitionId, environmentId, actor, { value: 'new-value' });

    expect(result).toEqual({ requestId: 'cr-1', status: 'PENDING_APPROVAL', applied: false, projectId });
    expect(changeRequests.submit).toHaveBeenCalledWith(expect.objectContaining({
      projectId,
      environmentId,
      actor,
      operationType: 'UPDATE',
      changeType: 'UPDATE',
      executionPermission: 'WRITE_VARIABLES',
      items: [expect.objectContaining({
        action: 'UPDATE',
        key: 'API_URL',
        encryptedValue: 'encrypted-new-value',
      })],
      summary: expect.objectContaining({ source: 'CATALOG_VALUE' }),
    }));
  });

  it('routes canonical value updates through the approval workflow', async () => {
    const prisma = {
      environmentVariableDefinition: {
        findUnique: jest.fn().mockResolvedValue({ id: definitionId, key: 'API_URL' }),
      },
      environment: {
        findFirst: jest.fn().mockResolvedValue({ id: environmentId, projectId }),
      },
    };
    const crypto = { encrypt: jest.fn().mockReturnValue('encrypted-value') };
    const changeRequests = {
      submit: jest.fn().mockResolvedValue({ requestId: 'cr-2', status: 'APPLIED', applied: true, versionId: 'v-1' }),
    };
    const service = new CatalogService(prisma as unknown as PrismaService, crypto as unknown as CryptoService, {} as unknown as AuditService, {} as unknown as VersionsService, changeRequests as unknown as ChangeRequestService);
    const actor = { id: actorUserId, email: 'editor@example.com', role: 'EDITOR' as const, isActive: true };

    const result = await service.setValue(projectId, environmentId, actor, { definitionId, value: 'value' });

    expect(result.applied).toBe(true);
    expect(changeRequests.submit).toHaveBeenCalledWith(expect.objectContaining({
      projectId,
      environmentId,
      actor,
      executionPermission: 'WRITE_VARIABLES',
      items: [expect.objectContaining({ action: 'UPDATE', key: 'API_URL', encryptedValue: 'encrypted-value' })],
    }));
  });

  it('removes a canonical value only from the selected environment', async () => {
    const transaction = {
      environmentVariableDefinition: {
        findUnique: jest.fn().mockResolvedValue({ id: definitionId, projectId, key: 'API_URL' }),
      },
      environment: { findFirst: jest.fn().mockResolvedValue({ id: environmentId, projectId }) },
      environmentVariableValue: {
        findUnique: jest.fn().mockResolvedValue({ id: 'value-1', definitionId, environmentId }),
        delete: jest.fn().mockResolvedValue(undefined),
      },
    };
    const prisma = { $transaction: jest.fn(async (callback: (client: typeof transaction) => Promise<unknown>) => callback(transaction)) };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new CatalogService(prisma as unknown as PrismaService, {} as unknown as CryptoService, audit as unknown as AuditService, {} as unknown as VersionsService, {} as unknown as ChangeRequestService);

    await service.removeValue(projectId, environmentId, definitionId, actorUserId);

    expect(transaction.environmentVariableValue.delete).toHaveBeenCalledWith({ where: { id: 'value-1' } });
    expect(audit.record).toHaveBeenCalled();
  });
});

describe('CatalogService rules', () => {
  const projectId = 'project-1';
  const definitionId = 'definition-1';
  const actorUserId = 'user-1';
  const ruleId = 'rule-1';

  function createService(transaction: Record<string, any>) {
    const prisma = { $transaction: jest.fn(async (callback: (client: typeof transaction) => Promise<unknown>) => callback(transaction)) };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new CatalogService(prisma as unknown as PrismaService, {} as unknown as CryptoService, audit as unknown as AuditService, {} as unknown as VersionsService, {} as unknown as ChangeRequestService);
    return { service, audit };
  }

  it('creates an ALLOWED_ENVIRONMENT rule with its configuration and audits it', async () => {
    const transaction = {
      environmentVariableDefinition: { findUnique: jest.fn().mockResolvedValue({ id: definitionId, key: 'API_URL' }) },
      project: { findUnique: jest.fn().mockResolvedValue({ id: projectId }) },
      catalogRule: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: ruleId }),
      },
    };
    const { service, audit } = createService(transaction);

    await service.addRule(actorUserId, definitionId, {
      type: CatalogRuleType.ALLOWED_ENVIRONMENT,
      projectId,
      environmentName: 'staging',
      environments: ['develop', 'staging'],
    });

    expect(transaction.catalogRule.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        definitionId,
        type: CatalogRuleType.ALLOWED_ENVIRONMENT,
        projectId,
        environmentName: 'staging',
        configuration: { environments: ['develop', 'staging'] },
      }),
    });
    expect(audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      action: 'CATALOG_RULE_CREATED',
      resourceType: 'CatalogRule',
    }));
  });

  it('rejects duplicate rules for the same definition, project and environment', async () => {
    const transaction = {
      environmentVariableDefinition: { findUnique: jest.fn().mockResolvedValue({ id: definitionId, key: 'API_URL' }) },
      project: { findUnique: jest.fn().mockResolvedValue({ id: projectId }) },
      catalogRule: {
        findFirst: jest.fn().mockResolvedValue({ id: ruleId }),
        create: jest.fn(),
      },
    };
    const { service } = createService(transaction);

    await expect(service.addRule(actorUserId, definitionId, {
      type: CatalogRuleType.REQUIRED,
      projectId,
    })).rejects.toBeInstanceOf(ConflictException);
    expect(transaction.catalogRule.create).not.toHaveBeenCalled();
  });

  it('requires at least one environment for ALLOWED_ENVIRONMENT rules', async () => {
    const transaction = {
      environmentVariableDefinition: { findUnique: jest.fn().mockResolvedValue({ id: definitionId, key: 'API_URL' }) },
      catalogRule: { findFirst: jest.fn(), create: jest.fn() },
    };
    const { service } = createService(transaction);

    await expect(service.addRule(actorUserId, definitionId, {
      type: CatalogRuleType.ALLOWED_ENVIRONMENT,
    })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects unknown projects when scoping a rule', async () => {
    const transaction = {
      environmentVariableDefinition: { findUnique: jest.fn().mockResolvedValue({ id: definitionId, key: 'API_URL' }) },
      project: { findUnique: jest.fn().mockResolvedValue(null) },
      catalogRule: { findFirst: jest.fn(), create: jest.fn() },
    };
    const { service } = createService(transaction);

    await expect(service.addRule(actorUserId, definitionId, {
      type: CatalogRuleType.NON_EMPTY,
      projectId: 'missing-project',
    })).rejects.toThrow('Selected project does not exist');
  });

  it('toggles rule enabled state and audits the update', async () => {
    const transaction = {
      environmentVariableDefinition: { findUnique: jest.fn().mockResolvedValue({ id: definitionId, key: 'API_URL' }) },
      catalogRule: {
        findFirst: jest.fn().mockResolvedValue({ id: ruleId, definitionId, type: CatalogRuleType.REQUIRED, enabled: true, projectId: null, environmentName: null }),
        update: jest.fn().mockResolvedValue(undefined),
      },
    };
    const { service, audit } = createService(transaction);

    await service.updateRule(actorUserId, definitionId, ruleId, { enabled: false });

    expect(transaction.catalogRule.update).toHaveBeenCalledWith({ where: { id: ruleId }, data: { enabled: false } });
    expect(audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      action: 'CATALOG_RULE_UPDATED',
      metadata: expect.objectContaining({ enabled: false }),
    }));
  });

  it('refuses environment lists on non ALLOWED_ENVIRONMENT rules', async () => {
    const transaction = {
      environmentVariableDefinition: { findUnique: jest.fn().mockResolvedValue({ id: definitionId, key: 'API_URL' }) },
      catalogRule: {
        findFirst: jest.fn().mockResolvedValue({ id: ruleId, definitionId, type: CatalogRuleType.NON_EMPTY, enabled: true, projectId: null, environmentName: null }),
        update: jest.fn(),
      },
    };
    const { service } = createService(transaction);

    await expect(service.updateRule(actorUserId, definitionId, ruleId, {
      environments: ['develop'],
    })).rejects.toThrow('Only ALLOWED_ENVIRONMENT rules accept an environment list');
  });

  it('deletes a rule and audits the deletion', async () => {
    const transaction = {
      environmentVariableDefinition: { findUnique: jest.fn().mockResolvedValue({ id: definitionId, key: 'API_URL' }) },
      catalogRule: {
        findFirst: jest.fn().mockResolvedValue({ id: ruleId, definitionId, type: CatalogRuleType.REQUIRED, projectId: null, environmentName: null }),
        delete: jest.fn().mockResolvedValue(undefined),
      },
    };
    const { service, audit } = createService(transaction);

    await service.removeRule(actorUserId, definitionId, ruleId);

    expect(transaction.catalogRule.delete).toHaveBeenCalledWith({ where: { id: ruleId } });
    expect(audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'CATALOG_RULE_DELETED' }));
  });
});

describe('CatalogService definitions cache', () => {
  it('reuses the cached definition list and invalidates it after a mutation', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 'definition-1', key: 'API_URL', requiredProjects: [] },
    ]);
    const transaction = {
      environmentVariableDefinition: {
        findUnique: jest.fn().mockResolvedValue({ id: 'definition-1', key: 'API_URL' }),
        delete: jest.fn().mockResolvedValue(undefined),
      },
      environmentVariable: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    const prisma = {
      environmentVariableDefinition: { findMany },
      $transaction: jest.fn(async (callback: (client: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
      ),
    };
    const service = new CatalogService(
      prisma as unknown as PrismaService,
      {} as unknown as CryptoService,
      { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
      {} as unknown as VersionsService,
      {} as unknown as ChangeRequestService,
    );

    await service.listDefinitions();
    await service.listDefinitions();
    expect(findMany).toHaveBeenCalledTimes(1);

    await service.removeDefinition('definition-1', 'user-1');
    await service.listDefinitions();
    expect(findMany).toHaveBeenCalledTimes(2);
  });
});
