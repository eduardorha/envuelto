import { Injectable } from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import {
  AuthEvent,
  AuthEventResult,
  AuthEventType,
  Prisma,
  PrismaClient,
} from '../prisma/client';
import { getRequestContext } from '../common/request-context';
import { PrismaService } from '../prisma/prisma.service';

export type AuditDbClient = PrismaClient | Prisma.TransactionClient;

export interface AuditEntry {
  actorUserId: string;
  projectId?: string;
  environmentId?: string;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata?: Prisma.InputJsonValue;
  requestId?: string;
  result?: string;
  ipAddress?: string;
  userAgent?: string;
  approvedById?: string;
  beforeFingerprint?: string;
  afterFingerprint?: string;
  changeRequestId?: string;
}

export interface AuthEventEntry {
  type: AuthEventType;
  result: AuthEventResult;
  email?: string;
  userId?: string;
  reason?: string;
  metadata?: Prisma.InputJsonValue;
  requestId?: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface AuthEventFilters {
  type?: AuthEventType;
  email?: string;
  ipAddress?: string;
  from?: Date;
  to?: Date;
}

export interface AuthEventPage {
  items: AuthEvent[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface AuditChainVerification {
  valid: boolean;
  totalRecords: number;
  brokenAt?: string;
  brokenReason?: string;
}

const CHAIN_HASH_SECRET = 'audit-chain-v1';

export function computeChainHash(
  id: string,
  createdAt: Date | string,
  actorUserId: string,
  action: string,
  resourceType: string,
  resourceId: string,
  previousHash: string | null,
  metadata: Prisma.InputJsonValue | undefined,
): string {
  const payload = [
    id,
    String(createdAt),
    actorUserId,
    action,
    resourceType,
    resourceId,
    previousHash ?? '',
    JSON.stringify(metadata ?? {}),
  ].join('|');
  return createHmac('sha256', CHAIN_HASH_SECRET).update(payload).digest('hex');
}

@Injectable()
export class AuditService {
  /**
   * Serializa la lectura de la cabeza de la cadena y la escritura del nuevo
   * registro cuando se usa el cliente raíz. Sin esto, dos escrituras
   * concurrentes pueden leer la misma cabeza y bifurcar la cadena.
   */
  private writeQueue: Promise<unknown> = Promise.resolve();
  private lastChainTimestamp = 0;

  constructor(private readonly prisma: PrismaService) {}

  async record(client: AuditDbClient, entry: AuditEntry): Promise<void> {
    if (client === this.prisma) {
      const run = this.writeQueue.then(() => this.writeRecord(client, entry));
      this.writeQueue = run.catch(() => undefined);
      return run;
    }
    // Dentro de una transacción del llamador, SQLite ya serializa las escrituras.
    await this.writeRecord(client, entry);
  }

  private async writeRecord(client: AuditDbClient, entry: AuditEntry): Promise<void> {
    const context = getRequestContext();

    // Cabeza actual de la cadena (el registro con la fecha más reciente).
    const head = await client.auditLog.findFirst({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { chainHash: true, createdAt: true },
    });
    const previousHash = head?.chainHash ?? null;

    // createdAt estrictamente creciente para que la cabeza sea inequívoca
    // incluso con varias escrituras en el mismo milisegundo.
    const createdAt = new Date(
      Math.max(Date.now(), Math.max(this.lastChainTimestamp, head?.createdAt.getTime() ?? 0) + 1),
    );
    this.lastChainTimestamp = createdAt.getTime();

    const id = randomUUID();
    const chainHash = computeChainHash(
      id,
      createdAt,
      entry.actorUserId,
      entry.action,
      entry.resourceType,
      entry.resourceId,
      previousHash,
      entry.metadata,
    );

    // Una sola escritura: el hash se calcula antes del insert.
    await client.auditLog.create({
      data: {
        ...entry,
        id,
        createdAt,
        requestId: entry.requestId ?? context?.requestId,
        ipAddress: entry.ipAddress ?? context?.ipAddress,
        userAgent: entry.userAgent ?? context?.userAgent,
        previousHash,
        chainHash,
      },
    });
  }

  async recordAuthEvent(client: AuditDbClient, entry: AuthEventEntry): Promise<void> {
    const context = getRequestContext();
    await client.authEvent.create({
      data: {
        type: entry.type,
        result: entry.result,
        email: entry.email?.slice(0, 320).toLowerCase(),
        userId: entry.userId,
        reason: entry.reason?.slice(0, 200),
        metadata: entry.metadata,
        requestId: entry.requestId ?? context?.requestId,
        ipAddress: entry.ipAddress ?? context?.ipAddress,
        userAgent: (entry.userAgent ?? context?.userAgent)?.slice(0, 512),
      },
    });
  }

  async listAuthEvents(
    filters: AuthEventFilters,
    requestedPage: number,
    requestedPageSize: number,
  ): Promise<AuthEventPage> {
    const pageSize = Math.min(Math.max(1, requestedPageSize), 200);
    const where = this.authEventWhere(filters);

    const total = await this.prisma.authEvent.count({ where });
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(Math.max(1, requestedPage), totalPages);

    const items = await this.prisma.authEvent.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });

    return { items, total, page, pageSize, totalPages };
  }

