import { Body, Controller, Param, Post, Render, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthGuard } from '../auth/auth.guards';
import { SessionService } from '../auth/session.service';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { ProjectAccessGuard } from '../projects/project-access.guard';
import { ProjectPermissionGuard } from '../projects/project-permission.guard';
import { ProjectPermissions } from '../projects/project-permissions';
import { RequireProjectPermission } from '../projects/project-permissions.decorator';
import { BulkOperationsService } from './bulk.service';
import { BulkOperationDto } from './dto/bulk.dto';

@Controller('projects/:projectId/environments/:environmentId/bulk')
@UseGuards(AuthGuard, ProjectAccessGuard, ProjectPermissionGuard)
export class BulkController {
  constructor(
    private readonly bulk: BulkOperationsService,
    private readonly sessions: SessionService,
    private readonly i18n: I18nService,
  ) {}

  @Post('preview')
  @RequireProjectPermission(ProjectPermissions.EXECUTE_BULK_OPERATIONS)
  @Render('bulk/preview')
  async preview(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Body() dto: BulkOperationDto,
    @Req() request: Request,
  ) {
    const preview = await this.bulk.preview(projectId, environmentId, request.user!, dto);
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'bulk.previewTitle'),
      projectId,
      environmentId,
      user: request.user,
      preview,
    };
  }

  @Post('apply')
  @RequireProjectPermission(ProjectPermissions.EXECUTE_BULK_OPERATIONS)
  async apply(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Body() dto: BulkOperationDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.bulk.apply(projectId, environmentId, request.user!, dto);
    const lang = normalizeLanguage(request.lang);
    if (result.applied) {
      await this.sessions.setFlash(request.sessionId!, this.i18n.translate(lang, 'flash.bulkApplied'));
      response.redirect(`/projects/${projectId}/environments/${environmentId}/variables`);
      return;
    }
    await this.sessions.setFlash(request.sessionId!, this.i18n.translate(lang, 'flash.approvalRequested'));
    response.redirect(`/projects/${projectId}/change-requests/${result.requestId}`);
  }
}
