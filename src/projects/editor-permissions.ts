import { GLOBAL_EDITOR_PERMISSIONS, ProjectPermission } from './project-permissions';

/**
 * Returns the baseline project permissions allowed for users with the global EDITOR role
 * on projects where they have no explicit membership. Production environments remain
 * restricted by the variable, import and bulk services.
 */
export function editorPermissions(): Set<ProjectPermission> {
  return new Set(GLOBAL_EDITOR_PERMISSIONS);
}
