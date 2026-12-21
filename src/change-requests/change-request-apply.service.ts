import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ChangeItemAction, ChangeRequestStatus, ChangeType, ImportStatus, Prisma } from '../prisma/client';
import { AuditDbClient, AuditService } from '../audit/audit.service';
import { CanonicalValuesService } from '../catalog/canonical-values.service';
import { CryptoService } from '../security/crypto.service';
import { VersionsService } from '../versions/versions.service';
import type { RequestWithItems } from './change-request.types';
import { fingerprintOf, importIdOf, versionIdOf, withVersionId } from './change-request-summary';

/**
 * Aplica los ítems de una change request aprobada sobre el entorno:
 * escrituras por lotes, valores canónicos, snapshot de versión y auditoría.
 * Vive separado de ChangeRequestService para mantener el ciclo de vida
 * (crear/aprobar/rechazar/expirar) independiente de la aplicación.
 */
@Injectable()
export class ChangeRequestApplyService {
  constructor(
    private readonly crypto: CryptoService,
    private readonly canonical: CanonicalValuesService,
    private readonly versions: VersionsService,
    private readonly audit: AuditService,
  ) {}

  async apply(
    client: AuditDbClient,
    request: RequestWithItems,
    actor: Express.User,
    changeType: ChangeType,
    comment: string | undefined,
  ): Promise<string> {
    if (request.status === ChangeRequestStatus.APPLIED) return versionIdOf(request) ?? '';
    if (request.status !== ChangeRequestStatus.APPROVED) {
      throw new BadRequestException('Change request is not approved');
    }

    const storedFingerprint = fingerprintOf(request.summary);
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
        summary: withVersionId(request.summary, versionId),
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

  async applyImportHook(client: AuditDbClient, request: RequestWithItems, status: ImportStatus): Promise<void> {
    const importId = importIdOf(request.summary);
    if (!importId) return;
    const data = status === ImportStatus.APPLIED ? { status, appliedAt: new Date() } : { status };
    await client.envImport.updateMany({ where: { id: importId }, data });
    await client.envImportEntry.deleteMany({ where: { importId } });
  }


  async computeFingerprint(client: AuditDbClient, environmentId: string): Promise<string> {
    const variables = await client.environmentVariable.findMany({
      where: { environmentId },
      select: { key: true, valueFingerprint: true },
      orderBy: { key: 'asc' },
    });
    const payload = variables.map((variable) => `${variable.key}:${variable.valueFingerprint ?? ''}`).join('\n');
    return createHash('sha256').update(payload).digest('hex');
  }

  private tagIdOf(metadata: Prisma.JsonValue): string | undefined {
    if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
      const value = (metadata as Record<string, unknown>).tagId;
      if (typeof value === 'string') return value;
    }
    return undefined;
  }
}
