import { Controller, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthGuard } from '../auth/auth.guards';
import { SessionService } from '../auth/session.service';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { ProjectAccessGuard } from '../projects/project-access.guard';
import { ProjectPermissionGuard } from '../projects/project-permission.guard';
import { ProjectPermissions } from '../projects/project-permissions';
import { RequireProjectPermission } from '../projects/project-permissions.decorator';
import { ChangeRequestService } from './change-request.service';

/**
 * Restauración de versiones. Vive en ChangeRequestsModule porque delega en
 * ChangeRequestService (aprobación, auditoría y aplicación) sin crear el ciclo
 * VersionsModule ↔ ChangeRequestsModule.
 */
@Controller('projects/:projectId/environments/:environmentId/versions')
@UseGuards(AuthGuard, ProjectAccessGuard, ProjectPermissionGuard)
export class VersionRestoreController {
  constructor(
    private readonly changes: ChangeRequestService,
    private readonly sessions: SessionService,
    private readonly i18n: I18nService,
  ) {}

  @Post(':versionId/restore')
  @RequireProjectPermission(ProjectPermissions.WRITE_VARIABLES)
  async restore(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Param('versionId') versionId: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.changes.restoreFromVersion(
      projectId,
      environmentId,
      versionId,
      request.user!,
    );
    if (!result.applied) {
      await this.sessions.setFlash(
        request.sessionId!,
        this.i18n.translate(normalizeLanguage(request.lang), 'flash.approvalRequested'),
      );
      response.redirect(`/projects/${projectId}/change-requests/${result.requestId}`);
      return;
    }
    response.redirect(`/projects/${projectId}/environments/${environmentId}/versions`);
  }
}
