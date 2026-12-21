import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ChangeItemAction, ChangeOperationType, ChangeType, ImportStatus, Prisma, UserRole } from '../prisma/client';
import { createHash } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { CatalogValidationService, CatalogWarning, DefinitionContext } from '../catalog/catalog-validation.service';
import { ChangeRequestService } from '../change-requests/change-request.service';
import { ChangeRequestItemInput, SubmitChangeResult } from '../change-requests/change-request.types';
import { isProductionEnvironmentRecord } from '../common/production-environment.helper';
import { CryptoService } from '../security/crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { ProjectPermissions } from '../projects/project-permissions';
import { EnvFileService } from './env-file.service';

export type ImportRowCategory = 'NEW' | 'UPDATED' | 'UNCHANGED' | 'CATALOG_PRECEDENCE' | 'MISSING_FROM_FILE';

export interface ImportDiffRow {
  key: string;
  existingKey?: string;
  lineNumber: number | null;
  category: ImportRowCategory;
  registered: boolean;
  isNew: boolean;
  sensitive: boolean;
  defaultSelected: boolean;
  deletable: boolean;
  catalogPrecedence: boolean;
  warnings: CatalogWarning[];
}

export interface ApplyImportOptions {
  comment?: string;
  selectedKeys?: string[];
  deleteKeys?: string[];
  deleteConfirmation?: string;
}

export const DELETE_CONFIRMATION_PHRASE = 'ELIMINAR';

interface ImportDiff {
  rows: ImportDiffRow[];
  incomingRows: ImportDiffRow[];
  missingRows: ImportDiffRow[];
  contexts: DefinitionContext[];
  canonicalByKey: Map<string, { encryptedValue: string; fingerprint: string }>;
  missingRequired: string[];
  warnings: CatalogWarning[];
  summary: {
    entries: number;
    newVariables: number;
    updated: number;
    unchanged: number;
    catalogPrecedence: number;
    missingFromFile: number;
    warnings: number;
    missingRequired: number;
    applicable: number;
    deletable: number;
  };
}

