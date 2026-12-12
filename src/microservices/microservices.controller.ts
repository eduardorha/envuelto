import { Body, Controller, Get, Param, Post, Query, Render, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthGuard } from '../auth/auth.guards';
import { EnvironmentsService } from '../environments/environments.service';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { ProjectAccessGuard } from '../projects/project-access.guard';
import { ProjectAccessService } from '../projects/project-access.service';
import { ProjectPermissionGuard } from '../projects/project-permission.guard';
import { ProjectPermissions } from '../projects/project-permissions';
import { RequireProjectPermission } from '../projects/project-permissions.decorator';
import { CreateMicroserviceDto, UpdateMicroserviceDto } from './dto/microservice.dto';
import { MicroservicesService } from './microservices.service';

@Controller('projects/:projectId/microservices')
@UseGuards(AuthGuard, ProjectAccessGuard, ProjectPermissionGuard)
export class MicroservicesController {
  constructor(
    private readonly microservices: MicroservicesService,
    private readonly environments: EnvironmentsService,
    private readonly access: ProjectAccessService,
    private readonly i18n: I18nService,
  ) {}

  @Get()
  @RequireProjectPermission(ProjectPermissions.READ_VARIABLES)
  @Render('microservices/index')
  async index(
    @Param('projectId') projectId: string,
    @Query('environment') environment: string | undefined,
    @Req() request: Request,
  ) {
    const selectedEnvironment = environment?.trim().toLowerCase();
    const [context, microservices, permissions] = await Promise.all([
      this.environments.getContext(projectId),
      this.microservices.list(projectId, selectedEnvironment),
      this.access.getPermissions(request.user!, projectId),
    ]);
    const active = context.environments.find((item) => item.name === selectedEnvironment);
    return {
      title: `${context.project.name} · ${this.i18n.translate(normalizeLanguage(request.lang), 'microservices.title')}`,
      user: request.user,
      project: context.project,
      environments: context.environments,
      projectId,
      section: 'microservices',
      activeEnvironmentId: active?.id,
      canManageEnvironments: permissions.has(ProjectPermissions.MANAGE_ENVIRONMENTS),
      microservices,
      selectedEnvironment,
    };
  }

  @Get('new')
  @RequireProjectPermission(ProjectPermissions.WRITE_VARIABLES)
  @Render('microservices/form')
  async createPage(@Param('projectId') projectId: string, @Req() request: Request) {
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'microservices.create'),
      user: request.user,
      projectId,
      environments: (await this.microservices.getProject(projectId)).environments,
      microservice: {},
      isNew: true,
    };
  }

  @Post()
  @RequireProjectPermission(ProjectPermissions.WRITE_VARIABLES)
  async create(
    @Param('projectId') projectId: string,
    @Req() request: Request,
    @Body() dto: CreateMicroserviceDto,
    @Res() response: Response,
  ): Promise<void> {
    await this.microservices.create(projectId, request.user!.id, dto);
    response.redirect(`/projects/${projectId}/microservices`);
  }

  @Get(':microserviceId')
  @RequireProjectPermission(ProjectPermissions.READ_VARIABLES)
  @Render('microservices/detail')
  async detail(
    @Param('projectId') projectId: string,
    @Param('microserviceId') microserviceId: string,
    @Req() request: Request,
  ) {
    return { title: this.i18n.translate(normalizeLanguage(request.lang), 'microservices.detailTitle'), user: request.user, microservice: await this.microservices.get(projectId, microserviceId) };
  }

  @Get(':microserviceId/edit')
  @RequireProjectPermission(ProjectPermissions.WRITE_VARIABLES)
  @Render('microservices/form')
  async editPage(
    @Param('projectId') projectId: string,
    @Param('microserviceId') microserviceId: string,
    @Req() request: Request,
  ) {
    const microservice = await this.microservices.get(projectId, microserviceId);
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'microservices.edit'),
      user: request.user,
      projectId,
      environments: (await this.microservices.getProject(projectId)).environments,
      microservice,
      isNew: false,
    };
  }

  @Post(':microserviceId')
  @RequireProjectPermission(ProjectPermissions.WRITE_VARIABLES)
  async update(
    @Param('projectId') projectId: string,
    @Param('microserviceId') microserviceId: string,
    @Req() request: Request,
    @Body() dto: UpdateMicroserviceDto,
    @Res() response: Response,
  ): Promise<void> {
    await this.microservices.update(projectId, microserviceId, request.user!.id, dto);
    response.redirect(`/projects/${projectId}/microservices/${microserviceId}`);
  }

  @Post(':microserviceId/delete')
  @RequireProjectPermission(ProjectPermissions.WRITE_VARIABLES)
  async deactivate(
    @Param('projectId') projectId: string,
    @Param('microserviceId') microserviceId: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.microservices.deactivate(projectId, microserviceId, request.user!.id);
    response.redirect(`/projects/${projectId}/microservices`);
  }
}
