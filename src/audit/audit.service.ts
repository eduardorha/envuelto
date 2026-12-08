import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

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

@Injectable()
export class AuditService {
  async record(client: AuditDbClient, entry: AuditEntry): Promise<void> {
    await client.auditLog.create({ data: entry });
  }
}