@Injectable()
export class EnvImportsService {
  private readonly retentionMs = 24 * 60 * 60 * 1000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly parser: EnvFileService,
    private readonly audit: AuditService,
    private readonly validation: CatalogValidationService,
    private readonly access: ProjectAccessService,
    private readonly changeRequests: ChangeRequestService,
  ) {}

  async receive(projectId: string, environmentId: string, actor: Express.User, filename: string, content: Buffer) {
    await this.access.assertPermissions(actor, projectId, [ProjectPermissions.SUBMIT_CHANGES]);
    const environment = await this.prisma.environment.findFirst({ where: { id: environmentId, projectId } });
    if (!environment) throw new NotFoundException('Environment not found');
    if (actor.role === UserRole.EDITOR && isProductionEnvironmentRecord(environment)) {
      throw new ForbiddenException('Editors cannot import variables into production environments');
    }
    const parsed = this.parser.parse(content.toString('utf8'));
    if (parsed.errors.length) throw new BadRequestException(parsed.errors.join('; '));
    if (!parsed.entries.length) throw new BadRequestException('The .env file has no variables');
    return this.prisma.envImport.create({
      data: {
        projectId, environmentId, createdById: actor.id,
        originalFilename: filename.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 255),
        contentChecksum: createHash('sha256').update(content).digest('hex'),
        expiresAt: new Date(Date.now() + this.retentionMs),
        summary: { entryCount: parsed.entries.length },
        entries: { create: parsed.entries.map((entry) => ({ key: entry.key, encryptedValue: this.crypto.encrypt(entry.value), lineNumber: entry.lineNumber })) },
      },
    });
  }

  async getEnvironmentContext(projectId: string, environmentId: string) {
    const environment = await this.prisma.environment.findFirst({
      where: { id: environmentId, projectId },
      include: { project: { select: { name: true, slug: true } } },
    });
    if (!environment) throw new NotFoundException('Environment not found');
    return environment;
  }

  async getPreview(projectId: string, environmentId: string, importId: string) {
    const submission = await this.prisma.envImport.findFirst({
      where: { id: importId, projectId, environmentId },
      include: {
        entries: { orderBy: { key: 'asc' } },
        environment: { include: { project: { select: { name: true, slug: true } } } },
      },
    });
    if (!submission) throw new NotFoundException('Import not found');
    if (submission.status === ImportStatus.PENDING && submission.expiresAt <= new Date()) {
      await this.prisma.envImport.update({ where: { id: importId }, data: { status: ImportStatus.EXPIRED } });
      throw new BadRequestException('Import has expired');
    }

    const diff = await this.buildDiff(this.prisma, projectId, environmentId, submission.environment.name, submission.entries);
    return {
      submission,
      entries: diff.rows,
      missingRequired: diff.missingRequired,
      warnings: diff.warnings,
      summary: diff.summary,
    };
  }

  async apply(
    projectId: string,
    environmentId: string,
    importId: string,
    actor: Express.User,
    options: ApplyImportOptions = {},
  ): Promise<SubmitChangeResult> {
    await this.access.assertPermissions(actor, projectId, [ProjectPermissions.WRITE_VARIABLES]);
    const submission = await this.prisma.envImport.findFirst({
      where: { id: importId, projectId, environmentId },
      include: { entries: true },
    });
    if (!submission) throw new NotFoundException('Import not found');
    if (submission.status !== ImportStatus.PENDING) throw new BadRequestException('Import is no longer pending');
    if (submission.changeRequestId) throw new BadRequestException('Import already has a change request');
    if (submission.expiresAt <= new Date()) {
      await this.prisma.envImport.update({ where: { id: importId }, data: { status: ImportStatus.EXPIRED } });
      throw new BadRequestException('Import has expired');
    }
    const environment = await this.prisma.environment.findUnique({ where: { id: environmentId }, select: { name: true, isProtected: true } });
    if (!environment) throw new NotFoundException('Environment not found');
    if (actor.role === UserRole.EDITOR && isProductionEnvironmentRecord(environment)) {
      throw new ForbiddenException('Editors cannot import variables into production environments');
    }

    const diff = await this.buildDiff(this.prisma, projectId, environmentId, environment.name, submission.entries);
    const applyRows = this.resolveApplyRows(diff, options);
    const deleteRows = await this.resolveDeleteRows(diff, options);
    if (!applyRows.length && !deleteRows.length) throw new BadRequestException('No applicable changes selected');

    const items: ChangeRequestItemInput[] = [];
    let catalogOverrides = 0;
    for (const row of applyRows) {
      const entry = submission.entries.find((item) => this.validation.normalizeKey(item.key) === this.validation.normalizeKey(row.key));
      if (!entry) throw new BadRequestException(`Key ${row.key} is no longer present in the import`);
      const effectiveKey = row.existingKey ?? row.key;
      const incomingEncrypted = entry.encryptedValue;
      const encryptedValue = this.resolveEffectiveValue(diff, effectiveKey, incomingEncrypted);
      if (encryptedValue !== incomingEncrypted) catalogOverrides += 1;
      items.push({
        action: row.isNew ? ChangeItemAction.CREATE : ChangeItemAction.UPDATE,
        key: effectiveKey,
        encryptedValue,
        metadata: { category: row.category, lineNumber: row.lineNumber },
      });
    }
    for (const row of deleteRows) {
      items.push({ action: ChangeItemAction.DELETE, key: row.key, metadata: { category: row.category } });
    }

    const summary = {
      importId,
      entryCount: submission.entries.length,
      appliedCount: applyRows.length,
      deletedCount: deleteRows.length,
      catalogOverrides,
      warnings: diff.summary.warnings,
      filename: submission.originalFilename,
      contentChecksum: submission.contentChecksum,
    };

    const result = await this.changeRequests.submit({
      projectId,
      environmentId,
      actor,
      operationType: ChangeOperationType.IMPORT,
      changeType: ChangeType.IMPORT,
      executionPermission: ProjectPermissions.WRITE_VARIABLES,
      items,
      summary,
      comment: options.comment ?? `Imported ${submission.originalFilename}`,
      onRequestCreated: async (client, requestId) => {
        const claimed = await client.envImport.updateMany({
          where: { id: importId, status: ImportStatus.PENDING, changeRequestId: null },
          data: { changeRequestId: requestId },
        });
        if (claimed.count !== 1) {
          throw new ConflictException('Import already has a change request');
        }
      },
    });
    return result;
  }

  async reject(projectId: string, environmentId: string, importId: string, actor: Express.User): Promise<void> {
    await this.access.assertPermissions(actor, projectId, [ProjectPermissions.SUBMIT_CHANGES]);
    const submission = await this.prisma.envImport.findFirst({
      where: { id: importId, projectId, environmentId },
      include: { environment: { select: { isProtected: true } } },
    });
    if (!submission) throw new NotFoundException('Import not found');
    if (actor.role === UserRole.EDITOR && isProductionEnvironmentRecord(submission.environment)) {
      throw new ForbiddenException('Editors cannot reject imports in production environments');
    }
    if (submission.status !== ImportStatus.PENDING) throw new BadRequestException('Import is no longer pending');
    await this.prisma.$transaction(async (transaction) => {
      await transaction.envImport.update({ where: { id: importId }, data: { status: ImportStatus.REJECTED } });
      await this.audit.record(transaction, { actorUserId: actor.id, projectId, environmentId, action: 'IMPORT_REJECTED', resourceType: 'EnvImport', resourceId: importId });
      await transaction.envImportEntry.deleteMany({ where: { importId } });
    });
  }

  private async buildDiff(
    client: PrismaService | Prisma.TransactionClient,
    projectId: string,
    environmentId: string,
    environmentName: string,
    entries: Array<{ key: string; encryptedValue: string; lineNumber: number }>,
  ): Promise<ImportDiff> {
    const [contexts, canonicalValues, existingVariables] = await Promise.all([
      this.validation.loadDefinitionContexts(projectId, client),
      client.environmentVariableValue.findMany({ where: { environmentId }, include: { definition: { select: { key: true } } } }),
      client.environmentVariable.findMany({ where: { environmentId } }),
    ]);
    const contextByKey = new Map(contexts.map((context) => [this.validation.normalizeKey(context.key), context]));
    const configuredCanonicalValues = canonicalValues.filter((value) => this.hasConfiguredCatalogValue(value.encryptedValue));
    const canonicalByKey = new Map(
      configuredCanonicalValues.map((value) => [
        this.validation.normalizeKey(value.definition.key),
        { encryptedValue: value.encryptedValue, fingerprint: value.valueFingerprint },
      ]),
    );
    const existingByKey = new Map(
      existingVariables.map((variable) => [
        this.validation.normalizeKey(variable.key),
        { key: variable.key, fingerprint: this.crypto.fingerprint(this.crypto.decrypt(variable.encryptedValue)) },
      ]),
    );

    const incomingKeys = new Set(entries.map((entry) => this.validation.normalizeKey(entry.key)));
    const incomingRows: ImportDiffRow[] = entries.map((entry) => {
      const normalizedKey = this.validation.normalizeKey(entry.key);
      const context = contextByKey.get(normalizedKey);
      const canonicalValue = canonicalByKey.get(normalizedKey);
      const existing = existingByKey.get(normalizedKey);
      const plainValue = this.crypto.decrypt(entry.encryptedValue);
      const receivedFingerprint = this.crypto.fingerprint(plainValue);
      const category = this.categorizeIncoming(canonicalValue, existing, receivedFingerprint);
      const warnings = this.validation.validateValue(projectId, environmentName, context, entry.key, plainValue);
      return {
        key: entry.key,
        existingKey: existing?.key,
        lineNumber: entry.lineNumber,
        category,
        registered: Boolean(context),
        isNew: !existing,
        sensitive: context?.isSensitive ?? true,
        defaultSelected: category === 'NEW' || category === 'UPDATED',
        deletable: false,
        catalogPrecedence: category === 'CATALOG_PRECEDENCE',
        warnings,
      };
    });

    const missingRows: ImportDiffRow[] = existingVariables
      .filter((variable) => !incomingKeys.has(this.validation.normalizeKey(variable.key)))
      .sort((left, right) => left.key.localeCompare(right.key))
      .map((variable) => {
        const context = contextByKey.get(this.validation.normalizeKey(variable.key));
        return {
          key: variable.key,
          existingKey: variable.key,
          lineNumber: null,
          category: 'MISSING_FROM_FILE' as const,
          registered: Boolean(context),
          isNew: false,
          sensitive: context?.isSensitive ?? true,
          defaultSelected: false,
          deletable: true,
          catalogPrecedence: false,
          warnings: [],
        };
      });

    const presenceWarnings = this.validation.validatePresence(projectId, environmentName, contexts, incomingKeys);
    const warnings = [...incomingRows.flatMap((row) => row.warnings), ...presenceWarnings];
    const count = (category: ImportRowCategory) => incomingRows.filter((row) => row.category === category).length;
    const newVariables = count('NEW');
    const updated = count('UPDATED');
    const unchanged = count('UNCHANGED');
    const catalogPrecedence = count('CATALOG_PRECEDENCE');

    return {
      rows: [...incomingRows, ...missingRows],
      incomingRows,
      missingRows,
      contexts,
      canonicalByKey,
      missingRequired: presenceWarnings.filter((warning) => warning.code === 'MISSING_REQUIRED').map((warning) => warning.key),
      warnings,
      summary: {
        entries: incomingRows.length,
        newVariables,
        updated,
        unchanged,
        catalogPrecedence,
        missingFromFile: missingRows.length,
        warnings: warnings.length,
        missingRequired: presenceWarnings.length,
        applicable: newVariables + updated,
        deletable: missingRows.length,
      },
    };
  }

  private categorizeIncoming(
    canonicalValue: { encryptedValue: string; fingerprint: string } | undefined,
    existing: { key: string; fingerprint: string } | undefined,
    receivedFingerprint: string,
  ): ImportRowCategory {
    if (canonicalValue) {
      if (canonicalValue.fingerprint !== receivedFingerprint) {
        if (!existing) return 'NEW';
        if (existing.fingerprint === canonicalValue.fingerprint) return 'CATALOG_PRECEDENCE';
        return 'UPDATED';
      }
      if (!existing) return 'NEW';
      return existing.fingerprint === receivedFingerprint ? 'UNCHANGED' : 'UPDATED';
    }
    if (!existing) return 'NEW';
    return existing.fingerprint === receivedFingerprint ? 'UNCHANGED' : 'UPDATED';
  }

  private resolveApplyRows(diff: ImportDiff, options: ApplyImportOptions): ImportDiffRow[] {
    const applicable = diff.incomingRows.filter((row) => row.category === 'NEW' || row.category === 'UPDATED');
    if (options.selectedKeys === undefined) return applicable;
    const submitted = new Set(options.selectedKeys.map((key) => this.validation.normalizeKey(key)));
    const unknown = [...submitted].filter((key) => !diff.incomingRows.some((row) => this.validation.normalizeKey(row.key) === key));
    if (unknown.length) throw new BadRequestException(`Unknown keys in selection: ${unknown.join(', ')}`);
    return applicable.filter((row) => submitted.has(this.validation.normalizeKey(row.key)));
  }

  private async resolveDeleteRows(diff: ImportDiff, options: ApplyImportOptions): Promise<ImportDiffRow[]> {
    if (!options.deleteKeys?.length) return [];
    if (options.deleteConfirmation !== DELETE_CONFIRMATION_PHRASE) {
      throw new BadRequestException(`Type ${DELETE_CONFIRMATION_PHRASE} to confirm deletions`);
    }
    const missingByKey = new Map(diff.missingRows.map((row) => [this.validation.normalizeKey(row.key), row]));
    const rows: ImportDiffRow[] = [];
    const unknown: string[] = [];
    for (const key of options.deleteKeys) {
      const row = missingByKey.get(this.validation.normalizeKey(key));
      if (!row) unknown.push(key);
      else rows.push(row);
    }
    if (unknown.length) throw new BadRequestException(`Keys are not missing from the file: ${unknown.join(', ')}`);
    return rows;
  }

  private resolveEffectiveValue(diff: ImportDiff, effectiveKey: string, incomingEncryptedValue: string): string {
    const canonicalValue = diff.canonicalByKey.get(this.validation.normalizeKey(effectiveKey));
    return canonicalValue?.encryptedValue ?? incomingEncryptedValue;
  }

  private hasConfiguredCatalogValue(encryptedValue: string): boolean {
    return this.crypto.decrypt(encryptedValue).trim().length > 0;
  }

  async getCurrentValues(projectId: string, environmentId: string) {
    const environment = await this.prisma.environment.findFirst({
      where: { id: environmentId, projectId },
      include: { project: { select: { slug: true } } },
    });
    if (!environment) throw new NotFoundException('Environment not found');
    const variables = await this.prisma.environmentVariable.findMany({ where: { environmentId }, orderBy: { key: 'asc' } });
    return { environment, variables: variables.map((variable) => ({ key: variable.key, value: this.crypto.decrypt(variable.encryptedValue) })) };
  }

  /**
   * Itera las variables del entorno página a página (ordenadas por clave),
   * descifrando cada valor solo al emitirlo. Evita cargar el entorno completo
   * en memoria al exportar.
   */
  async *streamCurrentEntries(
    projectId: string,
    environmentId: string,
  ): AsyncGenerator<{ key: string; value: string }> {
    const environment = await this.prisma.environment.findFirst({
      where: { id: environmentId, projectId },
      select: { id: true },
    });
    if (!environment) throw new NotFoundException('Environment not found');

    const pageSize = 200;
    let cursor: string | undefined;
    for (;;) {
      const page = await this.prisma.environmentVariable.findMany({
        where: { environmentId },
        orderBy: [{ key: 'asc' }, { id: 'asc' }],
        take: pageSize,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true, key: true, encryptedValue: true },
      });
      if (!page.length) return;
      for (const variable of page) {
        yield { key: variable.key, value: this.crypto.decrypt(variable.encryptedValue) };
      }
      cursor = page[page.length - 1].id;
      if (page.length < pageSize) return;
    }
  }

  countVariables(environmentId: string): Promise<number> {
    return this.prisma.environmentVariable.count({ where: { environmentId } });
  }
}
