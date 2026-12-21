import { AuthEventType } from '../prisma/client';
import { AuditService, computeChainHash } from './audit.service';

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

function chainRecord(index: number, previousHash: string | null, overrides: Record<string, unknown> = {}) {
  const base = {
    id: `log-${index}`,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)),
    actorUserId: 'user-1',
    action: 'ACTION',
    resourceType: 'Resource',
    resourceId: `res-${index}`,
    previousHash,
    metadata: null,
  };
  return {
    ...base,
    chainHash: computeChainHash(
      base.id,
      base.createdAt,
      base.actorUserId,
      base.action,
      base.resourceType,
      base.resourceId,
      base.previousHash,
      undefined,
    ),
    ...overrides,
  };
}

function createChainService(batches: Array<Array<Record<string, unknown>>>) {
  const findMany = jest.fn();
  for (const batch of batches) findMany.mockResolvedValueOnce(batch);
  findMany.mockResolvedValue([]);
  const service = new AuditService({ auditLog: { findMany } } as never);
  return { service, findMany };
}

describe('AuditService chain recording', () => {
  it('chains concurrent records with a single create each and never forks', async () => {
    const rows: Array<Record<string, any>> = [];
    const auditLog = {
      findFirst: jest.fn(async () =>
        rows.length
          ? { chainHash: rows[rows.length - 1].chainHash, createdAt: rows[rows.length - 1].createdAt }
          : null,
      ),
      create: jest.fn(async ({ data }: { data: Record<string, any> }) => {
        rows.push(data);
        return data;
      }),
      update: jest.fn(),
    };
    const prisma = { auditLog } as never;
    const service = new AuditService(prisma);

    await Promise.all([
      service.record(prisma, { actorUserId: 'u-1', action: 'A', resourceType: 'R', resourceId: '1' }),
      service.record(prisma, { actorUserId: 'u-1', action: 'B', resourceType: 'R', resourceId: '2' }),
      service.record(prisma, { actorUserId: 'u-1', action: 'C', resourceType: 'R', resourceId: '3' }),
    ]);

    expect(auditLog.update).not.toHaveBeenCalled();
    expect(auditLog.create).toHaveBeenCalledTimes(3);
    expect(rows).toHaveLength(3);
    expect(rows[0].previousHash).toBeNull();
    expect(rows[1].previousHash).toBe(rows[0].chainHash);
    expect(rows[2].previousHash).toBe(rows[1].chainHash);
    expect(rows[1].createdAt.getTime()).toBeGreaterThan(rows[0].createdAt.getTime());
    expect(rows[2].createdAt.getTime()).toBeGreaterThan(rows[1].createdAt.getTime());
  });
});

describe('AuditService chain verification', () => {
  it('returns valid for an empty audit log', async () => {
    const { service } = createChainService([[]]);

    await expect(service.verifyAuditChain()).resolves.toEqual({ valid: true, totalRecords: 0 });
  });

  it('verifies a valid chain', async () => {
    const first = chainRecord(1, null);
    const second = chainRecord(2, first.chainHash as string);
    const { service } = createChainService([[first, second]]);

    await expect(service.verifyAuditChain()).resolves.toEqual({ valid: true, totalRecords: 2 });
  });

  it('tolerates a prefix pruned by retention', async () => {
    const first = chainRecord(1, 'pruned-previous-hash');
    const second = chainRecord(2, first.chainHash as string);
    const { service } = createChainService([[first, second]]);

    await expect(service.verifyAuditChain()).resolves.toEqual({ valid: true, totalRecords: 2 });
  });

  it('detects a tampered record', async () => {
    const first = chainRecord(1, null);
    const second = chainRecord(2, first.chainHash as string, { action: 'TAMPERED' });
    const { service } = createChainService([[first, second]]);

    const result = await service.verifyAuditChain();

    expect(result.valid).toBe(false);
    expect(result.brokenAt).toBe('log-2');
  });

  it('reads the chain in batches with a cursor', async () => {
    const records = Array.from({ length: 500 }, (_, index) => {
      const previous = index === 0 ? null : `placeholder-${index}`;
      return chainRecord(index, previous);
    });
    // Recompute each chainHash from the actual previous record hash.
    let previousHash: string | null = null;
    for (const record of records) {
      record.previousHash = previousHash;
      record.chainHash = computeChainHash(
        record.id as string,
        record.createdAt as Date,
        record.actorUserId as string,
        record.action as string,
        record.resourceType as string,
        record.resourceId as string,
        previousHash,
        undefined,
      );
      previousHash = record.chainHash as string;
    }
    const tail = chainRecord(501, previousHash);
    const { service, findMany } = createChainService([records, [tail]]);

    const result = await service.verifyAuditChain();

    expect(result).toEqual({ valid: true, totalRecords: 501 });
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ cursor: { id: records[records.length - 1].id }, skip: 1 }),
    );
  });
});
