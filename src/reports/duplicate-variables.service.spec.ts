import { DuplicateVariablesService } from './duplicate-variables.service';

describe('DuplicateVariablesService', () => {
  it('groups rows by hidden fingerprint and paginates groups without returning it', async () => {
    const queryRaw = jest.fn().mockResolvedValue([
      {
        groupFingerprint: 'hmac-secret-a',
        projectCount: 2,
        variableCount: 3,
        totalGroups: 3,
        projectId: 'project-2', projectName: 'BFF', projectSlug: 'bff', environment: 'STAGING', key: 'API_URL',
      },
      {
        groupFingerprint: 'hmac-secret-a',
        projectCount: 2,
        variableCount: 3,
        totalGroups: 3,
        projectId: 'project-3', projectName: 'Wallet', projectSlug: 'wallet', environment: 'STAGING', key: 'BACKEND_URL',
      },
    ]);
    const service = new DuplicateVariablesService({ $queryRaw: queryRaw } as never);

    const result = await service.list('staging', 'URL', 2, 1);

    expect(result).toMatchObject({
      environment: 'staging',
      search: 'URL',
      page: 2,
      pageSize: 1,
      totalGroups: 3,
      totalPages: 3,
      groups: [{ groupNumber: 2, projectCount: 2, variableCount: 3 }],
    });
    expect(result.groups[0].entries).toHaveLength(2);
    expect(JSON.stringify(result)).not.toContain('hmac-secret-a');
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid environments before querying the database', async () => {
    const queryRaw = jest.fn();
    const service = new DuplicateVariablesService({ $queryRaw: queryRaw } as never);

    await expect(service.list('INVALID ENV!')).rejects.toThrow('Invalid environment');
    expect(queryRaw).not.toHaveBeenCalled();
  });
});