  exportAuthEvents(filters: AuthEventFilters, limit = 10_000): Promise<AuthEvent[]> {
    return this.prisma.authEvent.findMany({
      where: this.authEventWhere(filters),
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(1, limit), 50_000),
    });
  }

  async purgeAuthEventsBefore(cutoff: Date): Promise<number> {
    const result = await this.prisma.authEvent.deleteMany({
      where: { createdAt: { lt: cutoff } },
    });
    return result.count;
  }

  private authEventWhere(filters: AuthEventFilters): Prisma.AuthEventWhereInput {
    const where: Prisma.AuthEventWhereInput = {};

    if (filters.type) where.type = filters.type;

    const email = filters.email?.trim().toLowerCase();
    if (email) where.email = { contains: email };

    const ipAddress = filters.ipAddress?.trim();
    if (ipAddress) where.ipAddress = { contains: ipAddress };

    const createdAt: Prisma.DateTimeFilter = {};
    if (filters.from) createdAt.gte = filters.from;
    if (filters.to) createdAt.lte = filters.to;
    if (Object.keys(createdAt).length) where.createdAt = createdAt;

    return where;
  }

  async verifyAuditChain(projectId?: string): Promise<AuditChainVerification> {
    const batchSize = 500;
    let cursor: string | undefined;
    let expectedPrevious: string | null | undefined;
    let totalRecords = 0;

    for (;;) {
      const records = await this.prisma.auditLog.findMany({
        where: projectId ? { projectId } : {},
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: batchSize,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: {
          id: true,
          createdAt: true,
          actorUserId: true,
          action: true,
          resourceType: true,
          resourceId: true,
          previousHash: true,
          chainHash: true,
          metadata: true,
        },
      });
      if (!records.length) break;

      for (const record of records) {
        if (expectedPrevious === undefined) {
          // Si la retención podó el inicio, la cadena verificable comienza en el
          // registro más antiguo disponible.
          expectedPrevious = record.previousHash;
        }
        const expectedHash = computeChainHash(
          record.id,
          record.createdAt,
          record.actorUserId,
          record.action,
          record.resourceType,
          record.resourceId,
          expectedPrevious,
          record.metadata ?? undefined,
        );

        if (record.previousHash !== expectedPrevious) {
          return {
            valid: false,
            totalRecords,
            brokenAt: record.id,
            brokenReason: `previousHash mismatch: expected ${expectedPrevious}, got ${record.previousHash}`,
          };
        }

        if (record.chainHash !== expectedHash) {
          return {
            valid: false,
            totalRecords,
            brokenAt: record.id,
            brokenReason: `chainHash mismatch: expected ${expectedHash}, got ${record.chainHash}`,
          };
        }

        expectedPrevious = record.chainHash;
      }

      totalRecords += records.length;
      cursor = records[records.length - 1].id;
      if (records.length < batchSize) break;
    }

    return { valid: true, totalRecords };
  }
}
