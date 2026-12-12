import { ChangeItemAction, ChangeOperationType, ChangeType, UserRole } from '../prisma/client';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { isProductionEnvironment, isProductionEnvironmentRecord } from '../common/production-environment.helper';
import { AuditService } from '../audit/audit.service';
import { CanonicalValuesService } from '../catalog/canonical-values.service';
import { CatalogValidationService, CatalogWarning } from '../catalog/catalog-validation.service';
import { ChangeRequestService } from '../change-requests/change-request.service';
import { CryptoService } from '../security/crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { ProjectPermissions } from '../projects/project-permissions';
import { VersionsService } from '../versions/versions.service';
import { CopyVariableDto, CreateVariableDto, UpdateVariableDto } from './dto/variable.dto';
import { VariableQueryDto } from './dto/variable-query.dto';

export const MAX_PAGE_SIZE = 100;
export { isProductionEnvironment };

export interface ManualChangeResult {
  applied: boolean;
  requestId: string;
  warnings: CatalogWarning[];
}

@Injectable()
export class VariablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly versions: VersionsService,
    private readonly canonical: CanonicalValuesService,
    private readonly audit: AuditService,
    private readonly access: ProjectAccessService,
    private readonly validation: CatalogValidationService,
    private readonly changeRequests: ChangeRequestService,
  ) {}

  async getEnvironment(projectId: string, environmentId: string) {
    const environment = await this.prisma.environment.findFirst({ where: { id: environmentId, projectId }, include: { project: true } });
    if (!environment) throw new NotFoundException('Environment not found');
    return environment;
  }

  async list(projectId: string, environmentId: string, query: VariableQueryDto = {}, userRole?: UserRole) {
    const environment = await this.getEnvironment(projectId, environmentId);
    const isEditor = userRole === UserRole.EDITOR;
    const isProductionRestricted = isEditor && isProductionEnvironmentRecord(environment);

    const [contexts, canonicalValues, tags, variables, environments] = await Promise.all([
      this.validation.loadDefinitionContexts(projectId),
      this.prisma.environmentVariableValue.findMany({
        where: { environmentId },
        include: { definition: { select: { key: true } } },
      }),
      this.prisma.projectTag.findMany({ where: { projectId }, orderBy: { name: 'asc' } }),
      this.prisma.environmentVariable.findMany({
        where: { environmentId },
        include: { tags: { include: { tag: { select: { id: true, name: true, color: true } } } } },
      }),
      this.prisma.environment.findMany({
        where: { projectId },
        select: { id: true, name: true, label: true, position: true },
        orderBy: [{ position: 'asc' }, { name: 'asc' }],
      }),
    ]);

    const currentIndex = environments.findIndex((item) => item.id === environmentId);
    const nextEnvironment = currentIndex >= 0 ? environments[currentIndex + 1] : undefined;
    const transferTarget =
      nextEnvironment && !(isEditor && isProductionEnvironmentRecord(nextEnvironment))
        ? { name: nextEnvironment.name, label: nextEnvironment.label }
        : undefined;

    const emptyFingerprint = this.crypto.fingerprint('');
    const contextByKey = new Map(contexts.map((context) => [this.validation.normalizeKey(context.key), context]));
    const canonicalByKey = new Map(
      canonicalValues.map((value) => [this.validation.normalizeKey(value.definition.key), value]),
    );

    let finalRows = isProductionRestricted
      ? []
      : variables.map((variable) => {
          const context = contextByKey.get(this.validation.normalizeKey(variable.key));
          const canonical = canonicalByKey.get(this.validation.normalizeKey(variable.key));
          const isEmpty = variable.valueFingerprint === emptyFingerprint;
          const hasCatalogValue = Boolean(canonical && canonical.valueFingerprint !== emptyFingerprint);
          return {
            id: variable.id,
            key: variable.key,
            createdAt: variable.createdAt,
            updatedAt: variable.updatedAt,
            tags: variable.tags.map((link) => link.tag).sort((left, right) => left.name.localeCompare(right.name)),
            isEmpty,
            hasValue: !isEmpty,
            hasCatalogValue,
            sensitive: context?.isSensitive ?? true,
            required: context ? this.validation.isRequired(context, projectId, environment.name) : false,
            warnings: this.validation.validateMetadata(projectId, environment.name, context, variable.key, isEmpty),
          };
        });

    if (query.search) {
      const needle = query.search.trim().toLowerCase();
      finalRows = finalRows.filter((row) => row.key.toLowerCase().includes(needle));
    }
    if (query.tagId) finalRows = finalRows.filter((row) => row.tags.some((tag) => tag.id === query.tagId));
    if (query.hasValue !== undefined) finalRows = finalRows.filter((row) => row.hasValue === query.hasValue);
    if (query.hasCatalogValue !== undefined) finalRows = finalRows.filter((row) => row.hasCatalogValue === query.hasCatalogValue);
    if (query.sensitive !== undefined) finalRows = finalRows.filter((row) => row.sensitive === query.sensitive);
    if (query.required !== undefined) finalRows = finalRows.filter((row) => row.required === query.required);
    if (query.warnings !== undefined) finalRows = finalRows.filter((row) => (row.warnings.length > 0) === query.warnings);
    if (query.updatedFrom) {
      const from = new Date(query.updatedFrom);
      if (!Number.isNaN(from.getTime())) finalRows = finalRows.filter((row) => row.updatedAt >= from);
    }
    if (query.updatedTo) {
      const to = new Date(query.updatedTo);
      if (!Number.isNaN(to.getTime())) finalRows = finalRows.filter((row) => row.updatedAt <= to);
    }

    const sort = query.sort ?? 'key';
    const order = query.order ?? 'asc';
    finalRows.sort((left, right) => {
      let comparison: number;
      if (sort === 'updatedAt') comparison = left.updatedAt.getTime() - right.updatedAt.getTime();
      else if (sort === 'createdAt') comparison = left.createdAt.getTime() - right.createdAt.getTime();
      else comparison = left.key.localeCompare(right.key);
      return order === 'desc' ? -comparison : comparison;
    });

    const pageSize = Math.min(Math.max(query.pageSize ?? 25, 1), MAX_PAGE_SIZE);
    const total = finalRows.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(Math.max(query.page ?? 1, 1), totalPages);
    const pageRows = finalRows.slice((page - 1) * pageSize, page * pageSize);

    return {
      environment,
      transferTarget,
      environments,
      tags,
      isProductionRestricted,
      variables: pageRows,
      pagination: { page, pageSize, total, totalPages },
      filters: {
        search: query.search ?? '',
        tagId: query.tagId ?? '',
        hasValue: query.hasValue ?? false,
        hasCatalogValue: query.hasCatalogValue ?? false,
        sensitive: query.sensitive ?? false,
        required: query.required ?? false,
        warnings: query.warnings ?? false,
        updatedFrom: query.updatedFrom ?? '',
        updatedTo: query.updatedTo ?? '',
        sort,
        order,
        pageSize,
      },
    };
  }

  async findForEdit(projectId: string, environmentId: string, variableId: string) {
    const environment = await this.getEnvironment(projectId, environmentId);
    const variable = await this.prisma.environmentVariable.findFirst({ where: { id: variableId, environmentId } });
    if (!variable) throw new NotFoundException('Variable not found');
    return { environment, variable: { ...variable, value: this.crypto.decrypt(variable.encryptedValue) } };
  }

  async create(projectId: string, environmentId: string, actor: Express.User, dto: CreateVariableDto): Promise<ManualChangeResult> {
    await this.access.assertPermissions(actor, projectId, [ProjectPermissions.WRITE_VARIABLES]);
    const environment = await this.getEnvironment(projectId, environmentId);
    if (actor.role === UserRole.EDITOR && isProductionEnvironmentRecord(environment)) {
      throw new ForbiddenException('Editors cannot modify production environment variables');
    }
    const key = dto.key.trim();
    const existing = await this.prisma.environmentVariable.findFirst({ where: { environmentId, key } });
    if (existing) throw new ConflictException('Variable key already exists in this environment');
    const warnings = await this.evaluateWarnings(projectId, environment.name, key, dto.value);
    const encryptedValue = this.crypto.encrypt(dto.value);
    const result = await this.changeRequests.submit({
      projectId,
      environmentId,
      actor,
      operationType: ChangeOperationType.CREATE,
      changeType: ChangeType.CREATE,
      executionPermission: ProjectPermissions.WRITE_VARIABLES,
      items: [{ action: ChangeItemAction.CREATE, key, encryptedValue }],
      summary: { key, warnings },
    });
    return { applied: result.applied, requestId: result.requestId, warnings };
  }

  async update(projectId: string, environmentId: string, variableId: string, actor: Express.User, dto: UpdateVariableDto): Promise<ManualChangeResult> {
    await this.access.assertPermissions(actor, projectId, [ProjectPermissions.WRITE_VARIABLES]);
    const environment = await this.getEnvironment(projectId, environmentId);
    if (actor.role === UserRole.EDITOR && isProductionEnvironmentRecord(environment)) {
      throw new ForbiddenException('Editors cannot modify production environment variables');
    }
    const variable = await this.prisma.environmentVariable.findFirst({ where: { id: variableId, environmentId } });
    if (!variable) throw new NotFoundException('Variable not found');
    const warnings = await this.evaluateWarnings(projectId, environment.name, variable.key, dto.value);
    const encryptedValue = this.crypto.encrypt(dto.value);
    const result = await this.changeRequests.submit({
      projectId,
      environmentId,
      actor,
      operationType: ChangeOperationType.UPDATE,
      changeType: ChangeType.UPDATE,
      executionPermission: ProjectPermissions.WRITE_VARIABLES,
      items: [{ action: ChangeItemAction.UPDATE, key: variable.key, variableId, encryptedValue }],
      summary: { key: variable.key, warnings },
    });
    return { applied: result.applied, requestId: result.requestId, warnings };
  }

  async getWarnings(projectId: string, environmentId: string, key: string, value: string): Promise<CatalogWarning[]> {
    const environment = await this.getEnvironment(projectId, environmentId);
    return this.evaluateWarnings(projectId, environment.name, key, value);
  }

  private async evaluateWarnings(
    projectId: string,
    environmentName: string,
    key: string,
    value: string,
  ): Promise<CatalogWarning[]> {
    const contexts = await this.validation.loadDefinitionContexts(projectId);
    const context = contexts.find((item) => this.validation.normalizeKey(item.key) === this.validation.normalizeKey(key));
    return this.validation.validateValue(projectId, environmentName, context, key, value);
  }

  async compareEnvironments(projectId: string) {
    const environments = await this.prisma.environment.findMany({
      where: { projectId },
      include: {
        project: { select: { id: true, name: true, slug: true } },
        variables: { select: { key: true }, orderBy: { key: 'asc' } },
      },
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
    });
    if (environments.length < 2) {
      throw new NotFoundException('El proyecto necesita al menos dos ambientes para comparar');
    }
    const [source, target] = environments;

    const sourceKeys = new Set(source.variables.map((variable) => variable.key));
    const targetKeys = new Set(target.variables.map((variable) => variable.key));
    const keys = [...new Set([...sourceKeys, ...targetKeys])].sort((left, right) => left.localeCompare(right));
    const rows = keys.map((key) => ({
      key,
      inSource: sourceKeys.has(key),
      inTarget: targetKeys.has(key),
      missingIn: !sourceKeys.has(key) ? 'SOURCE' : !targetKeys.has(key) ? 'TARGET' : undefined,
    }));

    return {
      project: source.project,
      source: { id: source.id, name: source.name, label: source.label, count: source.variables.length },
      target: { id: target.id, name: target.name, label: target.label, count: target.variables.length },
      rows,
      onlyInSource: rows.filter((row) => row.missingIn === 'TARGET').map((row) => row.key),
      onlyInTarget: rows.filter((row) => row.missingIn === 'SOURCE').map((row) => row.key),
    };
  }
  async copyMissingVariable(projectId: string, actor: Express.User, dto: CopyVariableDto) {
    await this.access.assertPermissions(actor, projectId, [ProjectPermissions.WRITE_VARIABLES]);
    if (dto.sourceEnvironment === dto.targetEnvironment) throw new BadRequestException('Source and target environments must be different');
    return this.prisma.$transaction(async (transaction) => {
      const environments = await transaction.environment.findMany({
        where: { projectId, name: { in: [dto.sourceEnvironment, dto.targetEnvironment] } },
      });
      const source = environments.find((environment) => environment.name === dto.sourceEnvironment);
      const target = environments.find((environment) => environment.name === dto.targetEnvironment);
      if (!source || !target) throw new NotFoundException('Source or target environment not found');
      if (actor.role === UserRole.EDITOR && (isProductionEnvironmentRecord(source) || isProductionEnvironmentRecord(target))) {
        throw new ForbiddenException('Editors cannot copy or modify production environment variables');
      }

      const sourceVariable = await transaction.environmentVariable.findFirst({ where: { environmentId: source.id, key: dto.key } });
      if (!sourceVariable) throw new NotFoundException('Variable not found in source environment');
      const existingTarget = await transaction.environmentVariable.findFirst({ where: { environmentId: target.id, key: dto.key } });
      if (existingTarget) throw new ConflictException('Variable already exists in target environment');

      const definition = await transaction.environmentVariableDefinition.findUnique({
        where: { key: dto.key },
        include: { values: { where: { environmentId: target.id }, select: { encryptedValue: true } } },
      });
      const catalogValue = definition?.values[0];
      const usesCatalog = Boolean(catalogValue && this.hasConfiguredCatalogValue(catalogValue.encryptedValue));
      const encryptedValue = usesCatalog ? catalogValue!.encryptedValue : sourceVariable.encryptedValue;
      const plainValue = this.crypto.decrypt(encryptedValue);

      await this.canonical.upsert(transaction, projectId, target.id, dto.key, encryptedValue, this.crypto.fingerprint(plainValue));
      await transaction.environmentVariable.create({ data: { environmentId: target.id, key: dto.key, encryptedValue, valueFingerprint: this.crypto.fingerprint(plainValue) } });
      const version = await this.versions.createSnapshot(transaction, projectId, target.id, actor.id, ChangeType.IMPORT, [dto.key], `Copied ${dto.key} from ${source.name} to ${target.name}`);
      await this.audit.record(transaction, {
        actorUserId: actor.id,
        projectId,
        environmentId: target.id,
        action: 'VARIABLE_COPIED',
        resourceType: 'EnvironmentVariable',
        resourceId: target.id,
        metadata: { key: dto.key, sourceEnvironment: source.name, targetEnvironment: target.name, catalogValueUsed: usesCatalog },
      });
      return { target, version, catalogValueUsed: usesCatalog };
    });
  }
  async getTransferPreview(projectId: string, sourceEnvironmentId: string, targetEnvironmentName: string) {
    const source = await this.getEnvironment(projectId, sourceEnvironmentId);
    const target = await this.findTransferTarget(projectId, source, targetEnvironmentName);
    const sourceVariables = await this.prisma.environmentVariable.findMany({ where: { environmentId: source.id }, orderBy: { key: 'asc' } });
    const keys = sourceVariables.map((variable) => variable.key);
    const definitions = keys.length
      ? await this.prisma.environmentVariableDefinition.findMany({
        where: { isActive: true, key: { in: keys } },
        include: { values: { where: { environmentId: target.id }, select: { encryptedValue: true } } },
      })
      : [];
    const definitionsByKey = new Map(definitions.map((definition) => [definition.key, definition]));
    const targetKeys = new Set((await this.prisma.environmentVariable.findMany({ where: { environmentId: target.id }, select: { key: true } })).map((variable) => variable.key));
    const entries = sourceVariables.map((variable) => {
      const definition = definitionsByKey.get(variable.key);
      const catalogValue = definition?.values[0];
      const usesCatalog = Boolean(catalogValue && this.hasConfiguredCatalogValue(catalogValue.encryptedValue));
      return {
        key: variable.key,
        sourceValueConfigured: this.crypto.decrypt(variable.encryptedValue).trim().length > 0,
        targetValueConfigured: usesCatalog,
        targetAlreadyExists: targetKeys.has(variable.key),
        source: usesCatalog ? 'CATALOG_TARGET' : 'SOURCE_VALUE',
        sensitive: definition?.isSensitive ?? true,
      };
    });
    return {
      source,
      target,
      entries,
      summary: {
        entries: entries.length,
        catalogValues: entries.filter((entry) => entry.source === 'CATALOG_TARGET').length,
        sourceValues: entries.filter((entry) => entry.source === 'SOURCE_VALUE').length,
      },
    };
  }

  async applyTransfer(projectId: string, sourceEnvironmentId: string, targetEnvironmentName: string, actor: Express.User) {
    await this.access.assertPermissions(actor, projectId, [ProjectPermissions.EXECUTE_BULK_OPERATIONS]);
    return this.prisma.$transaction(async (transaction) => {
      const source = await transaction.environment.findFirst({ where: { id: sourceEnvironmentId, projectId } });
      if (!source) throw new NotFoundException('Source environment not found');
      const target = await transaction.environment.findFirst({ where: { projectId, name: targetEnvironmentName } });
      if (!target) throw new NotFoundException('Target environment not found');
      if (source.id === target.id) throw new BadRequestException('Source and target environments must be different');
      if (actor.role === UserRole.EDITOR && (isProductionEnvironmentRecord(source) || isProductionEnvironmentRecord(target))) {
        throw new ForbiddenException('Editors cannot transfer production environment variables');
      }

      const sourceVariables = await transaction.environmentVariable.findMany({ where: { environmentId: source.id }, orderBy: { key: 'asc' } });
      if (!sourceVariables.length) throw new BadRequestException('Source environment has no variables');
      const keys = sourceVariables.map((variable) => variable.key);
      const definitions = await transaction.environmentVariableDefinition.findMany({
        where: { isActive: true, key: { in: keys } },
        include: { values: { where: { environmentId: target.id }, select: { encryptedValue: true } } },
      });
      const definitionsByKey = new Map(definitions.map((definition) => [definition.key, definition]));
      let catalogValues = 0;
      for (const sourceVariable of sourceVariables) {
        const definition = definitionsByKey.get(sourceVariable.key);
        const catalogValue = definition?.values[0];
        const usesCatalog = Boolean(catalogValue && this.hasConfiguredCatalogValue(catalogValue.encryptedValue));
        const encryptedValue = usesCatalog ? catalogValue!.encryptedValue : sourceVariable.encryptedValue;
        if (usesCatalog) catalogValues += 1;
        const plainValue = this.crypto.decrypt(encryptedValue);
        await this.canonical.upsert(transaction, projectId, target.id, sourceVariable.key, encryptedValue, this.crypto.fingerprint(plainValue));
        await transaction.environmentVariable.upsert({
          where: { environmentId_key: { environmentId: target.id, key: sourceVariable.key } },
          update: { encryptedValue, valueFingerprint: this.crypto.fingerprint(plainValue) },
          create: { environmentId: target.id, key: sourceVariable.key, encryptedValue, valueFingerprint: this.crypto.fingerprint(plainValue) },
        });
      }
      const version = await this.versions.createSnapshot(
        transaction,
        projectId,
        target.id,
        actor.id,
        ChangeType.IMPORT,
        keys,
        `Transferred variables from ${source.name} to ${target.name}`,
      );
      await this.audit.record(transaction, {
        actorUserId: actor.id,
        projectId,
        environmentId: target.id,
        action: 'VARIABLES_TRANSFERRED',
        resourceType: 'EnvironmentVariable',
        resourceId: target.id,
        metadata: { sourceEnvironmentId: source.id, targetEnvironmentId: target.id, entryCount: keys.length, catalogValues },
      });
      return { version, entryCount: keys.length, catalogValues, source, target };
    });
  }

  private async findTransferTarget(projectId: string, source: { id: string; name: string }, targetEnvironmentName: string) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(targetEnvironmentName)) {
      throw new BadRequestException('Invalid target environment');
    }
    if (source.name === targetEnvironmentName) throw new BadRequestException('Source and target environments must be different');
    const target = await this.prisma.environment.findFirst({ where: { projectId, name: targetEnvironmentName } });
    if (!target) throw new NotFoundException('Target environment not found');
    return target;
  }

  private hasConfiguredCatalogValue(encryptedValue: string): boolean {
    return this.crypto.decrypt(encryptedValue).trim().length > 0;
  }

  async remove(projectId: string, environmentId: string, variableId: string, actor: Express.User): Promise<void> {
    await this.access.assertPermissions(actor, projectId, [ProjectPermissions.WRITE_VARIABLES]);
    const environment = await this.getEnvironment(projectId, environmentId);
    if (actor.role === UserRole.EDITOR && isProductionEnvironmentRecord(environment)) {
      throw new ForbiddenException('Editors cannot modify production environment variables');
    }
    await this.prisma.$transaction(async (transaction) => {
      const variable = await transaction.environmentVariable.findFirst({ where: { id: variableId, environmentId } });
      if (!variable) throw new NotFoundException('Variable not found');
      await transaction.environmentVariable.delete({ where: { id: variableId } });
      await transaction.environmentVariableValue.deleteMany({ where: { environmentId, definition: { key: variable.key } } });
      await this.versions.createSnapshot(transaction, projectId, environmentId, actor.id, ChangeType.DELETE, [variable.key]);
    });
  }
}