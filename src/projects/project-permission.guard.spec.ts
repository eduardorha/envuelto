import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '../prisma/client';
import { ProjectAccessService } from './project-access.service';
import { ProjectPermissionGuard } from './project-permission.guard';
import { ProjectPermissions } from './project-permissions';

function context(request: Record<string, unknown>): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function createGuard(required?: string[]) {
  const reflector = {
    getAllAndOverride: jest.fn().mockReturnValue(required),
  };
  const access = {
    assertPermissions: jest.fn().mockResolvedValue(undefined),
  };
  const guard = new ProjectPermissionGuard(reflector as unknown as Reflector, access as unknown as ProjectAccessService);
  return { guard, reflector, access };
}

const activeUser = { id: 'user-1', email: 'user@example.com', role: UserRole.EDITOR, isActive: true };

describe('ProjectPermissionGuard', () => {
  it('allows routes without required permissions', async () => {
    const { guard, access } = createGuard(undefined);

    await expect(guard.canActivate(context({ user: activeUser, params: { projectId: 'project-1' } }))).resolves.toBe(true);
    expect(access.assertPermissions).not.toHaveBeenCalled();
  });

  it('allows routes without a project id', async () => {
    const { guard, access } = createGuard([ProjectPermissions.READ_VARIABLES]);

    await expect(guard.canActivate(context({ user: activeUser, params: {} }))).resolves.toBe(true);
    expect(access.assertPermissions).not.toHaveBeenCalled();
  });

  it('denies unauthenticated requests', async () => {
    const { guard } = createGuard([ProjectPermissions.READ_VARIABLES]);

    await expect(guard.canActivate(context({ params: { projectId: 'project-1' } }))).resolves.toBe(false);
  });

  it('delegates the check to ProjectAccessService', async () => {
    const { guard, access } = createGuard([ProjectPermissions.WRITE_VARIABLES]);

    await expect(
      guard.canActivate(context({ user: activeUser, params: { projectId: 'project-1' } })),
    ).resolves.toBe(true);
    expect(access.assertPermissions).toHaveBeenCalledWith(activeUser, 'project-1', [
      ProjectPermissions.WRITE_VARIABLES,
    ]);
  });

  it('propagates the denial from ProjectAccessService', async () => {
    const { guard, access } = createGuard([ProjectPermissions.APPROVE_CHANGES]);
    access.assertPermissions.mockRejectedValueOnce(new Error('Project permission denied'));

    await expect(
      guard.canActivate(context({ user: activeUser, params: { projectId: 'project-1' } })),
    ).rejects.toThrow('Project permission denied');
  });
});
