import { Controller, ForbiddenException, Get, Param, Post, Render, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthGuard } from '../auth/auth.guards';
import { SessionService } from '../auth/session.service';
import { isProductionEnvironmentRecord } from '../common/production-environment.helper';
import { EnvironmentsService } from '../environments/environments.service';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { UserRole } from '../prisma/client';
import { ProjectAccessGuard } from '../projects/project-access.guard';
import { ProjectAccessService } from '../projects/project-access.service';
import { ProjectPermissionGuard } from '../projects/project-permission.guard';
import { ProjectPermissions } from '../projects/project-permissions';
import { RequireProjectPermission } from '../projects/project-permissions.decorator';
import { VersionsService } from './versions.service';

@Controller('projects/:projectId/environments/:environmentId/versions')
@UseGuards(AuthGuard, ProjectAccessGuard, ProjectPermissionGuard)
export class VersionsController {
  constructor(
    private readonly versions: VersionsService,
    private readonly environments: EnvironmentsService,
    private readonly access: ProjectAccessService,
    private readonly sessions: SessionService,
    private readonly i18n: I18nService,
  ) {}

  @Get()
  @RequireProjectPermission(ProjectPermissions.READ_VARIABLES)
  @Render('versions/index')
  async index(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Req() request: Request,
  ) {
    const [versions, context, permissions] = await Promise.all([
      this.versions.list(projectId, environmentId),
      this.environments.getContext(projectId, environmentId),
      this.access.getPermissions(request.user!, projectId),
    ]);
    if (
      request.user?.role === UserRole.EDITOR &&
      context.active &&
      isProductionEnvironmentRecord(context.active)
    ) {
      throw new ForbiddenException('Editors cannot access versions of protected environments');
    }
    return {
      title: `${context.project.name} · ${this.i18n.translate(normalizeLanguage(request.lang), 'versions.subtitle')} · ${context.active?.label ?? ''}`.trim(),
      projectId,
      environmentId,
      section: 'versions',
      activeEnvironmentId: environmentId,
      canManageEnvironments: permissions.has(ProjectPermissions.MANAGE_ENVIRONMENTS),
      user: request.user,
      versions,
      ...context,
    };
  }

  @Get(':versionId')
  @RequireProjectPermission(ProjectPermissions.READ_VARIABLES)
  @Render('versions/detail')
  async detail(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Param('versionId') versionId: string,
    @Req() request: Request,
  ) {
    const [version, context, permissions] = await Promise.all([
      this.versions.get(projectId, environmentId, versionId),
      this.environments.getContext(projectId, environmentId),
      this.access.getPermissions(request.user!, projectId),
    ]);
    if (
      request.user?.role === UserRole.EDITOR &&
      context.active &&
      isProductionEnvironmentRecord(context.active)
    ) {
      throw new ForbiddenException('Editors cannot access versions of protected environments');
    }
    return {
      title: `${context.project.name} · ${this.i18n.translate(normalizeLanguage(request.lang), 'versions.versionCol')} v${version.versionNumber}`,
      projectId,
      environmentId,
      section: 'versions',
      activeEnvironmentId: environmentId,
      canManageEnvironments: permissions.has(ProjectPermissions.MANAGE_ENVIRONMENTS),
      user: request.user,
      version,
      ...context,
    };
  }

  @Post(':versionId/restore')
  @RequireProjectPermission(ProjectPermissions.WRITE_VARIABLES)
  async restore(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Param('versionId') versionId: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.versions.restore(projectId, environmentId, versionId, request.user!);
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
