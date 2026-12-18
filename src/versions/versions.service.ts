import { ForbiddenException, Inject, Injectable, NotFoundException, forwardRef } from '@nestjs/common';
import {
  ChangeItemAction,
  ChangeOperationType,
  ChangeType,
  UserRole,
} from '../prisma/client';
import { isProductionEnvironmentRecord } from '../common/production-environment.helper';
import { AuditService, type AuditDbClient } from '../audit/audit.service';
import { ChangeRequestService } from '../change-requests/change-request.service';
import type { SubmitChangeInput, SubmitChangeResult } from '../change-requests/change-request.types';
import { ProjectPermissions } from '../projects/project-permissions';
import { CryptoService } from '../security/crypto.service';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class VersionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
    @Inject(forwardRef(() => ChangeRequestService))
    private readonly changeRequests: ChangeRequestService,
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
    actor: Express.User,
  ): Promise<SubmitChangeResult> {
    const environment = await this.prisma.environment.findFirst({
      where: { id: environmentId, projectId },
      select: { name: true, label: true, isProtected: true },
    });
    if (!environment) throw new NotFoundException('Environment not found');
    if (actor.role === UserRole.EDITOR && isProductionEnvironmentRecord(environment)) {
      throw new ForbiddenException('Editors cannot restore versions in production environments');
    }

    const source = await this.prisma.environmentVersion.findFirst({
      where: { id: versionId, environmentId, environment: { projectId } },
      include: { items: true },
    });
    if (!source) throw new NotFoundException('Version not found');
    const current = await this.prisma.environmentVariable.findMany({
      where: { environmentId },
      select: { key: true },
    });
    const sourceKeys = new Set(source.items.map((item) => item.key));
    const items: SubmitChangeInput['items'] = [
      ...current
        .filter((item) => !sourceKeys.has(item.key))
        .map((item) => ({ action: ChangeItemAction.DELETE, key: item.key })),
      ...source.items.map((item) => ({
        action: ChangeItemAction.UPDATE,
        key: item.key,
        encryptedValue: item.encryptedValue,
      })),
    ];
    if (!items.length) {
      throw new NotFoundException('Version has no changes to restore');
    }

    return this.changeRequests.submit({
      projectId,
      environmentId,
      actor,
      operationType: ChangeOperationType.BULK_UPDATE,
      changeType: ChangeType.RESTORE,
      executionPermission: ProjectPermissions.WRITE_VARIABLES,
      items,
      summary: { versionId, versionNumber: source.versionNumber },
      comment: `Restored version ${source.versionNumber}`,
    });
  }
}
