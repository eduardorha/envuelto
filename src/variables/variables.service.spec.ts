import { ForbiddenException } from '@nestjs/common';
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
  };

  function createService() {
    const prisma = {
      environment: { findFirst: jest.fn().mockResolvedValue(production) },
      $transaction: jest.fn(),
    };
    const service = new VariablesService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      accessMock() as never,
      {} as never,
      {} as never,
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
  it('uses the target catalog value instead of the source value', async () => {
    const source = { id: 'develop-1', projectId: 'project-1', name: 'develop' };
    const target = { id: 'staging-1', projectId: 'project-1', name: 'staging' };
    const transaction = {
      environment: {
        findFirst: jest.fn()
          .mockResolvedValueOnce(source)
          .mockResolvedValueOnce(target),
      },
      environmentVariable: {
        findMany: jest.fn().mockResolvedValue([{ key: 'AUTH_SERVICE_URL', encryptedValue: 'source-cipher' }]),
        upsert: jest.fn().mockResolvedValue(undefined),
      },
      environmentVariableDefinition: {
        findMany: jest.fn().mockResolvedValue([{
          key: 'AUTH_SERVICE_URL',
          values: [{ encryptedValue: 'catalog-staging-cipher' }],
        }]),
      },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof transaction) => Promise<unknown>) => callback(transaction)),
    };
    const crypto = {
      decrypt: jest.fn((cipher: string) => cipher === 'catalog-staging-cipher' ? 'http://iam-service-edge-app-staging:3002/graphql' : 'http://54.208.109.128:3002/graphql'),
      fingerprint: jest.fn().mockReturnValue('target-fingerprint'),
    };
    const canonical = { upsert: jest.fn().mockResolvedValue(undefined) };
    const versions = { createSnapshot: jest.fn().mockResolvedValue({ id: 'version-1' }) };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new VariablesService(prisma as never, crypto as never, versions as never, canonical as never, audit as never, accessMock() as never, {} as never, {} as never);

    const result = await service.applyTransfer('project-1', 'develop-1', 'staging', actor);

    expect(result.catalogValues).toBe(1);
    expect(canonical.upsert).toHaveBeenCalledWith(
      transaction,
      'project-1',
      'staging-1',
      'AUTH_SERVICE_URL',
      'catalog-staging-cipher',
      'target-fingerprint',
    );
    expect(transaction.environmentVariable.upsert).toHaveBeenCalledWith({
      where: { environmentId_key: { environmentId: 'staging-1', key: 'AUTH_SERVICE_URL' } },
      update: { encryptedValue: 'catalog-staging-cipher', valueFingerprint: 'target-fingerprint' },
      create: { environmentId: 'staging-1', key: 'AUTH_SERVICE_URL', encryptedValue: 'catalog-staging-cipher', valueFingerprint: 'target-fingerprint' },
    });
    expect(versions.createSnapshot).toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalled();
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
    const service = new VariablesService(prisma as never, {} as never, {} as never, {} as never, {} as never, accessMock() as never, {} as never, {} as never);

    const result = await service.compareEnvironments('project-1');

    expect(result.onlyInSource).toEqual(['ONLY_DEVELOP']);
    expect(result.onlyInTarget).toEqual(['ONLY_STAGING']);
    expect(result.rows).toEqual([
      { key: 'APP_PORT', inSource: true, inTarget: true, missingIn: undefined },
      { key: 'ONLY_DEVELOP', inSource: true, inTarget: false, missingIn: 'TARGET' },
      { key: 'ONLY_STAGING', inSource: false, inTarget: true, missingIn: 'SOURCE' },
    ]);
  });

  it('copies a missing variable to the requested target environment', async () => {
    const transaction = {
      environment: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'develop-1', name: 'develop', projectId: 'project-1' },
          { id: 'staging-1', name: 'staging', projectId: 'project-1' },
        ]),
      },
      environmentVariable: {
        findFirst: jest.fn()
          .mockResolvedValueOnce({ id: 'source-variable', encryptedValue: 'source-cipher' })
          .mockResolvedValueOnce(null),
        create: jest.fn().mockResolvedValue(undefined),
      },
      environmentVariableDefinition: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
    };
    const prisma = { $transaction: jest.fn(async (callback: (client: typeof transaction) => Promise<unknown>) => callback(transaction)) };
    const crypto = {
      decrypt: jest.fn().mockReturnValue('source-value'),
      fingerprint: jest.fn().mockReturnValue('source-fingerprint'),
    };
    const canonical = { upsert: jest.fn().mockResolvedValue(undefined) };
    const versions = { createSnapshot: jest.fn().mockResolvedValue({ id: 'version-1' }) };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new VariablesService(prisma as never, crypto as never, versions as never, canonical as never, audit as never, accessMock() as never, {} as never, {} as never);

    await service.copyMissingVariable('project-1', actor, {
      sourceEnvironment: 'develop',
      targetEnvironment: 'staging',
      key: 'ONLY_DEVELOP',
    });

    expect(transaction.environmentVariable.create).toHaveBeenCalledWith({
      data: { environmentId: 'staging-1', key: 'ONLY_DEVELOP', encryptedValue: 'source-cipher', valueFingerprint: 'source-fingerprint' },
    });
    expect(canonical.upsert).toHaveBeenCalledWith(transaction, 'project-1', 'staging-1', 'ONLY_DEVELOP', 'source-cipher', 'source-fingerprint');
    expect(versions.createSnapshot).toHaveBeenCalled();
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
    const service = new VariablesService(prisma as never, crypto as never, {} as never, {} as never, {} as never, accessMock() as never, {} as never, {} as never);

    const result = await service.findForEdit('project-1', 'environment-1', 'variable-1');

    expect(result).toEqual({
      environment,
      variable: { ...variable, value: 'database-value' },
    });
  });

});
