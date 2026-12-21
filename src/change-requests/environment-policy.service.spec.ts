import { DEFAULT_ENVIRONMENT_POLICY, EnvironmentPolicyService } from './environment-policy.service';

function createService(policy: { requireApproval: boolean; allowAdminSelfApproval: boolean } | null) {
  const prisma = {
    environmentChangePolicy: {
      findUnique: jest.fn().mockResolvedValue(policy),
      upsert: jest.fn().mockResolvedValue(policy),
    },
  };
  return { service: new EnvironmentPolicyService(prisma as never), prisma };
}

describe('EnvironmentPolicyService', () => {
  it('returns the defaults when no policy row exists', async () => {
    const { service } = createService(null);

    await expect(service.get('env-1')).resolves.toEqual(DEFAULT_ENVIRONMENT_POLICY);
  });

  it('returns the stored policy', async () => {
    const stored = { requireApproval: true, allowAdminSelfApproval: false };
    const { service, prisma } = createService(stored);

    await expect(service.get('env-1')).resolves.toEqual(stored);
    expect(prisma.environmentChangePolicy.findUnique).toHaveBeenCalledWith({
      where: { environmentId: 'env-1' },
      select: { requireApproval: true, allowAdminSelfApproval: true },
    });
  });

  it('upserts a policy for the environment', async () => {
    const value = { requireApproval: true, allowAdminSelfApproval: true };
    const { service, prisma } = createService(value);

    await expect(service.upsert('env-1', value)).resolves.toEqual(value);
    expect(prisma.environmentChangePolicy.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { environmentId: 'env-1' },
        update: value,
        create: { environmentId: 'env-1', ...value },
      }),
    );
  });
});
