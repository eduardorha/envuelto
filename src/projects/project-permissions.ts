import { ProjectRole, UserRole } from '../prisma/client';

export const ProjectPermissions = {
  READ_VARIABLES: 'READ_VARIABLES',
  READ_VALUES: 'READ_VALUES',
  WRITE_VARIABLES: 'WRITE_VARIABLES',
  MANAGE_TAGS: 'MANAGE_TAGS',
  SUBMIT_CHANGES: 'SUBMIT_CHANGES',
  EXECUTE_BULK_OPERATIONS: 'EXECUTE_BULK_OPERATIONS',
  APPROVE_CHANGES: 'APPROVE_CHANGES',
  MANAGE_POLICY: 'MANAGE_POLICY',
  MANAGE_ENVIRONMENTS: 'MANAGE_ENVIRONMENTS',
  MANAGE_MEMBERS: 'MANAGE_MEMBERS',
  EXPORT_VALUES: 'EXPORT_VALUES',
  VIEW_AUDIT: 'VIEW_AUDIT',
} as const;

export type ProjectPermission = (typeof ProjectPermissions)[keyof typeof ProjectPermissions];

const ALL_PERMISSIONS: ProjectPermission[] = Object.values(ProjectPermissions);

const VIEWER_PERMISSIONS: ProjectPermission[] = [
  ProjectPermissions.READ_VARIABLES,
];

const EDITOR_PERMISSIONS: ProjectPermission[] = [
  ...VIEWER_PERMISSIONS,
  ProjectPermissions.READ_VALUES,
  ProjectPermissions.WRITE_VARIABLES,
  ProjectPermissions.SUBMIT_CHANGES,
  ProjectPermissions.MANAGE_TAGS,
];

const OPERATOR_PERMISSIONS: ProjectPermission[] = [
  ...EDITOR_PERMISSIONS,
  ProjectPermissions.EXECUTE_BULK_OPERATIONS,
  ProjectPermissions.EXPORT_VALUES,
];

const APPROVER_PERMISSIONS: ProjectPermission[] = [
  ProjectPermissions.READ_VARIABLES,
  ProjectPermissions.APPROVE_CHANGES,
  ProjectPermissions.VIEW_AUDIT,
];

const PROJECT_ADMIN_PERMISSIONS: ProjectPermission[] = ALL_PERMISSIONS;

/**
 * Baseline permissions for a global EDITOR on projects where they have no
 * explicit membership. It is intentionally read-only (same as VIEWER) so that
 * assigning or removing a project membership can never escalate privileges.
 * Write and bulk permissions require an explicit project role.
 */
export const GLOBAL_EDITOR_PERMISSIONS: readonly ProjectPermission[] = [
  ...VIEWER_PERMISSIONS,
];

export const PROJECT_ROLE_PERMISSIONS: Record<ProjectRole, readonly ProjectPermission[]> = {
  VIEWER: VIEWER_PERMISSIONS,
  EDITOR: EDITOR_PERMISSIONS,
  OPERATOR: OPERATOR_PERMISSIONS,
  APPROVER: APPROVER_PERMISSIONS,
  PROJECT_ADMIN: PROJECT_ADMIN_PERMISSIONS,
};

export function permissionsFor(user: Pick<Express.User, 'role'>, memberRole: ProjectRole | null | undefined): Set<ProjectPermission> {
  if (user.role === UserRole.ADMIN) return new Set(ALL_PERMISSIONS);
  if (memberRole) return new Set(PROJECT_ROLE_PERMISSIONS[memberRole]);
  if (user.role === UserRole.EDITOR) return new Set(GLOBAL_EDITOR_PERMISSIONS);
  return new Set();
}

export function isProjectRole(value: string): value is ProjectRole {
  return Object.values(ProjectRole).includes(value as ProjectRole);
}
