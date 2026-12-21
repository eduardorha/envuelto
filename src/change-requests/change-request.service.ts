import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import {
  ChangeItemAction,
  ChangeOperationType,
  ChangeRequestStatus,
  ChangeType,
  ImportStatus,
  Prisma,
  UserRole,
} from '../prisma/client';
import { createHash } from 'node:crypto';
import { AuditDbClient, AuditService } from '../audit/audit.service';
import { assertEditorMayAccessEnvironment, isProductionEnvironmentRecord } from '../common/production-environment.helper';
import { CanonicalValuesService } from '../catalog/canonical-values.service';
import { CryptoService } from '../security/crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { ProjectPermissions } from '../projects/project-permissions';
import { VersionsService } from '../versions/versions.service';
import { EnvironmentPolicyService } from './environment-policy.service';
import { SubmitChangeInput, SubmitChangeResult } from './change-request.types';
import { IntegrationsService } from '../integrations/integrations.service';

type RequestWithItems = Prisma.ChangeRequestGetPayload<{ include: { items: true } }>;

const EXPIRATION_MS = 72 * 60 * 60 * 1000;

@Injectable()
export class ChangeRequestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly canonical: CanonicalValuesService,
    private readonly versions: VersionsService,
    private readonly audit: AuditService,
    private readonly access: ProjectAccessService,
    private readonly policy: EnvironmentPolicyService,
    @Optional() private readonly integrations?: IntegrationsService,
  ) {}

  async submit(input: SubmitChangeInput): Promise<SubmitChangeResult> {
    await this.access.assertPermissions(input.actor, input.projectId, [input.executionPermission]);
    if (!input.items.length) throw new BadRequestException('No changes to submit');
    const policy = await this.policy.get(input.environmentId);
    const environmentFingerprint = await this.computeFingerprint(this.prisma, input.environmentId);
    const summary = { ...(input.summary ?? {}), environmentFingerprint } as Prisma.InputJsonValue;

    const result = await this.prisma.$transaction(async (transaction) => {
      const request = await transaction.changeRequest.create({
        data: {
          projectId: input.projectId,
          environmentId: input.environmentId,
          requestedById: input.actor.id,
          operationType: input.operationType,
          status: policy.requireApproval ? ChangeRequestStatus.PENDING_APPROVAL : ChangeRequestStatus.APPROVED,
          summary,
          approvedById: policy.requireApproval ? null : input.actor.id,
          approvedAt: policy.requireApproval ? null : new Date(),
          expiresAt: new Date(Date.now() + EXPIRATION_MS),
          items: {
            create: input.items.map((item) => ({
              action: item.action,
              key: item.key,
              variableId: item.variableId ?? null,
              encryptedValue: item.encryptedValue ?? null,
              sourceEnvironmentId: item.sourceEnvironmentId ?? null,
              metadata: item.metadata,
            })),
          },
        },
        include: { items: true },
      });

      await this.audit.record(transaction, {
        actorUserId: input.actor.id,
        projectId: input.projectId,
        environmentId: input.environmentId,
        action: 'CHANGE_REQUEST_CREATED',
        resourceType: 'ChangeRequest',
        resourceId: request.id,
        changeRequestId: request.id,
        metadata: {
          operationType: input.operationType,
          itemCount: input.items.length,
          requireApproval: policy.requireApproval,
        },
      });

      if (input.onRequestCreated) {
        await input.onRequestCreated(transaction, request.id);
      }

      if (policy.requireApproval) {
        return { requestId: request.id, status: request.status, applied: false };
      }
      const versionId = await this.applyInternal(transaction, request, input.actor, input.changeType, input.comment);
      return { requestId: request.id, status: ChangeRequestStatus.APPLIED, applied: true, versionId };
    });
    await this.notify(
      result.applied ? 'change_request.applied' : 'change_request.created',
      input.projectId,
      input.environmentId,
      input.actor,
    );
    return result;
  }

  async approve(projectId: string, id: string, actor: Express.User): Promise<SubmitChangeResult> {
    await this.access.assertPermissions(actor, projectId, [ProjectPermissions.APPROVE_CHANGES]);
    const request = await this.load(projectId, id);
    if (request.status !== ChangeRequestStatus.PENDING_APPROVAL) {
      throw new BadRequestException('Change request is not pending approval');
    }
    if (request.expiresAt <= new Date()) {
      await this.expireOne(id);
      throw new BadRequestException('Change request has expired');
    }
    const environment = await this.prisma.environment.findUnique({
      where: { id: request.environmentId },
      select: { name: true, label: true, isProtected: true },
    });
    if (environment) {
      assertEditorMayAccessEnvironment(actor, environment, 'Editors cannot approve changes in production environments');
    }
    await this.assertCanApprove(request, actor);
    const changeType = this.changeTypeFor(request.operationType);

    return this.prisma.$transaction(async (transaction) => {
      const fresh = await transaction.changeRequest.findUnique({ where: { id }, include: { items: true } });
      if (!fresh) throw new NotFoundException('Change request not found');
      if (fresh.status !== ChangeRequestStatus.PENDING_APPROVAL) {
        throw new BadRequestException('Change request is not pending approval');
      }
      await transaction.changeRequest.update({
        where: { id },
        data: { status: ChangeRequestStatus.APPROVED, approvedById: actor.id, approvedAt: new Date() },
      });
      await this.audit.record(transaction, {
        actorUserId: actor.id,
        projectId,
        environmentId: fresh.environmentId,
        action: 'CHANGE_REQUEST_APPROVED',
        resourceType: 'ChangeRequest',
        resourceId: id,
        approvedById: actor.id,
        changeRequestId: id,
        metadata: { operationType: fresh.operationType },
      });
      const versionId = await this.applyInternal(
        transaction,
        { ...fresh, status: ChangeRequestStatus.APPROVED },
        actor,
        changeType,
        undefined,
      );
      return { requestId: id, status: ChangeRequestStatus.APPLIED, applied: true, versionId };
    }).then(async (result) => {
      await this.notify('change_request.approved', projectId, request.environmentId, actor);
      await this.notify('change_request.applied', projectId, request.environmentId, actor);
      return result;
    });
  }

  async reject(projectId: string, id: string, actor: Express.User, reason?: string): Promise<void> {
    await this.access.assertPermissions(actor, projectId, [ProjectPermissions.APPROVE_CHANGES]);
    const request = await this.load(projectId, id);
    if (request.status !== ChangeRequestStatus.PENDING_APPROVAL) {
      throw new BadRequestException('Change request is not pending approval');
    }
    await this.assertCanManageProduction(request.environmentId, actor);
    await this.prisma.$transaction(async (transaction) => {
      await transaction.changeRequest.update({
        where: { id },
        data: {
          status: ChangeRequestStatus.REJECTED,
          rejectedAt: new Date(),
          rejectionReason: reason?.trim() || null,
        },
      });
      await this.audit.record(transaction, {
        actorUserId: actor.id,
        projectId,
        environmentId: request.environmentId,
        action: 'CHANGE_REQUEST_REJECTED',
        resourceType: 'ChangeRequest',
        resourceId: id,
        changeRequestId: id,
        metadata: { operationType: request.operationType, hasReason: Boolean(reason?.trim()) },
      });
      await this.applyImportHook(transaction, request, ImportStatus.REJECTED);
    });
    await this.notify('change_request.rejected', projectId, request.environmentId, actor);
  }

  async cancel(projectId: string, id: string, actor: Express.User): Promise<void> {
    const request = await this.load(projectId, id);
    const isRequester = request.requestedById === actor.id;
    if (!isRequester && actor.role !== UserRole.ADMIN) {
      await this.access.assertPermissions(actor, projectId, [ProjectPermissions.APPROVE_CHANGES]);
    }
    if (
      request.status !== ChangeRequestStatus.PENDING_APPROVAL &&
      request.status !== ChangeRequestStatus.APPROVED
    ) {
      throw new BadRequestException('Change request cannot be cancelled');
    }
    await this.assertCanManageProduction(request.environmentId, actor);
    await this.prisma.$transaction(async (transaction) => {
      await transaction.changeRequest.update({ where: { id }, data: { status: ChangeRequestStatus.CANCELLED } });
      await this.audit.record(transaction, {
        actorUserId: actor.id,
        projectId,
        environmentId: request.environmentId,
        action: 'CHANGE_REQUEST_CANCELLED',
        resourceType: 'ChangeRequest',
        resourceId: id,
        changeRequestId: id,
        metadata: { operationType: request.operationType },
      });
      await this.applyImportHook(transaction, request, ImportStatus.REJECTED);
    });
  }

  /**
   * Restaura una versión del entorno como change request (respeta aprobación,
   * auditoría y protección de entornos).
   */
  async restoreFromVersion(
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
    assertEditorMayAccessEnvironment(
      actor,
      environment,
      'Editors cannot restore versions in production environments',
    );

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

    return this.submit({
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

  async apply(projectId: string, id: string, actor: Express.User): Promise<SubmitChangeResult> {
    await this.access.assertPermissions(actor, projectId, [ProjectPermissions.APPROVE_CHANGES]);
    const request = await this.load(projectId, id);
    if (request.status === ChangeRequestStatus.APPLIED) {
      return { requestId: id, status: ChangeRequestStatus.APPLIED, applied: true, versionId: this.versionIdOf(request) };
    }
    if (request.status !== ChangeRequestStatus.APPROVED) {
      throw new BadRequestException('Change request is not approved');
    }
    await this.assertCanManageProduction(request.environmentId, actor);
    const changeType = this.changeTypeFor(request.operationType);
    const result = await this.prisma.$transaction(async (transaction) => {
      const fresh = await transaction.changeRequest.findUnique({ where: { id }, include: { items: true } });
      if (!fresh) throw new NotFoundException('Change request not found');
      if (fresh.status === ChangeRequestStatus.APPLIED) {
        return { requestId: id, status: ChangeRequestStatus.APPLIED, applied: true, versionId: this.versionIdOf(fresh) };
      }
      if (fresh.status !== ChangeRequestStatus.APPROVED) {
        throw new BadRequestException('Change request is not approved');
      }
      const versionId = await this.applyInternal(transaction, fresh, actor, changeType, undefined);
      return { requestId: id, status: ChangeRequestStatus.APPLIED, applied: true, versionId };
    });
    await this.notify('change_request.applied', projectId, request.environmentId, actor);
    return result;
  }

  private async notify(event: string, projectId: string, environmentId: string, actor: Express.User): Promise<void> {
    if (!this.integrations) return;
    await this.integrations
      .notifyEvent(event, projectId, environmentId, actor.id, actor.email)
      .catch(() => undefined);
  }

  async expire(): Promise<number> {
    const now = new Date();
    const candidates = await this.prisma.changeRequest.findMany({
      where: {
        status: { in: [ChangeRequestStatus.PENDING_APPROVAL, ChangeRequestStatus.APPROVED] },
        expiresAt: { lt: now },
      },
      select: {
        id: true,
        requestedById: true,
        projectId: true,
        environmentId: true,
        operationType: true,
        summary: true,
      },
    });
    if (!candidates.length) return 0;

    await this.prisma.$transaction(async (transaction) => {
      await transaction.changeRequest.updateMany({
        where: { id: { in: candidates.map((candidate) => candidate.id) } },
        data: { status: ChangeRequestStatus.EXPIRED },
      });
      for (const candidate of candidates) {
        await this.audit.record(transaction, {
          actorUserId: candidate.requestedById,
          projectId: candidate.projectId,
          environmentId: candidate.environmentId,
          action: 'CHANGE_REQUEST_EXPIRED',
          resourceType: 'ChangeRequest',
          resourceId: candidate.id,
          changeRequestId: candidate.id,
          metadata: { operationType: candidate.operationType, system: true },
        });
        const importId = this.importIdOf(candidate.summary);
        if (importId) {
          await transaction.envImport.updateMany({
            where: { id: importId, status: ImportStatus.PENDING },
            data: { status: ImportStatus.EXPIRED },
          });
          await transaction.envImportEntry.deleteMany({ where: { importId } });
        }
      }
    });
    return candidates.length;
  }

  private async assertCanManageProduction(environmentId: string, actor: Express.User): Promise<void> {
    if (actor.role !== UserRole.EDITOR) return;
    const environment = await this.prisma.environment.findUnique({
      where: { id: environmentId },
      select: { isProtected: true },
    });
    if (environment) {
      assertEditorMayAccessEnvironment(actor, environment, 'Editors cannot manage changes in protected environments');
    }
  }

  async list(
    projectId: string,
    filters: { status?: ChangeRequestStatus; environmentId?: string } = {},
    options: { excludeProtected?: boolean } = {},
  ) {
    return this.prisma.changeRequest.findMany({
      where: {
        projectId,
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.environmentId ? { environmentId: filters.environmentId } : {}),
        ...(options.excludeProtected ? { environment: { isProtected: false } } : {}),
      },
      include: {
        requestedBy: { select: { email: true } },
        approvedBy: { select: { email: true } },
        environment: { select: { name: true, isProtected: true } },
        _count: { select: { items: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async get(projectId: string, id: string) {
    const request = await this.prisma.changeRequest.findFirst({
      where: { id, projectId },
      include: {
        items: true,
        requestedBy: { select: { email: true } },
        approvedBy: { select: { email: true } },
        environment: { select: { id: true, name: true, isProtected: true } },
      },
    });
    if (!request) throw new NotFoundException('Change request not found');
    return request;
  }

  private async load(projectId: string, id: string): Promise<RequestWithItems> {
    const request = await this.prisma.changeRequest.findFirst({ where: { id, projectId }, include: { items: true } });
    if (!request) throw new NotFoundException('Change request not found');
    return request;
  }

  private async assertCanApprove(request: RequestWithItems, actor: Express.User): Promise<void> {
    if (request.requestedById !== actor.id) return;
    if (actor.role !== UserRole.ADMIN) {
      throw new ForbiddenException('A user cannot approve their own change request');
    }
    const policy = await this.policy.get(request.environmentId);
    if (!policy.allowAdminSelfApproval) {
      throw new ForbiddenException('Admin self-approval is disabled for this environment');
    }
  }

  private async applyInternal(
    client: AuditDbClient,
    request: RequestWithItems,
    actor: Express.User,
    changeType: ChangeType,
    comment: string | undefined,
  ): Promise<string> {
    if (request.status === ChangeRequestStatus.APPLIED) return this.versionIdOf(request) ?? '';
    if (request.status !== ChangeRequestStatus.APPROVED) {
      throw new BadRequestException('Change request is not approved');
    }

    const storedFingerprint = this.fingerprintOf(request.summary);
    if (storedFingerprint) {
      const current = await this.computeFingerprint(client, request.environmentId);
      if (current !== storedFingerprint) {
        throw new ConflictException('Environment changed since this request was created; review it again');
      }
    }

    const changedKeys: string[] = [];
    let appliedCount = 0;
    let deletedCount = 0;
    let taggedCount = 0;

    const deleteItems = request.items.filter((item) => item.action === ChangeItemAction.DELETE);
    const valueItems = request.items.filter(
      (item) =>
        item.action === ChangeItemAction.CREATE ||
        item.action === ChangeItemAction.UPDATE ||
        item.action === ChangeItemAction.COPY,
    );
    const tagItems = request.items.filter(
      (item) => item.action === ChangeItemAction.TAG_ADD || item.action === ChangeItemAction.TAG_REMOVE,
    );

    // Borrados agrupados: una sola operación por tabla en lugar de una por variable.
    if (deleteItems.length) {
      const keys = deleteItems.map((item) => item.key);
      await client.environmentVariable.deleteMany({
        where: { environmentId: request.environmentId, key: { in: keys } },
      });
      await client.environmentVariableValue.deleteMany({
        where: { environmentId: request.environmentId, definition: { key: { in: keys } } },
      });
      changedKeys.push(...keys);
      deletedCount += keys.length;
    }

    // Altas/actualizaciones: precalcular valores y agrupar la escritura.
    if (valueItems.length) {
      const prepared = valueItems.map((item) => {
        if (!item.encryptedValue) throw new BadRequestException(`Change item ${item.key} has no value`);
        const value = this.crypto.decrypt(item.encryptedValue);
        return { key: item.key, encryptedValue: item.encryptedValue, fingerprint: this.crypto.fingerprint(value) };
      });

      const existing = await client.environmentVariable.findMany({
        where: { environmentId: request.environmentId, key: { in: prepared.map((entry) => entry.key) } },
        select: { key: true },
      });
      const existingKeys = new Set(existing.map((entry) => entry.key));
      const toCreate = prepared.filter((entry) => !existingKeys.has(entry.key));

      if (toCreate.length) {
        await client.environmentVariable.createMany({
          data: toCreate.map((entry) => ({
            environmentId: request.environmentId,
            key: entry.key,
            encryptedValue: entry.encryptedValue,
            valueFingerprint: entry.fingerprint,
          })),
        });
      }
      for (const entry of prepared) {
        if (!existingKeys.has(entry.key)) continue;
        await client.environmentVariable.update({
          where: { environmentId_key: { environmentId: request.environmentId, key: entry.key } },
          data: { encryptedValue: entry.encryptedValue, valueFingerprint: entry.fingerprint },
        });
      }

      await this.canonical.upsertMany(client, request.environmentId, prepared);
      changedKeys.push(...prepared.map((entry) => entry.key));
      appliedCount += prepared.length;
    }

    for (const item of tagItems) {
      const tagId = this.tagIdOf(item.metadata);
      if (!item.variableId || !tagId) throw new BadRequestException(`Change item ${item.key} has no tag reference`);
      if (item.action === ChangeItemAction.TAG_ADD) {
        await client.environmentVariableTag.upsert({
          where: { variableId_tagId: { variableId: item.variableId, tagId } },
          update: {},
          create: { variableId: item.variableId, tagId, createdById: actor.id },
        });
      } else {
        await client.environmentVariableTag.deleteMany({
          where: { variableId: item.variableId, tagId },
        });
      }
      taggedCount += 1;
    }

    const unsupported = request.items.find(
      (item) =>
        ![
          ChangeItemAction.DELETE,
          ChangeItemAction.CREATE,
          ChangeItemAction.UPDATE,
          ChangeItemAction.COPY,
          ChangeItemAction.TAG_ADD,
          ChangeItemAction.TAG_REMOVE,
        ].includes(item.action),
    );
    if (unsupported) {
      throw new BadRequestException(`Unsupported change action: ${unsupported.action}`);
    }

    let versionId: string | undefined;
    if (changedKeys.length) {
      const version = await this.versions.createSnapshot(
        client,
        request.projectId,
        request.environmentId,
        actor.id,
        changeType,
        changedKeys,
        comment,
      );
      versionId = version.id;
    }
    await client.changeRequest.update({
      where: { id: request.id },
      data: {
        status: ChangeRequestStatus.APPLIED,
        appliedAt: new Date(),
        summary: this.withVersionId(request.summary, versionId),
      },
    });
    await this.audit.record(client, {
      actorUserId: actor.id,
      projectId: request.projectId,
      environmentId: request.environmentId,
      action: 'CHANGE_REQUEST_APPLIED',
      resourceType: 'ChangeRequest',
      resourceId: request.id,
      approvedById: actor.id,
      changeRequestId: request.id,
      metadata: { versionId: versionId ?? null, appliedCount, deletedCount, taggedCount, operationType: request.operationType },
    });
    await this.applyImportHook(client, request, ImportStatus.APPLIED);
    return versionId ?? '';
  }

  private async applyImportHook(client: AuditDbClient, request: RequestWithItems, status: ImportStatus): Promise<void> {
    const importId = this.importIdOf(request.summary);
    if (!importId) return;
    const data = status === ImportStatus.APPLIED ? { status, appliedAt: new Date() } : { status };
    await client.envImport.updateMany({ where: { id: importId }, data });
    await client.envImportEntry.deleteMany({ where: { importId } });
  }

  private async expireOne(id: string): Promise<void> {
    await this.prisma.changeRequest.updateMany({
      where: { id, status: { in: [ChangeRequestStatus.PENDING_APPROVAL, ChangeRequestStatus.APPROVED] } },
      data: { status: ChangeRequestStatus.EXPIRED },
    });
  }

  private async computeFingerprint(client: AuditDbClient, environmentId: string): Promise<string> {
    const variables = await client.environmentVariable.findMany({
      where: { environmentId },
      select: { key: true, valueFingerprint: true },
      orderBy: { key: 'asc' },
    });
    const payload = variables.map((variable) => `${variable.key}:${variable.valueFingerprint ?? ''}`).join('\n');
    return createHash('sha256').update(payload).digest('hex');
  }

  private changeTypeFor(operationType: ChangeOperationType): ChangeType {
    switch (operationType) {
      case ChangeOperationType.CREATE:
        return ChangeType.CREATE;
      case ChangeOperationType.UPDATE:
        return ChangeType.UPDATE;
      case ChangeOperationType.BULK_UPDATE:
        return ChangeType.UPDATE;
      case ChangeOperationType.DELETE:
      case ChangeOperationType.BULK_DELETE:
        return ChangeType.DELETE;
      default:
        return ChangeType.IMPORT;
    }
  }

  private fingerprintOf(summary: Prisma.JsonValue): string | undefined {
    const value = this.summaryObject(summary).environmentFingerprint;
    return typeof value === 'string' ? value : undefined;
  }

  private versionIdOf(request: { summary: Prisma.JsonValue }): string | undefined {
    const value = this.summaryObject(request.summary).versionId;
    return typeof value === 'string' ? value : undefined;
  }

  private importIdOf(summary: Prisma.JsonValue): string | undefined {
    const value = this.summaryObject(summary).importId;
    return typeof value === 'string' ? value : undefined;
  }

  private tagIdOf(metadata: Prisma.JsonValue): string | undefined {
    if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
      const value = (metadata as Record<string, unknown>).tagId;
      if (typeof value === 'string') return value;
    }
    return undefined;
  }

  private summaryObject(summary: Prisma.JsonValue): Record<string, unknown> {
    if (summary && typeof summary === 'object' && !Array.isArray(summary)) {
      return summary as Record<string, unknown>;
    }
    return {};
  }

  private withVersionId(summary: Prisma.JsonValue, versionId: string | undefined): Prisma.InputJsonValue {
    return { ...this.summaryObject(summary), ...(versionId ? { versionId } : {}) };
  }
}
