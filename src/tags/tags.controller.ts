import { Body, Controller, Get, Param, Post, Render, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthGuard } from '../auth/auth.guards';
import { SessionService } from '../auth/session.service';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { ProjectAccessGuard } from '../projects/project-access.guard';
import { ProjectPermissionGuard } from '../projects/project-permission.guard';
import { ProjectPermissions } from '../projects/project-permissions';
import { RequireProjectPermission } from '../projects/project-permissions.decorator';
import { AssignTagDto, CreateTagDto, UpdateTagDto } from './dto/tag.dto';
import { TagsService } from './tags.service';

@Controller('projects/:projectId')
@UseGuards(AuthGuard, ProjectAccessGuard, ProjectPermissionGuard)
export class TagsController {
  constructor(
    private readonly tags: TagsService,
    private readonly sessions: SessionService,
    private readonly i18n: I18nService,
  ) {}

  @Get('tags')
  @RequireProjectPermission(ProjectPermissions.MANAGE_TAGS)
  @Render('tags/index')
  async index(@Param('projectId') projectId: string, @Req() request: Request) {
    const flash = request.sessionId ? await this.sessions.consumeFlash(request.sessionId) : undefined;
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'tags.pageTitle'),
      projectId,
      user: request.user,
      flash,
      tags: await this.tags.list(projectId),
    };
  }

  @Post('tags')
  @RequireProjectPermission(ProjectPermissions.MANAGE_TAGS)
  async create(
    @Param('projectId') projectId: string,
    @Body() dto: CreateTagDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.tags.create(projectId, request.user!, dto);
    await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.tagCreated'));
    response.redirect(`/projects/${projectId}/tags`);
  }

  @Post('tags/:tagId')
  @RequireProjectPermission(ProjectPermissions.MANAGE_TAGS)
  async update(
    @Param('projectId') projectId: string,
    @Param('tagId') tagId: string,
    @Body() dto: UpdateTagDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.tags.update(projectId, tagId, request.user!, dto);
    await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.tagUpdated'));
    response.redirect(`/projects/${projectId}/tags`);
  }

  @Post('tags/:tagId/delete')
  @RequireProjectPermission(ProjectPermissions.MANAGE_TAGS)
  async remove(
    @Param('projectId') projectId: string,
    @Param('tagId') tagId: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.tags.remove(projectId, tagId, request.user!);
    await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.tagDeleted'));
    response.redirect(`/projects/${projectId}/tags`);
  }

  @Post('environments/:environmentId/variables/:variableId/tags')
  @RequireProjectPermission(ProjectPermissions.MANAGE_TAGS)
  async assign(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Param('variableId') variableId: string,
    @Body() dto: AssignTagDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.tags.assignToVariable(projectId, environmentId, variableId, dto.tagId, request.user!);
    await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.tagLinked'));
    response.redirect(`/projects/${projectId}/environments/${environmentId}/variables`);
  }

  @Post('environments/:environmentId/variables/:variableId/tags/:tagId/delete')
  @RequireProjectPermission(ProjectPermissions.MANAGE_TAGS)
  async unassign(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Param('variableId') variableId: string,
    @Param('tagId') tagId: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.tags.unassignFromVariable(projectId, environmentId, variableId, tagId, request.user!);
    await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.tagUnlinked'));
    response.redirect(`/projects/${projectId}/environments/${environmentId}/variables`);
  }
}
