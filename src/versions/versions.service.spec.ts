import { NotFoundException } from '@nestjs/common';
import { VersionsService } from './versions.service';

function createService() {
  const prisma = {
    environmentVersion: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  return { service: new VersionsService(prisma as never, {} as never, {} as never), prisma };
}

describe('VersionsService', () => {
  it('returns a version scoped to the project', async () => {
    const { service, prisma } = createService();
    prisma.environmentVersion.findFirst.mockResolvedValue({ id: 'version-1', versionNumber: 2, items: [] });

    await expect(service.get('project-1', 'env-1', 'version-1')).resolves.toEqual(
      expect.objectContaining({ id: 'version-1' }),
    );
    expect(prisma.environmentVersion.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'version-1', environmentId: 'env-1', environment: { projectId: 'project-1' } },
      }),
    );
  });

  it('throws when the version does not exist', async () => {
    const { service, prisma } = createService();
    prisma.environmentVersion.findFirst.mockResolvedValue(null);

    await expect(service.get('project-1', 'env-1', 'missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lists versions of an environment', async () => {
    const { service, prisma } = createService();

    await service.list('project-1', 'env-1');

    expect(prisma.environmentVersion.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { environmentId: 'env-1', environment: { projectId: 'project-1' } },
        orderBy: { versionNumber: 'desc' },
      }),
    );
  });
});
