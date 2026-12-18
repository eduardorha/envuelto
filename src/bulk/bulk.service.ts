import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ChangeItemAction, ChangeOperationType, ChangeType, UserRole } from '../prisma/client';
import { isProductionEnvironmentRecord } from '../common/production-environment.helper';
import { CatalogValidationService, CatalogWarning } from '../catalog/catalog-validation.service';
import { ChangeRequestService } from '../change-requests/change-request.service';
import { ChangeRequestItemInput, SubmitChangeResult } from '../change-requests/change-request.types';
import { EnvFileService } from '../env-file/env-file.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { ProjectPermissions } from '../projects/project-permissions';
import { CryptoService } from '../security/crypto.service';
import { BulkOperation } from './dto/bulk.dto';

export const MAX_BULK_ITEMS = 100;
export const BULK_DELETE_CONFIRMATION = 'ELIMINAR';

export interface BulkInput {
  operation: BulkOperation;
  variableIds: string[];
  tagId?: string;
  content?: string;
  confirmation?: string;
  targetEnvironment?: string;
}

export interface BulkRow {
  variableId: string;
  key: string;
  action: ChangeItemAction | 'SKIP';
  status: 'APPLY' | 'SKIP' | 'CONFLICT';
  detail: string;
  detailKey?: string;
  detailParams?: Record<string, string>;
  warnings: CatalogWarning[];
}

export interface BulkSummary {
  selected: number;
  applicable: number;
  skipped: number;
  conflicts: number;
  warnings: number;
  catalogOverrides: number;
}

export interface BulkPreview {
  operation: BulkOperation;
  environment: { id: string; name: string; label: string; project: { name: string; slug: string } };
  target?: { id: string; name: string; label: string };
  rows: BulkRow[];
  summary: BulkSummary;
  input: BulkInput;
}

interface VariableWithTags {
  id: string;
  key: string;
  encryptedValue: string;
  tags: { tagId: string }[];
}

interface BulkPlan {
  items: ChangeRequestItemInput[];
  rows: BulkRow[];
  summary: BulkSummary;
  environment: BulkPreview['environment'];
  target?: BulkPreview['target'];
}

