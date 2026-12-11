import { Injectable } from '@nestjs/common';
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

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(client: AuditDbClient, entry: AuditEntry): Promise<void> {
    const context = getRequestContext();
    await client.auditLog.create({
      data: {
        ...entry,
        requestId: entry.requestId ?? context?.requestId,
        ipAddress: entry.ipAddress ?? context?.ipAddress,
        userAgent: entry.userAgent ?? context?.userAgent,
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
}
