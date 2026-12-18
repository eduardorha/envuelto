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
        findFirst: jest.fn().mockResolvedValue({ name: 'production', label: 'Production', isProtected: true }),
      },
      $transaction: jest.fn(),
    };
    const service = new VersionsService(prisma as never, {} as never, {} as never, {} as never);

    await expect(service.restore('project-1', 'env-1', 'version-1', editor)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('submits a restore through the change request workflow and preserves existing keys', async () => {
    const environment = { name: 'staging', label: 'Staging', isProtected: false };
    const prisma = {
      environment: { findFirst: jest.fn().mockResolvedValue(environment) },
      environmentVersion: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'version-1',
          versionNumber: 3,
          items: [
            { key: 'KEEP', encryptedValue: 'cipher-keep' },
            { key: 'RESTORED', encryptedValue: 'cipher-restored' },
          ],
        }),
      },
      environmentVariable: {
        findMany: jest.fn().mockResolvedValue([{ key: 'KEEP' }, { key: 'REMOVED' }]),
      },
    };
    const changeRequests = {
      submit: jest.fn().mockResolvedValue({ requestId: 'cr-1', status: 'APPLIED', applied: true }),
    };
    const service = new VersionsService(prisma as never, {} as never, {} as never, changeRequests as never);

    const result = await service.restore('project-1', 'env-1', 'version-1', editor);

    expect(result.applied).toBe(true);
    expect(changeRequests.submit).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'project-1',
      environmentId: 'env-1',
      actor: editor,
      changeType: 'RESTORE',
      executionPermission: 'WRITE_VARIABLES',
      items: [
        { action: 'DELETE', key: 'REMOVED' },
        { action: 'UPDATE', key: 'KEEP', encryptedValue: 'cipher-keep' },
        { action: 'UPDATE', key: 'RESTORED', encryptedValue: 'cipher-restored' },
      ],
    }));
  });
});
