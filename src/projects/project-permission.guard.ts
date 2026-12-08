import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ProjectAccessService } from './project-access.service';
import type { ProjectPermission } from './project-permissions';
import { PROJECT_PERMISSIONS_KEY } from './project-permissions.decorator';

@Injectable()
export class ProjectPermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: ProjectAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<ProjectPermission[]>(PROJECT_PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required?.length) return true;
    const request = context.switchToHttp().getRequest<Request>();
    const rawProjectId = request.params.projectId;
    const projectId = Array.isArray(rawProjectId) ? rawProjectId[0] : rawProjectId;
    if (!projectId) return true;
    if (!request.user) return false;
    await this.access.assertPermissions(request.user, projectId, required);
    return true;
  }
}
