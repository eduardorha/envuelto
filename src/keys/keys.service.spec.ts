import { KeysService } from './keys.service';

function createFixture() {
  const prisma: Record<string, any> = {
    environmentVariable: { findMany: jest.fn().mockResolvedValue([{ encryptedValue: 'k2' }, { encryptedValue: 'k1' }]) },
    environmentVariableValue: { findMany: jest.fn().mockResolvedValue([{ encryptedValue: 'k2' }]) },
    environmentVersionItem: { findMany: jest.fn().mockResolvedValue([{ encryptedValue: 'legacy' }]) },
    envImportEntry: { findMany: jest.fn().mockResolvedValue([]) },
    integrationConfig: { findMany: jest.fn().mockResolvedValue([{ encryptedConfig: 'k1' }]) },
    changeRequestItem: { findMany: jest.fn().mockResolvedValue([{ encryptedValue: 'k2' }, { encryptedValue: null }]) },
    user: {
      findMany: jest.fn().mockResolvedValue([
        { mfaSecretEncrypted: 'k2', mfaPendingSecretEncrypted: null },
      ]),
    },
    ssoConfig: { findMany: jest.fn().mockResolvedValue([{ clientSecretEncrypted: 'k1' }]) },
  };
  const crypto = {
    keyStatus: jest.fn().mockReturnValue({ provider: 'local', currentKeyId: 'k2', keyIds: ['k2', 'k1'] }),
    payloadKeyId: jest.fn((value: string) => value),
    isReady: jest.fn().mockReturnValue(true),
  };
  return { service: new KeysService(prisma as never, crypto as never), prisma, crypto };
}

describe('KeysService', () => {
  it('aggregates key usage and counts payloads pending re-encryption', async () => {
    const { service } = createFixture();

    const status = await service.getStatus();

    expect(status).toEqual({
      provider: 'local',
      ready: true,
      currentKeyId: 'k2',
      keyIds: ['k2', 'k1'],
      total: 8,
      pending: 4,
      usage: [
        { keyId: 'k1', count: 3 },
        { keyId: 'k2', count: 4 },
        { keyId: 'legacy', count: 1 },
      ],
    });
  });

  it('reads every encrypted column source including nullable ones', async () => {
    const { service, prisma } = createFixture();

    await service.getStatus();

    expect(prisma.changeRequestItem.findMany).toHaveBeenCalledWith({
      where: { encryptedValue: { not: null } },
      select: { encryptedValue: true },
    });
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      select: { mfaSecretEncrypted: true, mfaPendingSecretEncrypted: true },
    });
    expect(prisma.ssoConfig.findMany).toHaveBeenCalledWith({ select: { clientSecretEncrypted: true } });
  });
});
