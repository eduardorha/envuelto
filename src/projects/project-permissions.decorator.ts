import { SetMetadata } from '@nestjs/common';
import type { ProjectPermission } from './project-permissions';

export const PROJECT_PERMISSIONS_KEY = 'projectPermissions';

export const RequireProjectPermission = (...permissions: ProjectPermission[]) =>
  SetMetadata(PROJECT_PERMISSIONS_KEY, permissions);
