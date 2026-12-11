import { CatalogRequiredMode, CatalogRuleType } from '../prisma/client';
import { CatalogValidationService, DefinitionContext } from './catalog-validation.service';

describe('CatalogValidationService', () => {
  const projectId = 'project-1';
  const environmentName = 'staging';

  function createService(definitions: unknown[] = []) {
    const prisma = {
      environmentVariableDefinition: {
        findMany: jest.fn().mockResolvedValue(definitions),
      },
    };
    const service = new CatalogValidationService(prisma as never);
    return { service, prisma };
  }

  function context(overrides: Partial<DefinitionContext> = {}): DefinitionContext {
    return {
      id: 'definition-1',
      key: 'API_KEY',
      isSensitive: true,
      requiredMode: CatalogRequiredMode.NONE,
      requiredProjectIds: [],
      rules: [],
      ...overrides,
    };
  }

  it('maps database definitions into validation contexts', async () => {
    const { service } = createService([
      {
        id: 'definition-1',
        key: 'API_KEY',
        isSensitive: true,
        requiredMode: CatalogRequiredMode.SPECIFIC,
        requiredProjects: [{ projectId }],
        rules: [{ type: CatalogRuleType.NON_EMPTY, projectId: null, environmentName: null, configuration: null }],
      },
    ]);

    const contexts = await service.loadDefinitionContexts(projectId);

    expect(contexts).toEqual([
      expect.objectContaining({
        key: 'API_KEY',
        requiredMode: CatalogRequiredMode.SPECIFIC,
        requiredProjectIds: [projectId],
        rules: [expect.objectContaining({ type: CatalogRuleType.NON_EMPTY })],
      }),
    ]);
  });

  it('honors legacy ALL mode', () => {
    const { service } = createService();
    expect(service.isRequired(context({ requiredMode: CatalogRequiredMode.ALL }), projectId, environmentName)).toBe(true);
  });

  it('only treats SPECIFIC mode as required when the current project is listed', () => {
    const { service } = createService();
    const definition = context({ requiredMode: CatalogRequiredMode.SPECIFIC, requiredProjectIds: ['another-project'] });
    expect(service.isRequired(definition, projectId, environmentName)).toBe(false);
    expect(service.isRequired(context({ requiredMode: CatalogRequiredMode.SPECIFIC, requiredProjectIds: [projectId] }), projectId, environmentName)).toBe(true);
  });

  it('resolves REQUIRED rules scoped by project and environment', () => {
    const { service } = createService();
    const globalRule = context({
      rules: [{ type: CatalogRuleType.REQUIRED, projectId: null, environmentName: null, configuration: null }],
    });
    const scopedRule = context({
      rules: [{ type: CatalogRuleType.REQUIRED, projectId: 'another-project', environmentName: 'production', configuration: null }],
    });
    expect(service.isRequired(globalRule, projectId, environmentName)).toBe(true);
    expect(service.isRequired(scopedRule, projectId, environmentName)).toBe(false);
  });

  it('emits MISSING_REQUIRED warnings for absent required variables', () => {
    const { service } = createService();
    const definitions = [
      context({ requiredMode: CatalogRequiredMode.ALL }),
      context({ id: 'definition-2', key: 'OPTIONAL_KEY' }),
    ];

    const warnings = service.validatePresence(projectId, environmentName, definitions, new Set());

    expect(warnings).toEqual([
      { key: 'API_KEY', code: 'MISSING_REQUIRED', severity: 'WARNING', message: 'Required variable API_KEY is missing' },
    ]);
  });

  it('does not warn when a required variable is present (case-insensitive)', () => {
    const { service } = createService();
    const warnings = service.validatePresence(
      projectId,
      environmentName,
      [context({ requiredMode: CatalogRequiredMode.ALL })],
      new Set(['api_key']),
    );
    expect(warnings).toEqual([]);
  });

  it('warns on empty values when a NON_EMPTY rule applies', () => {
    const { service } = createService();
    const definition = context({
      rules: [{ type: CatalogRuleType.NON_EMPTY, projectId: null, environmentName: null, configuration: null }],
    });

    expect(service.validateValue(projectId, environmentName, definition, 'API_KEY', '   ')).toEqual([
      { key: 'API_KEY', code: 'EMPTY_VALUE', severity: 'WARNING', message: 'Variable API_KEY has an empty value' },
    ]);
    expect(service.validateValue(projectId, environmentName, definition, 'API_KEY', 'value')).toEqual([]);
  });

  it('warns when the environment is not in ALLOWED_ENVIRONMENT', () => {
    const { service } = createService();
    const definition = context({
      rules: [{
        type: CatalogRuleType.ALLOWED_ENVIRONMENT,
        projectId: null,
        environmentName: null,
        configuration: { environments: ['develop'] },
      }],
    });

    const warnings = service.validateValue(projectId, environmentName, definition, 'API_KEY', 'value');
    expect(warnings).toEqual([
      {
        key: 'API_KEY',
        code: 'ENVIRONMENT_NOT_ALLOWED',
        severity: 'WARNING',
        message: `Environment ${environmentName} is not allowed for variable API_KEY`,
      },
    ]);
    expect(service.validateValue(projectId, 'develop', definition, 'API_KEY', 'value')).toEqual([]);
  });

  it('never includes values in warning objects', () => {
    const { service } = createService();
    const definition = context({
      rules: [{ type: CatalogRuleType.NON_EMPTY, projectId: null, environmentName: null, configuration: null }],
    });
    const warnings = service.validateValue(projectId, environmentName, definition, 'API_KEY', '');
    for (const warning of warnings) {
      expect(Object.keys(warning).sort()).toEqual(['code', 'key', 'message', 'severity']);
    }
  });
});
