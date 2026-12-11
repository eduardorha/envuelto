import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CatalogRequiredMode, CatalogRuleType, ChangeType, Prisma } from '../prisma/client';
import { AuditService } from '../audit/audit.service';
import { CryptoService } from '../security/crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import { VersionsService } from '../versions/versions.service';
import { CreateCatalogRuleDto, CreateDefinitionDto, SetCanonicalValueDto, UpdateCatalogRuleDto, UpdateCatalogValueDto, UpdateDefinitionDto } from './dto/catalog.dto';

@Injectable()
export class CatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly versions: VersionsService,
  ) {}

  async listProjects() {
    return this.prisma.project.findMany({
      select: { id: true, name: true, slug: true },
      orderBy: { name: 'asc' },
    });
  }

  async listEnvironmentNames() {
    return this.prisma.environment.findMany({
      distinct: ['name'],
      select: { name: true, label: true },
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
    });
  }

  async listDefinitions() {
    const definitions = await this.prisma.environmentVariableDefinition.findMany({
      include: { requiredProjects: { include: { project: { select: { id: true, name: true, slug: true } } } } },
      orderBy: { key: 'asc' },
    });
    return definitions.map((definition) => this.mapDefinition(definition));
  }

  async getDefinition(definitionId: string) {
    const definition = await this.prisma.environmentVariableDefinition.findUnique({
      where: { id: definitionId },
      include: {
        requiredProjects: { include: { project: { select: { id: true, name: true, slug: true } } } },
        rules: {
          orderBy: { createdAt: 'asc' },
          include: { project: { select: { id: true, name: true, slug: true } } },
        },
        values: {
          orderBy: { updatedAt: 'desc' },
          include: { environment: { include: { project: { select: { id: true, name: true, slug: true } } } } },
        },
      },
    });
    if (!definition) throw new NotFoundException('Variable definition not found');

    return {
      ...this.mapDefinition(definition),
      rules: definition.rules.map((rule) => ({
        id: rule.id,
        type: rule.type,
        projectId: rule.projectId,
        projectName: rule.project?.name ?? null,
        environmentName: rule.environmentName,
        enabled: rule.enabled,
        severity: rule.severity,
        configuration: rule.configuration,
      })),
      values: definition.values.map((value) => ({
        definitionId: value.definitionId,
        environmentId: value.environmentId,
        project: value.environment.project,
        environment: { id: value.environment.id, name: value.environment.name, label: value.environment.label },
        value: this.crypto.decrypt(value.encryptedValue),
        updatedAt: value.updatedAt,
      })),
    };
  }

  async listValues(projectId: string, environmentId: string, selectedDefinitionId?: string) {
    const environment = await this.prisma.environment.findFirst({ where: { id: environmentId, projectId } });
    if (!environment) throw new NotFoundException('Environment not found');
    const definitions = await this.listDefinitions();
    const values = await this.prisma.environmentVariableValue.findMany({
      where: { environmentId },
      select: { definitionId: true, encryptedValue: true, updatedAt: true },
    });
    const valueMap = new Map(values.map((value) => [value.definitionId, value]));
    return {
      environment,
      selectedDefinitionId,
      definitions: definitions.map((definition) => {
        const configuredValue = valueMap.get(definition.id);
        const selected = definition.id === selectedDefinitionId;
        return {
          ...definition,
          selected,
          isRequiredForProject: definition.requiredMode === 'ALL' || (definition.requiredMode === 'SPECIFIC' && definition.requiredProjectIds.includes(projectId)),
          value: configuredValue ? { updatedAt: configuredValue.updatedAt } : undefined,
          currentValue: selected && configuredValue ? this.crypto.decrypt(configuredValue.encryptedValue) : '',
        };
      }),
    };
  }

  async createDefinition(actorUserId: string, dto: CreateDefinitionDto): Promise<void> {
    const requiredMode = dto.requiredMode ?? CatalogRequiredMode.NONE;
    const requiredProjectIds = await this.validateRequiredProjects(requiredMode, dto.requiredProjectIds);
    try {
      await this.prisma.$transaction(async (transaction) => {
        const environments = await transaction.environment.findMany({
          select: { id: true, projectId: true, name: true },
        });
        if (!environments.some((environment) => environment.name === dto.targetEnvironment)) {
          throw new NotFoundException('Target environment not found');
        }

        const definition = await transaction.environmentVariableDefinition.create({
          data: {
            key: dto.key.trim(),
            description: dto.description?.trim() || null,
            requiredMode,
            isSensitive: dto.isSensitive ?? true,
          },
        });
        await this.replaceRequiredProjects(transaction, definition.id, requiredMode, requiredProjectIds);

        const initialEncryptedValue = this.crypto.encrypt(dto.value);
        const createdEnvironmentIds: string[] = [];
        const targetValues: Array<{ environmentId: string; encryptedValue: string; plainValue: string }> = [];

        for (const environment of environments) {
          const existing = await transaction.environmentVariable.findUnique({
            where: { environmentId_key: { environmentId: environment.id, key: definition.key } },
          });
          if (existing) {
            const plainValue = this.crypto.decrypt(existing.encryptedValue);
            if (plainValue.trim()) targetValues.push({ environmentId: environment.id, encryptedValue: existing.encryptedValue, plainValue });
            continue;
          }

          const encryptedValue = initialEncryptedValue;
          await transaction.environmentVariable.create({ data: { environmentId: environment.id, key: definition.key, encryptedValue, valueFingerprint: this.crypto.fingerprint(dto.value) } });
          createdEnvironmentIds.push(environment.id);
          if (dto.value.trim()) {
            targetValues.push({ environmentId: environment.id, encryptedValue, plainValue: dto.value });
          }
        }

        for (const targetValue of targetValues) {
          await transaction.environmentVariableValue.create({
            data: {
              definitionId: definition.id,
              environmentId: targetValue.environmentId,
              encryptedValue: targetValue.encryptedValue,
              valueFingerprint: this.crypto.fingerprint(targetValue.plainValue),
            },
          });
        }

        for (const environmentId of createdEnvironmentIds) {
          const environment = environments.find((item) => item.id === environmentId)!;
          await this.versions.createSnapshot(
            transaction,
            environment.projectId,
            environmentId,
            actorUserId,
            ChangeType.CREATE,
            [definition.key],
            `Catalog variable ${definition.key} created`,
          );
        }

        await this.audit.record(transaction, {
          actorUserId,
          action: 'CREATE',
          resourceType: 'EnvironmentVariableDefinition',
          resourceId: definition.id,
          metadata: {
            key: definition.key,
            requiredMode,
            requiredProjectIds,
            targetEnvironment: dto.targetEnvironment,
            propagatedEnvironmentIds: createdEnvironmentIds,
          },
        });
      });
    } catch (error: unknown) {
      if (this.isUniqueError(error)) throw new ConflictException('Definition key already exists in global catalog');
      throw error;
    }
  }

  async updateDefinition(definitionId: string, actorUserId: string, dto: UpdateDefinitionDto): Promise<void> {
    const nextKey = dto.key.trim();
    const requiredMode = dto.requiredMode ?? CatalogRequiredMode.NONE;
    const requiredProjectIds = await this.validateRequiredProjects(requiredMode, dto.requiredProjectIds);
    try {
      await this.prisma.$transaction(async (transaction) => {
        const current = await transaction.environmentVariableDefinition.findUnique({ where: { id: definitionId } });
        if (!current) throw new NotFoundException('Variable definition not found');

        if (current.key !== nextKey) {
          const conflict = await transaction.environmentVariable.findFirst({ where: { key: nextKey } });
          if (conflict) throw new ConflictException('A variable with the new key already exists in an environment');
          await transaction.environmentVariable.updateMany({ where: { key: current.key }, data: { key: nextKey } });
        }

        const updated = await transaction.environmentVariableDefinition.update({
          where: { id: definitionId },
          data: {
            key: nextKey,
            description: dto.description?.trim() || null,
            requiredMode,
            isSensitive: dto.isSensitive,
          },
        });
        await this.replaceRequiredProjects(transaction, definitionId, requiredMode, requiredProjectIds);
        await this.audit.record(transaction, {
          actorUserId,
          action: 'UPDATE',
          resourceType: 'EnvironmentVariableDefinition',
          resourceId: updated.id,
          metadata: { previousKey: current.key, key: updated.key, requiredMode, requiredProjectIds },
        });
      });
    } catch (error: unknown) {
      if (this.isUniqueError(error)) throw new ConflictException('Definition key already exists in global catalog');
      throw error;
    }
  }

  async removeDefinition(definitionId: string, actorUserId: string): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const definition = await transaction.environmentVariableDefinition.findUnique({ where: { id: definitionId } });
      if (!definition) throw new NotFoundException('Variable definition not found');
      await transaction.environmentVariable.deleteMany({ where: { key: definition.key } });
      await transaction.environmentVariableDefinition.delete({ where: { id: definitionId } });
      await this.audit.record(transaction, { actorUserId, action: 'DELETE', resourceType: 'EnvironmentVariableDefinition', resourceId: definitionId, metadata: { key: definition.key } });
    });
  }

  async updateCatalogValue(definitionId: string, environmentId: string, actorUserId: string, dto: UpdateCatalogValueDto): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const definition = await transaction.environmentVariableDefinition.findUnique({ where: { id: definitionId } });
      const environment = await transaction.environment.findUnique({ where: { id: environmentId }, select: { id: true, projectId: true } });
      if (!definition || !environment) throw new NotFoundException('Definition or environment not found');

      const encryptedValue = this.crypto.encrypt(dto.value);
      const value = await transaction.environmentVariableValue.upsert({
        where: { definitionId_environmentId: { definitionId, environmentId } },
        update: { encryptedValue, valueFingerprint: this.crypto.fingerprint(dto.value) },
        create: { definitionId, environmentId, encryptedValue, valueFingerprint: this.crypto.fingerprint(dto.value) },
      });
      await transaction.environmentVariable.upsert({
        where: { environmentId_key: { environmentId, key: definition.key } },
        update: { encryptedValue, valueFingerprint: this.crypto.fingerprint(dto.value) },
        create: { environmentId, key: definition.key, encryptedValue, valueFingerprint: this.crypto.fingerprint(dto.value) },
      });
      await this.versions.createSnapshot(transaction, environment.projectId, environment.id, actorUserId, ChangeType.UPDATE, [definition.key], `Catalog value ${definition.key} updated`);
      await this.audit.record(transaction, {
        actorUserId,
        projectId: environment.projectId,
        environmentId,
        action: 'UPDATE_CATALOG_VALUE',
        resourceType: 'EnvironmentVariableValue',
        resourceId: value.id,
        metadata: { key: definition.key },
      });
    });
  }

  async setValue(projectId: string, environmentId: string, actorUserId: string, dto: SetCanonicalValueDto): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const definition = await transaction.environmentVariableDefinition.findUnique({ where: { id: dto.definitionId } });
      const environment = await transaction.environment.findFirst({ where: { id: environmentId, projectId } });
      if (!definition || !environment) throw new NotFoundException('Definition or environment not found');
      const encryptedValue = this.crypto.encrypt(dto.value);
      await transaction.environmentVariableValue.upsert({
        where: { definitionId_environmentId: { definitionId: definition.id, environmentId } },
        update: { encryptedValue, valueFingerprint: this.crypto.fingerprint(dto.value) },
        create: { definitionId: definition.id, environmentId, encryptedValue, valueFingerprint: this.crypto.fingerprint(dto.value) },
      });
      await transaction.environmentVariable.upsert({
        where: { environmentId_key: { environmentId, key: definition.key } },
        update: { encryptedValue, valueFingerprint: this.crypto.fingerprint(dto.value) },
        create: { environmentId, key: definition.key, encryptedValue, valueFingerprint: this.crypto.fingerprint(dto.value) },
      });
      await this.audit.record(transaction, { actorUserId, projectId, environmentId, action: 'SET_CANONICAL_VALUE', resourceType: 'EnvironmentVariableValue', resourceId: definition.id, metadata: { key: definition.key } });
    });
  }

  async removeValue(projectId: string, environmentId: string, definitionId: string, actorUserId: string): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const definition = await transaction.environmentVariableDefinition.findUnique({ where: { id: definitionId } });
      const environment = await transaction.environment.findFirst({ where: { id: environmentId, projectId } });
      if (!definition || !environment) throw new NotFoundException('Definition or environment not found');
      const value = await transaction.environmentVariableValue.findUnique({ where: { definitionId_environmentId: { definitionId, environmentId } } });
      if (!value) throw new NotFoundException('Canonical value not found');
      await transaction.environmentVariableValue.delete({ where: { id: value.id } });
      await this.audit.record(transaction, { actorUserId, projectId, environmentId, action: 'DELETE_CANONICAL_VALUE', resourceType: 'EnvironmentVariableValue', resourceId: value.id, metadata: { key: definition.key } });
    });
  }

  async addRule(actorUserId: string, definitionId: string, dto: CreateCatalogRuleDto): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const definition = await transaction.environmentVariableDefinition.findUnique({ where: { id: definitionId } });
      if (!definition) throw new NotFoundException('Variable definition not found');
      if (dto.projectId) {
        const project = await transaction.project.findUnique({ where: { id: dto.projectId }, select: { id: true } });
        if (!project) throw new BadRequestException('Selected project does not exist');
      }
      const configuration = this.buildRuleConfiguration(dto.type, dto.environments);
      const duplicate = await transaction.catalogRule.findFirst({
        where: {
          definitionId,
          type: dto.type,
          projectId: dto.projectId ?? null,
          environmentName: dto.environmentName ?? null,
        },
      });
      if (duplicate) throw new ConflictException('An identical rule already exists for this variable');
      const rule = await transaction.catalogRule.create({
        data: {
          definitionId,
          type: dto.type,
          projectId: dto.projectId ?? null,
          environmentName: dto.environmentName ?? null,
          configuration,
        },
      });
      await this.audit.record(transaction, {
        actorUserId,
        action: 'CATALOG_RULE_CREATED',
        resourceType: 'CatalogRule',
        resourceId: rule.id,
        metadata: {
          definitionId,
          key: definition.key,
          type: dto.type,
          projectId: dto.projectId ?? null,
          environmentName: dto.environmentName ?? null,
        },
      });
    });
  }

  async updateRule(actorUserId: string, definitionId: string, ruleId: string, dto: UpdateCatalogRuleDto): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const rule = await transaction.catalogRule.findFirst({ where: { id: ruleId, definitionId } });
      if (!rule) throw new NotFoundException('Catalog rule not found');
      const definition = await transaction.environmentVariableDefinition.findUnique({ where: { id: definitionId } });
      const data: Prisma.CatalogRuleUpdateInput = {};
      if (dto.enabled !== undefined) data.enabled = dto.enabled;
      if (dto.environments !== undefined) {
        if (rule.type !== CatalogRuleType.ALLOWED_ENVIRONMENT) {
          throw new BadRequestException('Only ALLOWED_ENVIRONMENT rules accept an environment list');
        }
        data.configuration = this.buildRuleConfiguration(rule.type, dto.environments);
      }
      if (Object.keys(data).length) await transaction.catalogRule.update({ where: { id: ruleId }, data });
      await this.audit.record(transaction, {
        actorUserId,
        action: 'CATALOG_RULE_UPDATED',
        resourceType: 'CatalogRule',
        resourceId: ruleId,
        metadata: {
          definitionId,
          key: definition?.key ?? null,
          type: rule.type,
          enabled: dto.enabled ?? rule.enabled,
          projectId: rule.projectId,
          environmentName: rule.environmentName,
        },
      });
    });
  }

  async removeRule(actorUserId: string, definitionId: string, ruleId: string): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const rule = await transaction.catalogRule.findFirst({ where: { id: ruleId, definitionId } });
      if (!rule) throw new NotFoundException('Catalog rule not found');
      const definition = await transaction.environmentVariableDefinition.findUnique({ where: { id: definitionId } });
      await transaction.catalogRule.delete({ where: { id: ruleId } });
      await this.audit.record(transaction, {
        actorUserId,
        action: 'CATALOG_RULE_DELETED',
        resourceType: 'CatalogRule',
        resourceId: ruleId,
        metadata: {
          definitionId,
          key: definition?.key ?? null,
          type: rule.type,
          projectId: rule.projectId,
          environmentName: rule.environmentName,
        },
      });
    });
  }

  private buildRuleConfiguration(type: CatalogRuleType, environments: string[] | undefined): Prisma.InputJsonValue | undefined {
    if (type !== CatalogRuleType.ALLOWED_ENVIRONMENT) return undefined;
    const unique = [...new Set(environments ?? [])];
    if (!unique.length) throw new BadRequestException('ALLOWED_ENVIRONMENT rules require at least one allowed environment');
    return { environments: unique };
  }

  private async validateRequiredProjects(mode: CatalogRequiredMode, projectIds: string[] | undefined): Promise<string[]> {
    const uniqueProjectIds = [...new Set(projectIds ?? [])];
    if (mode !== CatalogRequiredMode.SPECIFIC) return [];
    if (!uniqueProjectIds.length) throw new BadRequestException('Select at least one project for specific required variables');
    const projects = await this.prisma.project.findMany({ where: { id: { in: uniqueProjectIds } }, select: { id: true } });
    if (projects.length !== uniqueProjectIds.length) throw new BadRequestException('One or more selected projects do not exist');
    return uniqueProjectIds;
  }

  private async replaceRequiredProjects(transaction: any, definitionId: string, mode: CatalogRequiredMode, projectIds: string[]): Promise<void> {
    await transaction.environmentVariableDefinitionProject.deleteMany({ where: { definitionId } });
    if (mode === CatalogRequiredMode.SPECIFIC && projectIds.length) {
      await transaction.environmentVariableDefinitionProject.createMany({ data: projectIds.map((projectId) => ({ definitionId, projectId })) });
    }
  }

  private mapDefinition(definition: any) {
    return {
      ...definition,
      requiredProjectIds: definition.requiredProjects?.map((item: { projectId: string }) => item.projectId) ?? [],
    };
  }

  private isUniqueError(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
  }
}
