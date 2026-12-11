import { AuthEventType } from '../prisma/client';
import { AuditService } from './audit.service';

function createService(total = 0) {
  const count = jest.fn().mockResolvedValue(total);
  const findMany = jest.fn().mockResolvedValue([]);
  const deleteMany = jest.fn().mockResolvedValue({ count: 2 });
  const service = new AuditService({
    authEvent: { count, findMany, deleteMany },
  } as never);
  return { service, count, findMany, deleteMany };
}

describe('AuditService auth event queries', () => {
  it('normalizes filters and paginates', async () => {
    const { service, count, findMany } = createService(120);
    const from = new Date('2026-01-01T00:00:00.000Z');
    const to = new Date('2026-01-31T23:59:59.999Z');

    const result = await service.listAuthEvents(
      {
        type: AuthEventType.LOGIN_FAILED,
        email: '  ADMIN@Example.com ',
        ipAddress: ' 10.0.0.1 ',
        from,
        to,
      },
      3,
      50,
    );

    const where = {
      type: AuthEventType.LOGIN_FAILED,
      email: { contains: 'admin@example.com' },
      ipAddress: { contains: '10.0.0.1' },
      createdAt: { gte: from, lte: to },
    };
    expect(count).toHaveBeenCalledWith({ where });
    expect(findMany).toHaveBeenCalledWith({
      where,
      orderBy: { createdAt: 'desc' },
      skip: 100,
      take: 50,
    });
    expect(result).toEqual({ items: [], total: 120, page: 3, pageSize: 50, totalPages: 3 });
  });

  it('clamps the page to the last available page', async () => {
    const { service, findMany } = createService(10);

    const result = await service.listAuthEvents({}, 99, 50);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 50 }),
    );
    expect(result.page).toBe(1);
    expect(result.totalPages).toBe(1);
  });

  it('purges events before the cutoff', async () => {
    const { service, deleteMany } = createService();
    const cutoff = new Date('2026-01-01T00:00:00.000Z');

    await expect(service.purgeAuthEventsBefore(cutoff)).resolves.toBe(2);
    expect(deleteMany).toHaveBeenCalledWith({ where: { createdAt: { lt: cutoff } } });
  });
});