@Injectable()
export class BulkOperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly validation: CatalogValidationService,
    private readonly access: ProjectAccessService,
    private readonly changeRequests: ChangeRequestService,
    private readonly parser: EnvFileService,
  ) {}

  async preview(projectId: string, environmentId: string, actor: Express.User, input: BulkInput): Promise<BulkPreview> {
    const plan = await this.buildPlan(projectId, environmentId, actor, input);
    return {
      operation: input.operation,
      environment: plan.environment,
      target: plan.target,
      rows: plan.rows,
      summary: plan.summary,
      input,
    };
  }

  async apply(projectId: string, environmentId: string, actor: Express.User, input: BulkInput): Promise<SubmitChangeResult> {
    const plan = await this.buildPlan(projectId, environmentId, actor, input);
    if (!plan.items.length) throw new BadRequestException('No applicable changes selected');
    return this.changeRequests.submit({
      projectId,
      environmentId: plan.target?.id ?? environmentId,
      actor,
      operationType: this.operationTypeFor(input.operation),
      changeType: this.changeTypeFor(input.operation),
      executionPermission: ProjectPermissions.EXECUTE_BULK_OPERATIONS,
      items: plan.items,
      summary: { bulkOperation: input.operation, sourceEnvironmentId: environmentId, ...plan.summary },
    });
  }

  private async buildPlan(
    projectId: string,
    environmentId: string,
    actor: Express.User,
    input: BulkInput,
  ): Promise<BulkPlan> {
    await this.access.assertPermissions(actor, projectId, [ProjectPermissions.EXECUTE_BULK_OPERATIONS]);
    const variableIds = [...new Set(input.variableIds ?? [])];
    if (!variableIds.length) throw new BadRequestException('Select at least one variable');
    if (variableIds.length > MAX_BULK_ITEMS) {
      throw new BadRequestException(`A maximum of ${MAX_BULK_ITEMS} variables per operation is allowed`);
    }

    const environment = await this.prisma.environment.findFirst({
      where: { id: environmentId, projectId },
      include: { project: { select: { name: true, slug: true } } },
    });
    if (!environment) throw new NotFoundException('Environment not found');
    if (actor.role === UserRole.EDITOR && isProductionEnvironmentRecord(environment)) {
      throw new ForbiddenException('Editors cannot perform bulk operations on production environments');
    }

    const variables = await this.prisma.environmentVariable.findMany({
      where: { environmentId, id: { in: variableIds } },
      include: { tags: { select: { tagId: true } } },
    });
    if (variables.length !== variableIds.length) {
      throw new BadRequestException('Some selected variables do not belong to this environment');
    }
    const byId = new Map(variables.map((variable) => [variable.id, variable as VariableWithTags]));
    const ordered = variableIds.map((id) => byId.get(id)!);
    const context = { id: environment.id, name: environment.name, label: environment.label, project: environment.project };

    switch (input.operation) {
      case 'TAG_ADD':
        return this.planTag(projectId, context, ordered, input, true);
      case 'TAG_REMOVE':
        return this.planTag(projectId, context, ordered, input, false);
      case 'UPDATE':
        return this.planUpdate(projectId, context, ordered, input);
      case 'DELETE':
        return this.planDelete(context, ordered, input);
      case 'COPY':
        return this.planCopy(projectId, context, ordered, input, actor);
    }
  }

  private async planTag(
    projectId: string,
    environment: BulkPreview['environment'],
    variables: VariableWithTags[],
    input: BulkInput,
    add: boolean,
  ): Promise<BulkPlan> {
    if (!input.tagId) throw new BadRequestException('A tag is required for this operation');
    const tag = await this.prisma.projectTag.findFirst({ where: { id: input.tagId, projectId }, select: { id: true, name: true } });
    if (!tag) throw new NotFoundException('Tag not found');

    const items: ChangeRequestItemInput[] = [];
    const rows: BulkRow[] = [];
    for (const variable of variables) {
      const has = variable.tags.some((link) => link.tagId === tag.id);
      if (add && !has) {
        items.push({ action: ChangeItemAction.TAG_ADD, key: variable.key, variableId: variable.id, metadata: { tagId: tag.id, tagName: tag.name } });
        rows.push({ variableId: variable.id, key: variable.key, action: ChangeItemAction.TAG_ADD, status: 'APPLY', detail: `Añadir etiqueta ${tag.name}`, detailKey: 'bulk.detailTagAdd', detailParams: { tag: tag.name }, warnings: [] });
      } else if (!add && has) {
        items.push({ action: ChangeItemAction.TAG_REMOVE, key: variable.key, variableId: variable.id, metadata: { tagId: tag.id, tagName: tag.name } });
        rows.push({ variableId: variable.id, key: variable.key, action: ChangeItemAction.TAG_REMOVE, status: 'APPLY', detail: `Quitar etiqueta ${tag.name}`, detailKey: 'bulk.detailTagRemove', detailParams: { tag: tag.name }, warnings: [] });
      } else {
        rows.push({
          variableId: variable.id,
          key: variable.key,
          action: 'SKIP',
          status: 'SKIP',
          detail: add ? 'Ya tiene la etiqueta' : 'No tiene la etiqueta',
          detailKey: add ? 'bulk.detailTagAlready' : 'bulk.detailTagMissing',
          warnings: [],
        });
      }
    }
    return { items, rows, summary: this.summarize(rows, items.length, 0), environment };
  }

  private async planUpdate(
    projectId: string,
    environment: BulkPreview['environment'],
    variables: VariableWithTags[],
    input: BulkInput,
  ): Promise<BulkPlan> {
    if (!input.content?.trim()) throw new BadRequestException('A .env content is required for this operation');
    const parsed = this.parser.parse(input.content);
    if (parsed.errors.length) throw new BadRequestException(parsed.errors.join('; '));
    if (!parsed.entries.length) throw new BadRequestException('The provided content has no variables');

    const incomingByKey = new Map(parsed.entries.map((entry) => [this.validation.normalizeKey(entry.key), entry]));
    const selectedKeys = new Set(variables.map((variable) => this.validation.normalizeKey(variable.key)));
    const unknown = parsed.entries.filter((entry) => !selectedKeys.has(this.validation.normalizeKey(entry.key)));
    if (unknown.length) throw new BadRequestException(`Keys not selected: ${unknown.map((entry) => entry.key).join(', ')}`);

    const [contexts, canonicalValues] = await Promise.all([
      this.validation.loadDefinitionContexts(projectId),
      this.prisma.environmentVariableValue.findMany({
        where: { environmentId: environment.id },
        include: { definition: { select: { key: true } } },
      }),
    ]);
    const contextByKey = new Map(contexts.map((item) => [this.validation.normalizeKey(item.key), item]));
    const canonicalByKey = new Map(
      canonicalValues
        .filter((value) => this.hasConfiguredCatalogValue(value.encryptedValue))
        .map((value) => [this.validation.normalizeKey(value.definition.key), value]),
    );

    const items: ChangeRequestItemInput[] = [];
    const rows: BulkRow[] = [];
    let catalogOverrides = 0;
    for (const variable of variables) {
      const normalized = this.validation.normalizeKey(variable.key);
      const entry = incomingByKey.get(normalized);
      if (!entry) {
        rows.push({ variableId: variable.id, key: variable.key, action: 'SKIP', status: 'SKIP', detail: 'No aparece en el archivo', detailKey: 'bulk.detailNotInFile', warnings: [] });
        continue;
      }
      const canonical = canonicalByKey.get(normalized);
      const encryptedValue = canonical ? canonical.encryptedValue : this.crypto.encrypt(entry.value);
      if (canonical) catalogOverrides += 1;
      const warnings = this.validation.validateValue(projectId, environment.name, contextByKey.get(normalized), variable.key, entry.value);
      items.push({ action: ChangeItemAction.UPDATE, key: variable.key, variableId: variable.id, encryptedValue, metadata: { source: 'BULK_ENV' } });
      rows.push({
        variableId: variable.id,
        key: variable.key,
        action: ChangeItemAction.UPDATE,
        status: 'APPLY',
        detail: canonical ? 'Se aplicará el valor del catálogo' : 'Se actualizará con el valor del archivo',
        detailKey: canonical ? 'bulk.detailCatalogValue' : 'bulk.detailFileValue',
        warnings,
      });
    }
    return { items, rows, summary: this.summarize(rows, items.length, catalogOverrides), environment };
  }

  private async planDelete(
    environment: BulkPreview['environment'],
    variables: VariableWithTags[],
    input: BulkInput,
  ): Promise<BulkPlan> {
    if (input.confirmation?.trim() !== BULK_DELETE_CONFIRMATION) {
      throw new BadRequestException(`Type ${BULK_DELETE_CONFIRMATION} to confirm deletions`);
    }
    const items: ChangeRequestItemInput[] = variables.map((variable) => ({
      action: ChangeItemAction.DELETE,
      key: variable.key,
      variableId: variable.id,
    }));
    const rows: BulkRow[] = variables.map((variable) => ({
      variableId: variable.id,
      key: variable.key,
      action: ChangeItemAction.DELETE,
      status: 'APPLY',
      detail: 'Se eliminará del ambiente',
      detailKey: 'bulk.detailDelete',
      warnings: [],
    }));
    return { items, rows, summary: this.summarize(rows, items.length, 0), environment };
  }

  private async planCopy(
    projectId: string,
    environment: BulkPreview['environment'],
    variables: VariableWithTags[],
    input: BulkInput,
    actor: Express.User,
  ): Promise<BulkPlan> {
    if (!input.targetEnvironment) throw new BadRequestException('A target environment is required for this operation');
    if (input.targetEnvironment === environment.name) throw new BadRequestException('Source and target environments must be different');
    const target = await this.prisma.environment.findFirst({ where: { projectId, name: input.targetEnvironment } });
    if (!target) throw new NotFoundException('Target environment not found');
    if (actor.role === UserRole.EDITOR && isProductionEnvironmentRecord(target)) {
      throw new ForbiddenException('Editors cannot perform bulk operations on production environments');
    }

    const [targetVariables, contexts, targetCanonical] = await Promise.all([
      this.prisma.environmentVariable.findMany({ where: { environmentId: target.id }, select: { key: true } }),
      this.validation.loadDefinitionContexts(projectId),
      this.prisma.environmentVariableValue.findMany({
        where: { environmentId: target.id },
        include: { definition: { select: { key: true } } },
      }),
    ]);
    const targetKeys = new Set(targetVariables.map((variable) => this.validation.normalizeKey(variable.key)));
    const contextByKey = new Map(contexts.map((item) => [this.validation.normalizeKey(item.key), item]));
    const canonicalByKey = new Map(
      targetCanonical
        .filter((value) => this.hasConfiguredCatalogValue(value.encryptedValue))
        .map((value) => [this.validation.normalizeKey(value.definition.key), value]),
    );

    const items: ChangeRequestItemInput[] = [];
    const rows: BulkRow[] = [];
    let catalogOverrides = 0;
    for (const variable of variables) {
      const normalized = this.validation.normalizeKey(variable.key);
      if (targetKeys.has(normalized)) {
        rows.push({ variableId: variable.id, key: variable.key, action: 'SKIP', status: 'CONFLICT', detail: 'Ya existe en el ambiente destino', detailKey: 'bulk.detailExistsInTarget', warnings: [] });
        continue;
      }
      const canonical = canonicalByKey.get(normalized);
      const encryptedValue = canonical ? canonical.encryptedValue : variable.encryptedValue;
      if (canonical) catalogOverrides += 1;
      const plainValue = this.crypto.decrypt(encryptedValue);
      const warnings = this.validation.validateValue(projectId, target.name, contextByKey.get(normalized), variable.key, plainValue);
      items.push({
        action: ChangeItemAction.COPY,
        key: variable.key,
        variableId: variable.id,
        encryptedValue,
        sourceEnvironmentId: environment.id,
        metadata: { targetEnvironment: target.name },
      });
      rows.push({
        variableId: variable.id,
        key: variable.key,
        action: ChangeItemAction.COPY,
        status: 'APPLY',
        detail: canonical ? 'Copia con el valor del catálogo destino' : 'Copia con el valor del origen',
        detailKey: canonical ? 'bulk.detailCopyCatalog' : 'bulk.detailCopySource',
        warnings,
      });
    }
    return {
      items,
      rows,
      summary: this.summarize(rows, items.length, catalogOverrides),
      environment,
      target: { id: target.id, name: target.name, label: target.label },
    };
  }

  private summarize(rows: BulkRow[], applicable: number, catalogOverrides: number): BulkSummary {
    return {
      selected: rows.length,
      applicable,
      skipped: rows.filter((row) => row.status === 'SKIP').length,
      conflicts: rows.filter((row) => row.status === 'CONFLICT').length,
      warnings: rows.reduce((total, row) => total + row.warnings.length, 0),
      catalogOverrides,
    };
  }

  private operationTypeFor(operation: BulkOperation): ChangeOperationType {
    switch (operation) {
      case 'TAG_ADD':
      case 'TAG_REMOVE':
        return ChangeOperationType.BULK_TAG;
      case 'UPDATE':
        return ChangeOperationType.BULK_UPDATE;
      case 'DELETE':
        return ChangeOperationType.BULK_DELETE;
      case 'COPY':
        return ChangeOperationType.BULK_COPY;
    }
  }

  private changeTypeFor(operation: BulkOperation): ChangeType {
    switch (operation) {
      case 'UPDATE':
        return ChangeType.UPDATE;
      case 'DELETE':
        return ChangeType.DELETE;
      default:
        return ChangeType.IMPORT;
    }
  }

  private hasConfiguredCatalogValue(encryptedValue: string): boolean {
    return this.crypto.decrypt(encryptedValue).trim().length > 0;
  }
}
