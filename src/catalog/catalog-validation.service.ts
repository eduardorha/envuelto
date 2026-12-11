import { Injectable } from '@nestjs/common';
import { CatalogRequiredMode, CatalogRule, Prisma } from '../prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type CatalogWarningCode = 'EMPTY_VALUE' | 'MISSING_REQUIRED' | 'ENVIRONMENT_NOT_ALLOWED';

export interface CatalogWarning {
  key: string;
  code: CatalogWarningCode;
  severity: 'WARNING';
  message: string;
}

export interface CatalogRuleContext {
  type: CatalogRule['type'];
  projectId: string | null;
  environmentName: string | null;
  configuration: Prisma.JsonValue;
}

export interface DefinitionContext {
  id: string;
  key: string;
  isSensitive: boolean;
  requiredMode: CatalogRequiredMode;
  requiredProjectIds: string[];
  rules: CatalogRuleContext[];
}

export type PrismaClientLike = PrismaService | Prisma.TransactionClient;

@Injectable()
export class CatalogValidationService {
  constructor(private readonly prisma: PrismaService) {}

  normalizeKey(key: string): string {
    return key.toLowerCase();
  }

  async loadDefinitionContexts(projectId: string, client: PrismaClientLike = this.prisma): Promise<DefinitionContext[]> {
    const definitions = await client.environmentVariableDefinition.findMany({
      where: { isActive: true },
      include: {
        requiredProjects: { where: { projectId }, select: { projectId: true } },
        rules: {
          where: { enabled: true },
          select: { type: true, projectId: true, environmentName: true, configuration: true },
        },
      },
      orderBy: { key: 'asc' },
    });
    return definitions.map((definition) => ({
      id: definition.id,
      key: definition.key,
      isSensitive: definition.isSensitive,
      requiredMode: definition.requiredMode,
      requiredProjectIds: definition.requiredProjects.map((item) => item.projectId),
      rules: definition.rules,
    }));
  }

  isRequired(definition: DefinitionContext, projectId: string, environmentName: string): boolean {
    if (definition.requiredMode === CatalogRequiredMode.ALL) return true;
    if (definition.requiredMode === CatalogRequiredMode.SPECIFIC) return definition.requiredProjectIds.includes(projectId);
    return definition.rules.some((rule) => rule.type === 'REQUIRED' && this.appliesTo(rule, projectId, environmentName));
  }

  validatePresence(
    projectId: string,
    environmentName: string,
    definitions: DefinitionContext[],
    presentKeys: Set<string>,
  ): CatalogWarning[] {
    const warnings: CatalogWarning[] = [];
    for (const definition of definitions) {
      if (!this.isRequired(definition, projectId, environmentName)) continue;
      if (presentKeys.has(this.normalizeKey(definition.key))) continue;
      warnings.push({
        key: definition.key,
        code: 'MISSING_REQUIRED',
        severity: 'WARNING',
        message: `Required variable ${definition.key} is missing`,
      });
    }
    return warnings;
  }

  validateValue(
    projectId: string,
    environmentName: string,
    definition: DefinitionContext | undefined,
    key: string,
    value: string | null,
  ): CatalogWarning[] {
    return this.validateMetadata(projectId, environmentName, definition, key, (value ?? '').trim().length === 0);
  }

  validateMetadata(
    projectId: string,
    environmentName: string,
    definition: DefinitionContext | undefined,
    key: string,
    isEmpty: boolean,
  ): CatalogWarning[] {
    if (!definition) return [];
    const warnings: CatalogWarning[] = [];
    if (
      definition.rules.some((rule) => rule.type === 'NON_EMPTY' && this.appliesTo(rule, projectId, environmentName)) &&
      isEmpty
    ) {
      warnings.push({
        key,
        code: 'EMPTY_VALUE',
        severity: 'WARNING',
        message: `Variable ${key} has an empty value`,
      });
    }
    const allowedRule = definition.rules.find(
      (rule) => rule.type === 'ALLOWED_ENVIRONMENT' && this.appliesTo(rule, projectId, environmentName),
    );
    if (allowedRule) {
      const environments = this.allowedEnvironments(allowedRule.configuration);
      if (environments && environments.length > 0 && !environments.includes(environmentName)) {
        warnings.push({
          key,
          code: 'ENVIRONMENT_NOT_ALLOWED',
          severity: 'WARNING',
          message: `Environment ${environmentName} is not allowed for variable ${key}`,
        });
      }
    }
    return warnings;
  }

  private appliesTo(rule: CatalogRuleContext, projectId: string, environmentName: string): boolean {
    if (rule.projectId && rule.projectId !== projectId) return false;
    if (rule.environmentName && rule.environmentName !== environmentName) return false;
    return true;
  }

  private allowedEnvironments(configuration: Prisma.JsonValue): string[] | null {
    if (!configuration || typeof configuration !== 'object' || Array.isArray(configuration)) return null;
    const environments = (configuration as { environments?: unknown }).environments;
    if (!Array.isArray(environments)) return null;
    return environments.filter(
      (item): item is string => typeof item === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item),
    );
  }
}
