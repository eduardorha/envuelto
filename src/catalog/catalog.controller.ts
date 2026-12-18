import { Body, Controller, ForbiddenException, Get, Param, Post, Query, Render, Req, Res, UseGuards } from '@nestjs/common';
import { UserRole } from '../prisma/client';
import type { Request, Response } from 'express';
import { AuthGuard, Roles, RolesGuard } from '../auth/auth.guards';
import { isProductionEnvironmentRecord } from '../common/production-environment.helper';
import { EnvironmentsService } from '../environments/environments.service';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { ProjectAccessGuard } from '../projects/project-access.guard';
import { ProjectAccessService } from '../projects/project-access.service';
import { ProjectPermissionGuard } from '../projects/project-permission.guard';
import { ProjectPermissions } from '../projects/project-permissions';
import { RequireProjectPermission } from '../projects/project-permissions.decorator';
import { CatalogService } from './catalog.service';
import { CreateCatalogRuleDto, CreateDefinitionDto, SetCanonicalValueDto, UpdateCatalogRuleDto, UpdateCatalogValueDto, UpdateDefinitionDto } from './dto/catalog.dto';

@Controller()
@UseGuards(AuthGuard, ProjectAccessGuard, ProjectPermissionGuard)
export class CatalogController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly environments: EnvironmentsService,
    private readonly access: ProjectAccessService,
    private readonly i18n: I18nService,
  ) {}

  @Get('variables/catalog')
  @Render('catalog/index')
  async definitions(@Req() request: Request) {
    const [definitions, projects, environmentNames] = await Promise.all([
      this.catalog.listDefinitions(),
      this.catalog.listProjects(),
      this.catalog.listEnvironmentNames(),
    ]);
    return { title: this.i18n.translate(normalizeLanguage(request.lang), 'catalog.title'), user: request.user, definitions, projects, environmentNames };
  }

  @Post('variables/catalog')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  async createDefinition(@Req() request: Request, @Body() dto: CreateDefinitionDto, @Res() response: Response): Promise<void> {
    await this.catalog.createDefinition(request.user!.id, dto);
    response.redirect('/variables/catalog');
  }

  @Get('variables/catalog/:definitionId/edit')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @Render('catalog/edit')
  async editDefinition(@Param('definitionId') definitionId: string, @Req() request: Request) {
    const [definition, projects, environmentNames] = await Promise.all([
      this.catalog.getDefinition(definitionId),
      this.catalog.listProjects(),
      this.catalog.listEnvironmentNames(),
    ]);
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'catalog.editTitle'),
      user: request.user,
      definition,
      environmentNames,
      projects: projects.map((project) => ({ ...project, selected: definition.requiredProjectIds.includes(project.id) })),
    };
  }

  @Post('variables/catalog/:definitionId')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  async updateDefinition(@Param('definitionId') definitionId: string, @Req() request: Request, @Body() dto: UpdateDefinitionDto, @Res() response: Response): Promise<void> {
    await this.catalog.updateDefinition(definitionId, request.user!.id, dto);
    response.redirect('/variables/catalog');
  }

  @Post('variables/catalog/:definitionId/values/:environmentId')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  async updateCatalogValue(
    @Param('definitionId') definitionId: string,
    @Param('environmentId') environmentId: string,
    @Req() request: Request,
    @Body() dto: UpdateCatalogValueDto,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.catalog.updateCatalogValue(definitionId, environmentId, request.user!, dto);
    if (!result.applied) {
      response.redirect(`/projects/${result.projectId}/change-requests/${result.requestId}`);
      return;
    }
    response.redirect(`/variables/catalog/${definitionId}/edit`);
  }

  @Post('variables/catalog/:definitionId/delete')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  async removeDefinition(@Param('definitionId') definitionId: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    await this.catalog.removeDefinition(definitionId, request.user!.id);
    response.redirect('/variables/catalog');
  }

  @Post('variables/catalog/:definitionId/rules')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  async addRule(@Param('definitionId') definitionId: string, @Req() request: Request, @Body() dto: CreateCatalogRuleDto, @Res() response: Response): Promise<void> {
    await this.catalog.addRule(request.user!.id, definitionId, dto);
    response.redirect(`/variables/catalog/${definitionId}/edit`);
  }

  @Post('variables/catalog/:definitionId/rules/:ruleId/update')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  async updateRule(
    @Param('definitionId') definitionId: string,
    @Param('ruleId') ruleId: string,
    @Req() request: Request,
    @Body() dto: UpdateCatalogRuleDto,
    @Res() response: Response,
  ): Promise<void> {
    await this.catalog.updateRule(request.user!.id, definitionId, ruleId, dto);
    response.redirect(`/variables/catalog/${definitionId}/edit`);
  }

  @Post('variables/catalog/:definitionId/rules/:ruleId/delete')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  async removeRule(@Param('definitionId') definitionId: string, @Param('ruleId') ruleId: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    await this.catalog.removeRule(request.user!.id, definitionId, ruleId);
    response.redirect(`/variables/catalog/${definitionId}/edit`);
  }

  @Get('projects/:projectId/environments/:environmentId/values')
  @RequireProjectPermission(ProjectPermissions.READ_VALUES)
  @Render('catalog/values')
  async values(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Query('definitionId') definitionId: string | undefined,
    @Req() request: Request,
  ) {
    const [values, context, permissions] = await Promise.all([
      this.catalog.listValues(projectId, environmentId, definitionId),
      this.environments.getContext(projectId, environmentId),
      this.access.getPermissions(request.user!, projectId),
    ]);
    if (request.user?.role === UserRole.EDITOR && context.active && isProductionEnvironmentRecord(context.active)) {
      throw new ForbiddenException('Editors cannot access production environment values');
    }
    return {
      title: `${context.project.name} · ${this.i18n.translate(normalizeLanguage(request.lang), 'catalog.canonicalValues')} · ${context.active?.label ?? ''}`.trim(),
      projectId,
      environmentId,
      section: 'values',
      activeEnvironmentId: environmentId,
      canManageEnvironments: permissions.has(ProjectPermissions.MANAGE_ENVIRONMENTS),
      user: request.user,
      ...values,
      ...context,
    };
  }

  @Post('projects/:projectId/environments/:environmentId/values')
  @RequireProjectPermission(ProjectPermissions.WRITE_VARIABLES)
  async setValue(@Param('projectId') projectId: string, @Param('environmentId') environmentId: string, @Req() request: Request, @Body() dto: SetCanonicalValueDto, @Res() response: Response): Promise<void> {
    if (request.user?.role === UserRole.EDITOR) {
      const env = await this.environments.get(projectId, environmentId);
      if (isProductionEnvironmentRecord(env)) {
        throw new ForbiddenException('Editors cannot modify production environment values');
      }
    }
    const result = await this.catalog.setValue(projectId, environmentId, request.user!, dto);
    if (!result.applied) {
      response.redirect(`/projects/${projectId}/change-requests/${result.requestId}`);
      return;
    }
    response.redirect(`/projects/${projectId}/environments/${environmentId}/values?definitionId=${encodeURIComponent(dto.definitionId)}`);
  }

  @Post('projects/:projectId/environments/:environmentId/values/:definitionId/delete')
  @RequireProjectPermission(ProjectPermissions.WRITE_VARIABLES)
  async removeValue(@Param('projectId') projectId: string, @Param('environmentId') environmentId: string, @Param('definitionId') definitionId: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    if (request.user?.role === UserRole.EDITOR) {
      const env = await this.environments.get(projectId, environmentId);
      if (isProductionEnvironmentRecord(env)) {
        throw new ForbiddenException('Editors cannot modify production environment values');
      }
    }
    await this.catalog.removeValue(projectId, environmentId, definitionId, request.user!.id);
    response.redirect(`/projects/${projectId}/environments/${environmentId}/values`);
  }
}
