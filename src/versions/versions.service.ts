import { Injectable, NotFoundException } from '@nestjs/common';
import { ChangeType, Prisma } from '../prisma/client';
import { AuditService, type AuditDbClient } from '../audit/audit.service';
import { CryptoService } from '../security/crypto.service';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class VersionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
  ) {}

  async createSnapshot(
    client: AuditDbClient,
    projectId: string,
    environmentId: string,
    actorUserId: string,
    changeType: ChangeType,
    changedKeys: string[],
    comment?: string,
  ) {
    const latest = await client.environmentVersion.findFirst({
      where: { environmentId },
      orderBy: { versionNumber: 'desc' },
      select: { versionNumber: true },
    });
    const variables = await client.environmentVariable.findMany({
      where: { environmentId },
      orderBy: { key: 'asc' },
      select: { key: true, encryptedValue: true },
    });
    const version = await client.environmentVersion.create({
      data: {
        environmentId,
        versionNumber: (latest?.versionNumber ?? 0) + 1,
        createdById: actorUserId,
        changeType,
        comment: comment?.trim() || null,
        items: { create: variables },
      },
    });

    await this.audit.record(client, {
      actorUserId,
      projectId,
      environmentId,
      action: changeType,
      resourceType: 'EnvironmentVersion',
      resourceId: version.id,
      metadata: {
        versionNumber: version.versionNumber,
        changedKeys: [...new Set(changedKeys)].sort(),
      },
    });
    return version;
  }

  async list(projectId: string, environmentId: string) {
    return this.prisma.environmentVersion.findMany({
      where: { environmentId, environment: { projectId } },
      include: {
        createdBy: { select: { email: true } },
        _count: { select: { items: true } },
      },
      orderBy: { versionNumber: 'desc' },
    });
  }

  async get(projectId: string, environmentId: string, versionId: string) {
    const version = await this.prisma.environmentVersion.findFirst({
      where: { id: versionId, environmentId, environment: { projectId } },
      include: {
        createdBy: { select: { email: true } },
        items: { select: { key: true }, orderBy: { key: 'asc' } },
      },
    });
    if (!version) throw new NotFoundException('Version not found');
    return version;
  }

  async restore(
    projectId: string,
    environmentId: string,
    versionId: string,
    actorUserId: string,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const source = await transaction.environmentVersion.findFirst({
        where: { id: versionId, environmentId, environment: { projectId } },
        include: { items: true },
      });
      if (!source) throw new NotFoundException('Version not found');

      const current = await transaction.environmentVariable.findMany({
        where: { environmentId },
        select: { key: true },
      });
      const keys = [...new Set([...current.map((item) => item.key), ...source.items.map((item) => item.key)])];

      await transaction.environmentVariable.deleteMany({ where: { environmentId } });
      if (source.items.length) {
        await transaction.environmentVariable.createMany({
          data: source.items.map((item) => ({
            environmentId,
            key: item.key,
            encryptedValue: item.encryptedValue,
            valueFingerprint: this.crypto.fingerprint(this.crypto.decrypt(item.encryptedValue)),
          })),
        });
      }

      return this.createSnapshot(
        transaction,
        projectId,
        environmentId,
        actorUserId,
        ChangeType.RESTORE,
        keys,
        `Restored version ${source.versionNumber}`,
      );
    });
  }
}
