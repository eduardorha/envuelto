import { BadRequestException, ConflictException } from '@nestjs/common';
import { CatalogRequiredMode, CatalogRuleType } from '../prisma/client';
import { CatalogService } from './catalog.service';

describe('CatalogService CRUD', () => {
  const projectId = 'project-1';
  const environmentId = 'environment-1';
  const definitionId = 'definition-1';
  const actorUserId = 'user-1';

  it('creates the variable in the target environment and only adds missing keys to siblings', async () => {
    const transaction = {
      environment: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'env-develop-a', projectId: 'project-a', name: 'DEVELOP' },
          { id: 'env-staging-a', projectId: 'project-a', name: 'STAGING' },
          { id: 'env-production-a', projectId: 'project-a', name: 'PRODUCTION' },
          { id: 'env-develop-b', projectId: 'project-b', name: 'DEVELOP' },
        ]),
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
    const service = new CatalogService(prisma as never, crypto as never, audit as never, versions as never);

    await service.createDefinition(actorUserId, {
      key: 'API_URL',
      targetEnvironment: 'DEVELOP',
      value: 'https://develop.example.test',
      requiredMode: CatalogRequiredMode.NONE,
      isSensitive: true,
    });

    expect(transaction.environmentVariable.create).toHaveBeenNthCalledWith(1, {
      data: { environmentId: 'env-develop-a', key: 'API_URL', encryptedValue: 'encrypted:https://develop.example.test', valueFingerprint: 'fingerprint:https://develop.example.test' },
    });
    expect(transaction.environmentVariable.create).toHaveBeenNthCalledWith(2, {
      data: { environmentId: 'env-production-a', key: 'API_URL', encryptedValue: 'encrypted:https://develop.example.test', valueFingerprint: 'fingerprint:https://develop.example.test' },
    });
    expect(transaction.environmentVariable.create).toHaveBeenNthCalledWith(3, {
      data: { environmentId: 'env-develop-b', key: 'API_URL', encryptedValue: 'encrypted:https://develop.example.test', valueFingerprint: 'fingerprint:https://develop.example.test' },
    });
    expect(transaction.environmentVariable.create).toHaveBeenCalledTimes(3);
    expect(transaction.environmentVariableValue.create).toHaveBeenCalledTimes(4);
    expect(transaction.environmentVariableValue.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        definitionId,
        encryptedValue: 'encrypted:https://develop.example.test',
        valueFingerprint: 'fingerprint:https://develop.example.test',
      }),
    });
    expect(versions.createSnapshot).toHaveBeenCalledTimes(3);
    expect(audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      metadata: expect.objectContaining({ propagatedEnvironmentIds: ['env-develop-a', 'env-production-a', 'env-develop-b'] }),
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
    const service = new CatalogService(prisma as never, {} as never, audit as never, {} as never);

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
    const service = new CatalogService(prisma as never, {} as never, audit as never, {} as never);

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
    const service = new CatalogService(prisma as never, crypto as never, {} as never, {} as never);

    const result = await service.getDefinition(definitionId);

    expect(result.requiredProjectIds).toEqual([projectId]);
    expect(result.values[0]).toEqual(expect.objectContaining({ value: 'https://api.example.test', project: expect.objectContaining({ id: projectId }) }));
    expect(result.values[0]).not.toHaveProperty('encryptedValue');
    expect(crypto.decrypt).toHaveBeenCalledWith('cipher');
  });

  it('updates a catalog value for one environment', async () => {
    const transaction = {
      environmentVariableDefinition: {
        findUnique: jest.fn().mockResolvedValue({ id: definitionId, key: 'API_URL' }),
      },
      environment: {
        findUnique: jest.fn().mockResolvedValue({ id: environmentId, projectId }),
      },
      environmentVariableValue: {
        upsert: jest.fn().mockResolvedValue({ id: 'catalog-value-1' }),
      },
      environmentVariable: {
        upsert: jest.fn().mockResolvedValue(undefined),
      },
    };
    const prisma = { $transaction: jest.fn(async (callback: (client: typeof transaction) => Promise<unknown>) => callback(transaction)) };
    const crypto = {
      encrypt: jest.fn().mockReturnValue('encrypted-new-value'),
      fingerprint: jest.fn().mockReturnValue('fingerprint-new-value'),
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const versions = { createSnapshot: jest.fn().mockResolvedValue({ id: 'version-2' }) };
    const service = new CatalogService(prisma as never, crypto as never, audit as never, versions as never);

    await service.updateCatalogValue(definitionId, environmentId, actorUserId, { value: 'new-value' });

    expect(transaction.environmentVariableValue.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { definitionId_environmentId: { definitionId, environmentId } },
      update: { encryptedValue: 'encrypted-new-value', valueFingerprint: 'fingerprint-new-value' },
    }));
    expect(transaction.environmentVariable.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { environmentId_key: { environmentId, key: 'API_URL' } },
      update: { encryptedValue: 'encrypted-new-value', valueFingerprint: 'fingerprint-new-value' },
    }));
    expect(versions.createSnapshot).toHaveBeenCalledWith(expect.anything(), projectId, environmentId, actorUserId, 'UPDATE', ['API_URL'], expect.any(String));
    expect(audit.record).toHaveBeenCalled();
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
    const service = new CatalogService(prisma as never, {} as never, audit as never, {} as never);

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
    const service = new CatalogService(prisma as never, {} as never, audit as never, {} as never);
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
