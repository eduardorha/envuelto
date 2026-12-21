import { Body, Controller, Get, Param, Post, Render, Req, Res, UseGuards } from '@nestjs/common';
import { UserRole } from '../prisma/client';
import type { Request, Response } from 'express';
import { AuthGuard, EditorGuard, Roles, RolesGuard } from '../auth/auth.guards';
import { SessionService } from '../auth/session.service';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { CreateEnvironmentDto } from '../environments/dto/environment.dto';
import { CreateWorkspaceDto, UpdateWorkspaceDto } from './dto/workspace.dto';
import { FavoritesService } from '../favorites/favorites.service';
import { WorkspacesService } from './workspaces.service';

@Controller('workspaces')
@UseGuards(AuthGuard, EditorGuard, RolesGuard)
export class WorkspacesController {
  constructor(
    private readonly workspaces: WorkspacesService,
    private readonly favorites: FavoritesService,
    private readonly sessions: SessionService,
    private readonly i18n: I18nService,
  ) {}

  @Get()
  @Render('workspaces/index')
  async index(@Req() request: Request) {
    const userId = request.user!.id;
    const workspaces = await this.workspaces.listForUser(request.user!);
    const favoriteWorkspaces = await this.favorites.getUserFavorites(userId);
    const favoriteWorkspaceIds = new Set(favoriteWorkspaces.workspaces.map((w) => w.id));
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'workspaces.title'),
      user: request.user,
      workspaces: workspaces.map((workspace) => ({
        ...workspace,
        isFavorited: favoriteWorkspaceIds.has(workspace.id),
      })),
    };
  }

  @Get('new')
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  @Render('workspaces/new')
  newWorkspace(@Req() request: Request) {
    return { title: this.i18n.translate(normalizeLanguage(request.lang), 'workspaces.newBreadcrumb'), user: request.user };
  }

  @Post()
  @Roles(UserRole.ADMIN, UserRole.EDITOR)
  async create(@Req() request: Request, @Body() dto: CreateWorkspaceDto, @Res() response: Response): Promise<void> {
    const workspace = await this.workspaces.create(dto, request.user!);
    response.redirect(`/workspaces/${workspace.id}`);
  }

  @Get(':workspaceId')
  @Render('workspaces/show')
  async show(@Param('workspaceId') workspaceId: string, @Req() request: Request) {
    const userId = request.user!.id;
    const workspaceData = await this.workspaces.getForUser(request.user!, workspaceId);
    const favoriteProjects = await this.favorites.getUserFavorites(userId);
    const favoriteProjectIds = new Set(favoriteProjects.projects.map((p) => p.id));
    const workspace = {
      ...workspaceData,
      projects: workspaceData.projects.map((project) => ({
        ...project,
        isFavorited: favoriteProjectIds.has(project.id),
      })),
    };
    const flash = request.sessionId ? await this.sessions.consumeFlash(request.sessionId) : undefined;
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'workspaces.showTitle'),
      user: request.user,
      isAdmin: request.user!.role === UserRole.ADMIN,
      flash,
      workspace,
      stats: {
        projectCount: workspace.projects.length,
        environmentCount: workspace.projects.reduce((total, project) => total + project.environments.length, 0),
        variableCount: workspace.projects.reduce(
          (total, project) => total + project.environments.reduce((sum, environment) => sum + environment._count.variables, 0),
          0,
        ),
      },
    };
  }

  @Post(':workspaceId/environments')
  @Roles(UserRole.ADMIN)
  async createEnvironment(
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateEnvironmentDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.workspaces.createEnvironment(workspaceId, dto, request.user!);
    if (request.sessionId) {
      await this.sessions.setFlash(
        request.sessionId,
        this.i18n.translate(normalizeLanguage(request.lang), 'flash.workspaceEnvironmentCreated', {
          name: result.template.label,
        }),
      );
    }
    response.redirect(`/workspaces/${workspaceId}`);
  }

  @Get(':workspaceId/edit')
  @Roles(UserRole.ADMIN)
  @Render('workspaces/edit')
  async edit(@Param('workspaceId') workspaceId: string, @Req() request: Request) {
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'workspaces.edit'),
      user: request.user,
      workspace: await this.workspaces.getForUser(request.user!, workspaceId),
    };
  }

  @Post(':workspaceId')
  @Roles(UserRole.ADMIN)
  async update(
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateWorkspaceDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.workspaces.update(workspaceId, dto, request.user!);
    response.redirect(`/workspaces/${workspaceId}`);
  }

  @Post(':workspaceId/delete')
  @Roles(UserRole.ADMIN)
  async remove(
    @Param('workspaceId') workspaceId: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.workspaces.remove(workspaceId, request.user!);
    response.redirect('/workspaces');
  }
}
