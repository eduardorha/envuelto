import { ProjectRole, UserRole } from '../prisma/client';
import {
  PROJECT_ROLE_PERMISSIONS,
  ProjectPermissions,
  isProjectRole,
  permissionsFor,
} from './project-permissions';

const user = (role: UserRole): Express.User => ({
  id: 'user-1',
  email: 'user@example.com',
  role,
  isActive: true,
});

describe('project permission matrix', () => {
  it('grants VIEWER only read access to variables', () => {
    const permissions = permissionsFor(user(UserRole.EDITOR), ProjectRole.VIEWER);

    expect(permissions.has(ProjectPermissions.READ_VARIABLES)).toBe(true);
    expect(permissions.has(ProjectPermissions.WRITE_VARIABLES)).toBe(false);
    expect(permissions.has(ProjectPermissions.EXECUTE_BULK_OPERATIONS)).toBe(false);
    expect(permissions.has(ProjectPermissions.APPROVE_CHANGES)).toBe(false);
  });

  it('lets EDITOR write variables but not approve changes', () => {
    const permissions = permissionsFor(user(UserRole.EDITOR), ProjectRole.EDITOR);

    expect(permissions.has(ProjectPermissions.WRITE_VARIABLES)).toBe(true);
    expect(permissions.has(ProjectPermissions.MANAGE_TAGS)).toBe(true);
    expect(permissions.has(ProjectPermissions.APPROVE_CHANGES)).toBe(false);
    expect(permissions.has(ProjectPermissions.EXECUTE_BULK_OPERATIONS)).toBe(false);
  });

  it('lets OPERATOR run bulk operations and export values', () => {
    const permissions = permissionsFor(user(UserRole.EDITOR), ProjectRole.OPERATOR);

    expect(permissions.has(ProjectPermissions.EXECUTE_BULK_OPERATIONS)).toBe(true);
    expect(permissions.has(ProjectPermissions.EXPORT_VALUES)).toBe(true);
    expect(permissions.has(ProjectPermissions.APPROVE_CHANGES)).toBe(false);
  });

  it('lets APPROVER approve changes and view audit', () => {
    const permissions = permissionsFor(user(UserRole.EDITOR), ProjectRole.APPROVER);

    expect(permissions.has(ProjectPermissions.APPROVE_CHANGES)).toBe(true);
    expect(permissions.has(ProjectPermissions.VIEW_AUDIT)).toBe(true);
    expect(permissions.has(ProjectPermissions.WRITE_VARIABLES)).toBe(false);
  });

  it('grants PROJECT_ADMIN every project permission', () => {
    const permissions = permissionsFor(user(UserRole.EDITOR), ProjectRole.PROJECT_ADMIN);

    for (const permission of Object.values(ProjectPermissions)) {
      expect(permissions.has(permission)).toBe(true);
    }
  });

  it('grants a global ADMIN every permission without a membership', () => {
    const permissions = permissionsFor(user(UserRole.ADMIN), null);

    for (const permission of Object.values(ProjectPermissions)) {
      expect(permissions.has(permission)).toBe(true);
    }
  });

  it('grants the global editor a read-only baseline when the user has no project membership', () => {
    const permissions = permissionsFor(user(UserRole.EDITOR), null);

    expect(permissions.has(ProjectPermissions.READ_VARIABLES)).toBe(true);
    expect(permissions.has(ProjectPermissions.WRITE_VARIABLES)).toBe(false);
    expect(permissions.has(ProjectPermissions.MANAGE_TAGS)).toBe(false);
    expect(permissions.has(ProjectPermissions.EXECUTE_BULK_OPERATIONS)).toBe(false);
    expect(permissions.has(ProjectPermissions.APPROVE_CHANGES)).toBe(false);
    expect(permissions.has(ProjectPermissions.EXPORT_VALUES)).toBe(false);
    expect(permissions.has(ProjectPermissions.MANAGE_ENVIRONMENTS)).toBe(false);
  });

  it('does not escalate permissions when an explicit VIEWER membership is removed', () => {
    const viewer = permissionsFor(user(UserRole.EDITOR), ProjectRole.VIEWER);
    const nonMember = permissionsFor(user(UserRole.EDITOR), null);
    for (const permission of Object.values(ProjectPermissions)) {
      if (nonMember.has(permission)) {
        expect(viewer.has(permission)).toBe(true);
      }
    }
  });

  it('exposes a permission set for every project role', () => {
    for (const role of Object.values(ProjectRole)) {
      expect(PROJECT_ROLE_PERMISSIONS[role]).toBeDefined();
      expect(PROJECT_ROLE_PERMISSIONS[role].length).toBeGreaterThan(0);
    }
  });

  it('recognizes valid project roles only', () => {
    expect(isProjectRole('PROJECT_ADMIN')).toBe(true);
    expect(isProjectRole('VIEWER')).toBe(true);
    expect(isProjectRole('OWNER')).toBe(false);
    expect(isProjectRole('admin')).toBe(false);
  });
});
