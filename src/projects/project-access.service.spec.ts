import { NotFoundException } from '@nestjs/common';
import { ProjectRole, UserRole } from '../prisma/client';
import { ProjectAccessService } from './project-access.service';
import { ProjectPermissions } from './project-permissions';

const user = (role: UserRole): Express.User => ({
  id: 'user-1',
  email: 'user@example.com',
  role,
  isActive: true,
});

function createService(options: {
  project?: { id: string } | null;
  membership?: { role: ProjectRole } | null;
} = {}) {
  const prisma = {
    project: {
      findUnique: jest.fn().mockResolvedValue(options.project === undefined ? { id: 'project-1' } : options.project),
    },
    projectMember: {
      findUnique: jest.fn().mockResolvedValue(options.membership ?? null),
    },
  };
  const service = new ProjectAccessService(prisma as never);
  return { service, prisma };
}

describe('ProjectAccessService', () => {
  describe('canAccess', () => {
    it('always allows a global ADMIN', async () => {
      const { service, prisma } = createService();

      await expect(service.canAccess(user(UserRole.ADMIN), 'project-1')).resolves.toBe(true);
      expect(prisma.projectMember.findUnique).not.toHaveBeenCalled();
    });

    it('allows a user with membership', async () => {
      const { service } = createService({ membership: { role: ProjectRole.VIEWER } });

      await expect(service.canAccess(user(UserRole.EDITOR), 'project-1')).resolves.toBe(true);
    });

    it('allows a global EDITOR without membership', async () => {
      const { service } = createService({ membership: null });

      await expect(service.canAccess(user(UserRole.EDITOR), 'project-1')).resolves.toBe(true);
    });
  });

  describe('assertAccess', () => {
    it('throws NotFound when the project does not exist', async () => {
      const { service } = createService({ project: null });

      await expect(service.assertAccess(user(UserRole.ADMIN), 'missing')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('resolves for a global EDITOR without membership', async () => {
      const { service } = createService({ membership: null });

      await expect(service.assertAccess(user(UserRole.EDITOR), 'project-1')).resolves.toBeUndefined();
    });

    it('resolves when the user has access', async () => {
      const { service } = createService({ membership: { role: ProjectRole.EDITOR } });

      await expect(service.assertAccess(user(UserRole.EDITOR), 'project-1')).resolves.toBeUndefined();
    });
  });

  describe('getMemberRole', () => {
    it('returns null for a global ADMIN', async () => {
      const { service, prisma } = createService();

      await expect(service.getMemberRole(user(UserRole.ADMIN), 'project-1')).resolves.toBeNull();
      expect(prisma.projectMember.findUnique).not.toHaveBeenCalled();
    });

    it('returns the membership role', async () => {
      const { service } = createService({ membership: { role: ProjectRole.APPROVER } });

      await expect(service.getMemberRole(user(UserRole.EDITOR), 'project-1')).resolves.toBe(ProjectRole.APPROVER);
    });

    it('returns null when there is no membership', async () => {
      const { service } = createService({ membership: null });

      await expect(service.getMemberRole(user(UserRole.EDITOR), 'project-1')).resolves.toBeNull();
    });
  });

  describe('getPermissions', () => {
    it('maps the membership role into permissions', async () => {
      const { service } = createService({ membership: { role: ProjectRole.EDITOR } });

      const permissions = await service.getPermissions(user(UserRole.EDITOR), 'project-1');

      expect(permissions.has(ProjectPermissions.WRITE_VARIABLES)).toBe(true);
      expect(permissions.has(ProjectPermissions.APPROVE_CHANGES)).toBe(false);
    });

    it('grants the global editor baseline without membership', async () => {
      const { service } = createService({ membership: null });

      const permissions = await service.getPermissions(user(UserRole.EDITOR), 'project-1');

      expect(permissions.has(ProjectPermissions.READ_VARIABLES)).toBe(true);
      expect(permissions.has(ProjectPermissions.WRITE_VARIABLES)).toBe(false);
      expect(permissions.has(ProjectPermissions.APPROVE_CHANGES)).toBe(false);
      expect(permissions.has(ProjectPermissions.EXPORT_VALUES)).toBe(false);
    });
  });

  describe('hasPermissions', () => {
    it('is true only when every permission is granted', async () => {
      const { service } = createService({ membership: { role: ProjectRole.EDITOR } });

      await expect(
        service.hasPermissions(user(UserRole.EDITOR), 'project-1', [ProjectPermissions.WRITE_VARIABLES]),
      ).resolves.toBe(true);
      await expect(
        service.hasPermissions(user(UserRole.EDITOR), 'project-1', [
          ProjectPermissions.WRITE_VARIABLES,
          ProjectPermissions.APPROVE_CHANGES,
        ]),
      ).resolves.toBe(false);
    });
  });

  describe('assertPermissions', () => {
    it('throws NotFound when the project does not exist', async () => {
      const { service } = createService({ project: null });

      await expect(
        service.assertPermissions(user(UserRole.EDITOR), 'missing', [ProjectPermissions.READ_VARIABLES]),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws Forbidden listing the missing permissions', async () => {
      const { service } = createService({ membership: { role: ProjectRole.VIEWER } });

      await expect(
        service.assertPermissions(user(UserRole.EDITOR), 'project-1', [ProjectPermissions.APPROVE_CHANGES]),
      ).rejects.toThrow(/APPROVE_CHANGES/);
    });

    it('resolves when the user holds the required permissions', async () => {
      const { service } = createService({ membership: { role: ProjectRole.OPERATOR } });

      await expect(
        service.assertPermissions(user(UserRole.EDITOR), 'project-1', [
          ProjectPermissions.WRITE_VARIABLES,
          ProjectPermissions.EXECUTE_BULK_OPERATIONS,
        ]),
      ).resolves.toBeUndefined();
    });
  });
});
