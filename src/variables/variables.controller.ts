import { Body, Controller, Get, Param, Post, Query, Render, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthGuard } from '../auth/auth.guards';
import { SessionService } from '../auth/session.service';
import { ProjectAccessGuard } from '../projects/project-access.guard';
import { ProjectPermissionGuard } from '../projects/project-permission.guard';
import { ProjectPermissions, ProjectPermission } from '../projects/project-permissions';
import { RequireProjectPermission } from '../projects/project-permissions.decorator';
import { ProjectAccessService } from '../projects/project-access.service';
import { CreateVariableDto, UpdateVariableDto } from './dto/variable.dto';
import { VariableQueryDto } from './dto/variable-query.dto';
import { VariablesService } from './variables.service';

@Controller('projects/:projectId/environments/:environmentId/variables')
@UseGuards(AuthGuard, ProjectAccessGuard, ProjectPermissionGuard)
export class VariablesController {
  constructor(
    private readonly variables: VariablesService,
    private readonly sessions: SessionService,
    private readonly access: ProjectAccessService,
  ) {}

  @Get()
  @RequireProjectPermission(ProjectPermissions.READ_VARIABLES)
  @Render('variables/index')
  async index(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Query() query: VariableQueryDto,
    @Req() request: Request,
  ) {
    const flash = request.sessionId ? await this.sessions.consumeFlash(request.sessionId) : undefined;
    const data = await this.variables.list(projectId, environmentId, query);
    const permissions = await this.access.getPermissions(request.user!, projectId);
    return {
      title: `${data.environment.project.name} · Variables · ${data.environment.label}`,
      projectId,
      user: request.user,
      flash,
      section: 'variables',
      activeEnvironmentId: data.environment.id,
      canManageEnvironments: permissions.has(ProjectPermissions.MANAGE_ENVIRONMENTS),
      canWrite: permissions.has(ProjectPermissions.WRITE_VARIABLES),
      canBulk: permissions.has(ProjectPermissions.EXECUTE_BULK_OPERATIONS),
      canExport: permissions.has(ProjectPermissions.EXPORT_VALUES),
      canSubmit: permissions.has(ProjectPermissions.SUBMIT_CHANGES),
      canManageTags: permissions.has(ProjectPermissions.MANAGE_TAGS),
      ...data,
    };
  }

  @Get('new')
  @RequireProjectPermission(ProjectPermissions.WRITE_VARIABLES)
  @Render('variables/form')
  async newVariable(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Req() request: Request,
  ) {
    const environment = await this.variables.getEnvironment(projectId, environmentId);
    return {
      title: `${environment.project.name} · Nueva variable · ${environment.label}`,
      projectId, environmentId, environment, user: request.user,
      variable: { key: '', value: '' }, isNew: true,
    };
  }

  @Post()
  @RequireProjectPermission(ProjectPermissions.WRITE_VARIABLES)
  async create(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Req() request: Request,
    @Body() dto: CreateVariableDto,
    @Res() response: Response,
  ): Promise<void> {
    if (!dto.confirmed) {
      const warnings = await this.variables.getWarnings(projectId, environmentId, dto.key, dto.value);
      if (warnings.length) {
        const environment = await this.variables.getEnvironment(projectId, environmentId);
        response.render('variables/form', {
          layout: 'main',
          title: `${environment.project.name} · Nueva variable · ${environment.label}`,
          projectId,
          environmentId,
          environment,
          user: request.user,
          variable: { key: dto.key, value: dto.value },
          isNew: true,
          warnings,
          csrfToken: response.locals.csrfToken,
        });
        return;
      }
    }
    const result = await this.variables.create(projectId, environmentId, request.user!, dto);
    await this.redirectAfterChange(response, request, projectId, environmentId, result);
  }

  @Get('transfer/:targetEnvironmentName')
  @RequireProjectPermission(ProjectPermissions.EXECUTE_BULK_OPERATIONS)
  @Render('variables/transfer')
  async transferPreview(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Param('targetEnvironmentName') targetEnvironmentName: string,
    @Req() request: Request,
  ) {
    const data = await this.variables.getTransferPreview(projectId, environmentId, targetEnvironmentName);
    return {
      title: `${data.source.project.name} · Transferir variables · ${data.source.label}`,
      projectId,
      environmentId,
      user: request.user,
      ...data,
    };
  }

  @Post('transfer/:targetEnvironmentName')
  @RequireProjectPermission(ProjectPermissions.EXECUTE_BULK_OPERATIONS)
  async applyTransfer(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Param('targetEnvironmentName') targetEnvironmentName: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.variables.applyTransfer(projectId, environmentId, targetEnvironmentName, request.user!);
    response.redirect(`/projects/${projectId}/environments/${result.target.id}/variables`);
  }

  @Get(':variableId/edit')
  @RequireProjectPermission(ProjectPermissions.READ_VALUES)
  @Render('variables/form')
  async edit(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Param('variableId') variableId: string,
    @Req() request: Request,
  ) {
    const data = await this.variables.findForEdit(projectId, environmentId, variableId);
    return {
      title: `${data.environment.project.name} · Editar variable · ${data.environment.label}`,
      projectId, environmentId, user: request.user, isNew: false,
      ...data,
    };
  }

  @Post(':variableId')
  @RequireProjectPermission(ProjectPermissions.WRITE_VARIABLES)
  async update(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Param('variableId') variableId: string,
    @Req() request: Request,
    @Body() dto: UpdateVariableDto,
    @Res() response: Response,
  ): Promise<void> {
    if (!dto.confirmed) {
      const data = await this.variables.findForEdit(projectId, environmentId, variableId);
      const warnings = await this.variables.getWarnings(projectId, environmentId, data.variable.key, dto.value);
      if (warnings.length) {
        response.render('variables/form', {
          layout: 'main',
          title: `${data.environment.project.name} · Editar variable · ${data.environment.label}`,
          projectId,
          environmentId,
          environment: data.environment,
          user: request.user,
          variable: { id: data.variable.id, key: data.variable.key, value: dto.value },
          isNew: false,
          warnings,
          csrfToken: response.locals.csrfToken,
        });
        return;
      }
    }
    const result = await this.variables.update(projectId, environmentId, variableId, request.user!, dto);
    await this.redirectAfterChange(response, request, projectId, environmentId, result);
  }

  private async redirectAfterChange(
    response: Response,
    request: Request,
    projectId: string,
    environmentId: string,
    result: { applied: boolean; requestId: string },
  ): Promise<void> {
    if (result.applied) {
      await this.sessions.setFlash(request.sessionId!, 'Cambio guardado; se creó una nueva versión');
      response.redirect(`/projects/${projectId}/environments/${environmentId}/variables`);
      return;
    }
    await this.sessions.setFlash(request.sessionId!, 'Solicitud de aprobación creada; un aprobador debe revisarla');
    response.redirect(`/projects/${projectId}/change-requests/${result.requestId}`);
  }

  @Post(':variableId/delete')
  @RequireProjectPermission(ProjectPermissions.WRITE_VARIABLES)
  async remove(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Param('variableId') variableId: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.variables.remove(projectId, environmentId, variableId, request.user!);
    response.redirect(`/projects/${projectId}/environments/${environmentId}/variables`);
  }
}
