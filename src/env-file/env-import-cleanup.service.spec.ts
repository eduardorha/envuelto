import { EnvImportCleanupService } from './env-import-cleanup.service';

function createFixture() {
  const prisma = {
    envImport: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    envImportEntry: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
  };
  return { service: new EnvImportCleanupService(prisma as never), prisma };
}

describe('EnvImportCleanupService', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('marks expired pending imports and deletes their entries', async () => {
    const { service, prisma } = createFixture();

    await service.cleanupExpired();

    expect(prisma.envImport.updateMany).toHaveBeenCalledWith({
      where: { status: 'PENDING', expiresAt: { lt: expect.any(Date) } },
      data: { status: 'EXPIRED' },
    });
    expect(prisma.envImportEntry.deleteMany).toHaveBeenCalledWith({
      where: {
        import: {
          status: { in: ['APPLIED', 'REJECTED', 'EXPIRED'] },
          expiresAt: { lt: expect.any(Date) },
        },
      },
    });
  });

  it('runs on start and every hour, and stops on destroy', async () => {
    const { service, prisma } = createFixture();
    const spy = jest.spyOn(service, 'cleanupExpired').mockResolvedValue(undefined);

    service.onModuleInit();
    expect(spy).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(60 * 60 * 1000);
    expect(spy).toHaveBeenCalledTimes(2);

    service.onModuleDestroy();
    jest.advanceTimersByTime(60 * 60 * 1000);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(prisma.envImport.updateMany).not.toHaveBeenCalled();
  });
});
