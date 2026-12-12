import { Body, Controller, Get, Param, Post, Query, Render, Req, Res, UseGuards } from '@nestjs/common';
import { ChangeRequestStatus } from '../prisma/client';
import type { Request, Response } from 'express';
import { AuthGuard } from '../auth/auth.guards';
import { SessionService } from '../auth/session.service';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { ProjectAccessGuard } from '../projects/project-access.guard';
import { ProjectAccessService } from '../projects/project-access.service';
import { ProjectPermissionGuard } from '../projects/project-permission.guard';
import { ProjectPermissions } from '../projects/project-permissions';
import { RequireProjectPermission } from '../projects/project-permissions.decorator';
import { ChangeRequestService } from './change-request.service';
import { ChangeRequestFilterDto, RejectChangeRequestDto } from './dto/change-request.dto';

const CANCELLABLE: ChangeRequestStatus[] = [ChangeRequestStatus.PENDING_APPROVAL, ChangeRequestStatus.APPROVED];

@Controller('projects/:projectId/change-requests')
@UseGuards(AuthGuard, ProjectAccessGuard, ProjectPermissionGuard)
export class ChangeRequestsController {
  constructor(
    private readonly changes: ChangeRequestService,
    private readonly access: ProjectAccessService,
    private readonly sessions: SessionService,
    private readonly i18n: I18nService,
  ) {}

  @Get()
  @RequireProjectPermission(ProjectPermissions.READ_VARIABLES)
  @Render('change-requests/index')
  async index(
    @Param('projectId') projectId: string,
    @Query() query: ChangeRequestFilterDto,
    @Req() request: Request,
  ) {
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'changeRequests.title'),
      projectId,
      user: request.user,
      status: query.status ?? '',
      statuses: Object.values(ChangeRequestStatus),
      requests: await this.changes.list(projectId, { status: query.status, environmentId: query.environmentId }),
    };
  }

  @Get(':id')
  @RequireProjectPermission(ProjectPermissions.READ_VARIABLES)
  @Render('change-requests/detail')
  async detail(@Param('projectId') projectId: string, @Param('id') id: string, @Req() request: Request) {
    const [changeRequest, permissions] = await Promise.all([
      this.changes.get(projectId, id),
      this.access.getPermissions(request.user!, projectId),
    ]);
    const canApprove = permissions.has(ProjectPermissions.APPROVE_CHANGES);
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'changeRequests.detailTitle'),
      projectId,
      user: request.user,
      changeRequest,
      canApprove: canApprove && changeRequest.status === ChangeRequestStatus.PENDING_APPROVAL,
      canCancel:
        CANCELLABLE.includes(changeRequest.status) &&
        (canApprove || changeRequest.requestedById === request.user!.id),
    };
  }

  @Post(':id/approve')
  @RequireProjectPermission(ProjectPermissions.APPROVE_CHANGES)
  async approve(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.changes.approve(projectId, id, request.user!);
    await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.requestApproved'));
    response.redirect(`/projects/${projectId}/change-requests/${id}`);
  }

  @Post(':id/reject')
  @RequireProjectPermission(ProjectPermissions.APPROVE_CHANGES)
  async reject(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @Body() dto: RejectChangeRequestDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.changes.reject(projectId, id, request.user!, dto.reason);
    await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.requestRejected'));
    response.redirect(`/projects/${projectId}/change-requests/${id}`);
  }

  @Post(':id/cancel')
  @RequireProjectPermission(ProjectPermissions.SUBMIT_CHANGES)
  async cancel(
    @Param('projectId') projectId: string,
    @Param('id') id: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.changes.cancel(projectId, id, request.user!);
    await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.requestCancelled'));
    response.redirect(`/projects/${projectId}/change-requests/${id}`);
  }
}
