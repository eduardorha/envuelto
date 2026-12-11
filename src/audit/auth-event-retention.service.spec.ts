import type { ConfigService } from '@nestjs/config';
import { AuthEventRetentionService } from './auth-event-retention.service';

function createService(retentionDays: number) {
  const deleteMany = jest.fn().mockResolvedValue({ count: 3 });
  const service = new AuthEventRetentionService(
    { authEvent: { deleteMany } } as never,
    { getOrThrow: () => retentionDays } as unknown as ConfigService,
  );
  return { service, deleteMany };
}

describe('AuthEventRetentionService', () => {
  it('deletes events older than the configured retention window', async () => {
    const { service, deleteMany } = createService(90);
    const now = new Date('2026-04-01T00:00:00.000Z');

    await expect(service.purgeExpired(now)).resolves.toBe(3);
    expect(deleteMany).toHaveBeenCalledWith({
      where: { createdAt: { lt: new Date('2026-01-01T00:00:00.000Z') } },
    });
  });

  it('does nothing when retention is disabled', async () => {
    const { service, deleteMany } = createService(0);

    await expect(service.purgeExpired()).resolves.toBe(0);
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('does not fail the application when the purge fails', async () => {
    const { service, deleteMany } = createService(30);
    deleteMany.mockRejectedValueOnce(new Error('locked'));

    await expect(service.purgeExpired()).resolves.toBe(0);
  });
});
