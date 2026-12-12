import { ProjectPermission, ProjectPermissions } from './project-permissions';

const EDITOR_ALLOWED_PERMISSIONS: readonly ProjectPermission[] = [
  ProjectPermissions.READ_VARIABLES,
  ProjectPermissions.READ_VALUES,
  ProjectPermissions.SUBMIT_CHANGES,
  ProjectPermissions.MANAGE_TAGS,
  ProjectPermissions.EXECUTE_BULK_OPERATIONS,
];

/**
 * Returns the baseline project permissions allowed for users with the global EDITOR role
 * on non-production environments.
 */
export function editorPermissions(): Set<ProjectPermission> {
  return new Set(EDITOR_ALLOWED_PERMISSIONS);
}
