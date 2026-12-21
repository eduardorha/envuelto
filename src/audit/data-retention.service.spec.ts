import { DataRetentionService } from './data-retention.service';

const DAY_MS = 24 * 60 * 60 * 1000;

function createService(
  options: { auditLogRetentionDays?: number; sessionCount?: number; auditCount?: number } = {},
) {
  const prisma = {
    session: { deleteMany: jest.fn().mockResolvedValue({ count: options.sessionCount ?? 0 }) },
    auditLog: { deleteMany: jest.fn().mockResolvedValue({ count: options.auditCount ?? 0 }) },
  };
  const config = {
    getOrThrow: () => options.auditLogRetentionDays ?? 0,
  } as never;
  return { service: new DataRetentionService(prisma as never, config), prisma };
}

describe('DataRetentionService', () => {
  it('always removes expired sessions and never touches active ones', async () => {
    const { service, prisma } = createService({ sessionCount: 3 });
    const now = new Date('2026-01-01T00:00:00.000Z');

    const result = await service.purgeExpired(now);

    expect(prisma.session.deleteMany).toHaveBeenCalledWith({
      where: { expiresAt: { lt: now } },
    });
    expect(result.sessions).toBe(3);
  });

  it('does not prune audit logs when retention is disabled', async () => {
    const { service, prisma } = createService({ auditLogRetentionDays: 0 });

    const result = await service.purgeExpired(new Date('2026-01-01T00:00:00.000Z'));

    expect(prisma.auditLog.deleteMany).not.toHaveBeenCalled();
    expect(result.auditLogs).toBe(0);
  });

  it('prunes audit logs older than the configured retention window', async () => {
    const { service, prisma } = createService({ auditLogRetentionDays: 90, auditCount: 5 });
    const now = new Date('2026-04-01T00:00:00.000Z');
    const cutoff = new Date(now.getTime() - 90 * DAY_MS);

    const result = await service.purgeExpired(now);

    expect(prisma.auditLog.deleteMany).toHaveBeenCalledWith({
      where: { createdAt: { lt: cutoff } },
    });
    expect(result.auditLogs).toBe(5);
  });

  it('swallows database errors and reports zero', async () => {
    const { service, prisma } = createService();
    prisma.session.deleteMany.mockRejectedValue(new Error('locked'));

    await expect(service.purgeExpired()).resolves.toEqual({ sessions: 0, auditLogs: 0 });
  });
});
