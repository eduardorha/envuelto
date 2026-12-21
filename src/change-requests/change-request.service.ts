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
import { AuditService } from '../audit/audit.service';
import { assertEditorMayAccessEnvironment, isProductionEnvironmentRecord } from '../common/production-environment.helper';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { ProjectPermissions } from '../projects/project-permissions';
import { ChangeRequestApplyService } from './change-request-apply.service';
import { importIdOf, versionIdOf } from './change-request-summary';
import { EnvironmentPolicyService } from './environment-policy.service';
import { RequestWithItems, SubmitChangeInput, SubmitChangeResult } from './change-request.types';
import { IntegrationsService } from '../integrations/integrations.service';

const EXPIRATION_MS = 72 * 60 * 60 * 1000;

@Injectable()
export class ChangeRequestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly access: ProjectAccessService,
    private readonly policy: EnvironmentPolicyService,
    private readonly applicator: ChangeRequestApplyService,
    @Optional() private readonly integrations?: IntegrationsService,
  ) {}

  async submit(input: SubmitChangeInput): Promise<SubmitChangeResult> {
    await this.access.assertPermissions(input.actor, input.projectId, [input.executionPermission]);
    if (!input.items.length) throw new BadRequestException('No changes to submit');
    const policy = await this.policy.get(input.environmentId);
    const environmentFingerprint = await this.applicator.computeFingerprint(this.prisma, input.environmentId);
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
      const versionId = await this.applicator.apply(transaction, request, input.actor, input.changeType, input.comment);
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
      const versionId = await this.applicator.apply(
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
      await this.applicator.applyImportHook(transaction, request, ImportStatus.REJECTED);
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
      await this.applicator.applyImportHook(transaction, request, ImportStatus.REJECTED);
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
      return { requestId: id, status: ChangeRequestStatus.APPLIED, applied: true, versionId: versionIdOf(request) };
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
        return { requestId: id, status: ChangeRequestStatus.APPLIED, applied: true, versionId: versionIdOf(fresh) };
      }
      if (fresh.status !== ChangeRequestStatus.APPROVED) {
        throw new BadRequestException('Change request is not approved');
      }
      const versionId = await this.applicator.apply(transaction, fresh, actor, changeType, undefined);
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
        const importId = importIdOf(candidate.summary);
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

  private async expireOne(id: string): Promise<void> {
    await this.prisma.changeRequest.updateMany({
      where: { id, status: { in: [ChangeRequestStatus.PENDING_APPROVAL, ChangeRequestStatus.APPROVED] } },
      data: { status: ChangeRequestStatus.EXPIRED },
    });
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

}
