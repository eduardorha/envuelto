import { Body, Controller, Get, Param, Post, Render, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthGuard, Roles, RolesGuard } from '../auth/auth.guards';
import { UserRole } from '../prisma/client';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { ProjectAccessGuard } from '../projects/project-access.guard';
import { ProjectPermissionGuard } from '../projects/project-permission.guard';
import { ProjectPermissions } from '../projects/project-permissions';
import { RequireProjectPermission } from '../projects/project-permissions.decorator';
import { CreateEnvironmentDto, UpdateEnvironmentDto } from './dto/environment.dto';
import { EnvironmentsService } from './environments.service';

@Controller('projects/:projectId/environments')
@UseGuards(AuthGuard, ProjectAccessGuard, ProjectPermissionGuard, RolesGuard)
export class EnvironmentsController {
  constructor(
    private readonly environments: EnvironmentsService,
    private readonly i18n: I18nService,
  ) {}

  @Get('new')
  @Roles(UserRole.ADMIN)
  @RequireProjectPermission(ProjectPermissions.MANAGE_ENVIRONMENTS)
  @Render('environments/form')
  async createPage(@Param('projectId') projectId: string, @Req() request: Request) {
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'environments.newTitle'),
      projectId,
      project: await this.environments.getProject(projectId),
      environment: { name: '', label: '', position: '', isProtected: false },
      isNew: true,
      user: request.user,
    };
  }

  @Post()
  @Roles(UserRole.ADMIN)
  @RequireProjectPermission(ProjectPermissions.MANAGE_ENVIRONMENTS)
  async create(
    @Param('projectId') projectId: string,
    @Body() dto: CreateEnvironmentDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.environments.create(projectId, dto, request.user!);
    response.redirect(`/projects/${projectId}`);
  }

  @Get(':environmentId/edit')
  @Roles(UserRole.ADMIN)
  @RequireProjectPermission(ProjectPermissions.MANAGE_ENVIRONMENTS)
  @Render('environments/form')
  async editPage(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Req() request: Request,
  ) {
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'environments.editTitle'),
      projectId,
      project: await this.environments.getProject(projectId),
      environment: await this.environments.get(projectId, environmentId),
      isNew: false,
      user: request.user,
    };
  }

  @Post(':environmentId')
  @Roles(UserRole.ADMIN)
  @RequireProjectPermission(ProjectPermissions.MANAGE_ENVIRONMENTS)
  async update(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Body() dto: UpdateEnvironmentDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.environments.update(projectId, environmentId, dto, request.user!);
    response.redirect(`/projects/${projectId}`);
  }

  @Post(':environmentId/delete')
  @Roles(UserRole.ADMIN)
  @RequireProjectPermission(ProjectPermissions.MANAGE_ENVIRONMENTS)
  async remove(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.environments.remove(projectId, environmentId, request.user!);
    response.redirect(`/projects/${projectId}`);
  }
}
