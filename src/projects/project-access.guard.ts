import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { ProjectAccessService } from './project-access.service';

@Injectable()
export class ProjectAccessGuard implements CanActivate {
  constructor(private readonly access: ProjectAccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const rawProjectId = request.params.projectId;
    const projectId = Array.isArray(rawProjectId) ? rawProjectId[0] : rawProjectId;
    if (!projectId) return true;
    if (!request.user) return false;
    await this.access.assertAccess(request.user, projectId);
    return true;
  }
}
