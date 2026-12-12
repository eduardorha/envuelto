import { Body, Controller, Get, Param, Post, Query, Render, Req, Res, UseGuards } from '@nestjs/common';
import { UserRole } from '../prisma/client';
import type { Request, Response } from 'express';
import { AuthGuard, Roles, RolesGuard } from '../auth/auth.guards';
import { isProductionEnvironmentRecord } from '../common/production-environment.helper';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { WorkspacesService } from '../workspaces/workspaces.service';
import { FavoritesService } from '../favorites/favorites.service';
import { ProjectAccessGuard } from './project-access.guard';
import { ProjectPermissionGuard } from './project-permission.guard';
import { ProjectPermissions } from './project-permissions';
import { RequireProjectPermission } from './project-permissions.decorator';
import { ProjectsService } from './projects.service';
import { ProjectAccessService } from './project-access.service';
import { AddMemberDto, CreateProjectDto, UpdateMemberRoleDto, UpdateProjectDto } from './dto/project.dto';

@Controller('projects')
@UseGuards(AuthGuard, ProjectAccessGuard, RolesGuard, ProjectPermissionGuard)
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly access: ProjectAccessService,
    private readonly workspaces: WorkspacesService,
    private readonly favorites: FavoritesService,
    private readonly i18n: I18nService,
  ) {}

  @Get()
  @Render('projects/index')
  async index(@Req() request: Request) {
    const userId = request.user!.id;
    const projects = await this.projects.listForUser(request.user!);
    const favoriteProjects = await this.favorites.getUserFavorites(userId);
    const favoriteProjectIds = new Set(favoriteProjects.projects.map((p) => p.id));
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'projects.title'),
      user: request.user,
      projects: projects.map((project) => ({
        ...project,
        variableCount: project.environments.reduce((total, environment) => total + environment._count.variables, 0),
        isFavorited: favoriteProjectIds.has(project.id),
      })),
    };
  }

  @Get('new')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @Render('projects/new')
  async newProject(@Req() request: Request, @Query('workspaceId') workspaceId?: string) {
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'projects.newTitle'),
      user: request.user,
      selectedWorkspaceId: workspaceId ?? '',
      workspaces: await this.workspaces.listForUser(request.user!),
    };
  }

  @Post()
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  async create(
    @Req() request: Request,
    @Body() dto: CreateProjectDto,
    @Res() response: Response,
  ): Promise<void> {
    const project = await this.projects.create(dto, request.user!.id);
    response.redirect(`/projects/${project.id}`);
  }

  @Get(':projectId')
  @RequireProjectPermission(ProjectPermissions.READ_VARIABLES)
  @Render('projects/show')
  async show(
    @Param('projectId') projectId: string,
    @Query('environment') requestedEnvironmentId: string | undefined,
    @Req() request: Request,
  ) {
    const permissions = await this.access.getPermissions(request.user!, projectId);
    const project = await this.projects.getForUser(request.user!, projectId);
    const activeEnvironmentId = project.environments.some((environment) => environment.id === requestedEnvironmentId)
      ? requestedEnvironmentId
      : project.environments[0]?.id;
    const activeEnvironment = project.environments.find((environment) => environment.id === activeEnvironmentId);
    const isAdmin = request.user!.role === UserRole.ADMIN;
    const isProductionRestricted =
      request.user!.role === UserRole.EDITOR &&
      Boolean(activeEnvironment && isProductionEnvironmentRecord(activeEnvironment));
    return {
      title: project.name,
      projectId,
      project,
      environments: project.environments,
      activeEnvironmentId,
      activeEnvironment,
      section: 'overview',
      user: request.user,
      isAdmin,
      isProductionRestricted,
      canManageMembers: permissions.has(ProjectPermissions.MANAGE_MEMBERS),
      canManageEnvironments: permissions.has(ProjectPermissions.MANAGE_ENVIRONMENTS),
      canWrite: !isProductionRestricted && permissions.has(ProjectPermissions.WRITE_VARIABLES),
      canSubmit: !isProductionRestricted && permissions.has(ProjectPermissions.SUBMIT_CHANGES),
      canExport: isAdmin && permissions.has(ProjectPermissions.EXPORT_VALUES),
      canApprove: permissions.has(ProjectPermissions.APPROVE_CHANGES),
    };
  }

  @Get(':projectId/settings')
  @Roles(UserRole.ADMIN)
  @Render('projects/settings')
  async settings(@Param('projectId') projectId: string, @Req() request: Request) {
    const project = await this.projects.getForUser(request.user!, projectId);
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'projects.settingsAction'),
      user: request.user,
      project,
      environmentCount: project.environments.length,
      variableCount: project.environments.reduce((total, environment) => total + environment._count.variables, 0),
      microserviceCount: project.environments.reduce((total, environment) => total + environment._count.microservices, 0),
      workspaces: await this.workspaces.listForUser(request.user!),
    };
  }

  @Post(':projectId/settings')
  @Roles(UserRole.ADMIN)
  async updateProject(
    @Param('projectId') projectId: string,
    @Body() dto: UpdateProjectDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.projects.update(projectId, dto, request.user!);
    response.redirect(`/projects/${projectId}`);
  }

  @Post(':projectId/delete')
  @Roles(UserRole.ADMIN)
  async removeProject(
    @Param('projectId') projectId: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.projects.remove(projectId, request.user!);
    response.redirect(result.workspaceId ? `/workspaces/${result.workspaceId}` : '/projects');
  }

  @Get(':projectId/members')
  @RequireProjectPermission(ProjectPermissions.MANAGE_MEMBERS)
  @Render('projects/members')
  async members(@Param('projectId') projectId: string, @Req() request: Request) {
    const projectRoles = ['VIEWER', 'EDITOR', 'OPERATOR', 'APPROVER', 'PROJECT_ADMIN'] as const;
    const members = (await this.projects.listMembers(projectId)).map((member) => ({
      ...member,
      roleOptions: projectRoles.map((value) => ({ value, selected: value === member.role })),
    }));
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'projects.membersTitle'),
      members,
      projectId,
      user: request.user,
    };
  }

  @Post(':projectId/members')
  @RequireProjectPermission(ProjectPermissions.MANAGE_MEMBERS)
  async addMember(
    @Param('projectId') projectId: string,
    @Body() dto: AddMemberDto,
    @Res() response: Response,
  ): Promise<void> {
    await this.projects.addMember(projectId, dto.email);
    response.redirect(`/projects/${projectId}/members`);
  }

  @Post(':projectId/members/:memberUserId')
  @RequireProjectPermission(ProjectPermissions.MANAGE_MEMBERS)
  async updateMemberRole(
    @Param('projectId') projectId: string,
    @Param('memberUserId') memberUserId: string,
    @Req() request: Request,
    @Body() dto: UpdateMemberRoleDto,
    @Res() response: Response,
  ): Promise<void> {
    await this.projects.updateMemberRole(projectId, memberUserId, dto.role, request.user!);
    response.redirect(`/projects/${projectId}/members`);
  }

  @Post(':projectId/members/:memberUserId/remove')
  @RequireProjectPermission(ProjectPermissions.MANAGE_MEMBERS)
  async removeMember(
    @Param('projectId') projectId: string,
    @Param('memberUserId') memberUserId: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.projects.removeMember(projectId, memberUserId, request.user!);
    response.redirect(`/projects/${projectId}/members`);
  }
}
