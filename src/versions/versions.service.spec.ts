import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '../prisma/client';
import { VersionsService } from './versions.service';

const editor = {
  id: 'editor-1',
  email: 'editor@example.com',
  role: UserRole.EDITOR,
  isActive: true,
};

describe('VersionsService production guards', () => {
  it('blocks an editor from restoring a version in production', async () => {
    const prisma = {
      environment: {
        findFirst: jest.fn().mockResolvedValue({ name: 'production', label: 'Production' }),
      },
      $transaction: jest.fn(),
    };
    const service = new VersionsService(prisma as never, {} as never, {} as never);

    await expect(service.restore('project-1', 'env-1', 'version-1', editor)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
