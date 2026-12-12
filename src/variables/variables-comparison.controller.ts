import { Body, Controller, ForbiddenException, Get, Param, Post, Render, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { UserRole } from '../prisma/client';
import { AuthGuard } from '../auth/auth.guards';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { isProductionEnvironment } from '../common/production-environment.helper';
import { ProjectAccessGuard } from '../projects/project-access.guard';
import { ProjectPermissionGuard } from '../projects/project-permission.guard';
import { ProjectPermissions } from '../projects/project-permissions';
import { RequireProjectPermission } from '../projects/project-permissions.decorator';
import { VariablesService } from './variables.service';
import { CopyVariableDto } from './dto/variable.dto';

@Controller('projects')
@UseGuards(AuthGuard, ProjectAccessGuard, ProjectPermissionGuard)
export class VariablesComparisonController {
  constructor(
    private readonly variables: VariablesService,
    private readonly i18n: I18nService,
  ) {}

  @Get(':projectId/variables/compare')
  @RequireProjectPermission(ProjectPermissions.READ_VARIABLES)
  @Render('variables/compare')
  async compare(@Param('projectId') projectId: string, @Req() request: Request) {
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'variables.compare'),
      projectId,
      user: request.user,
      ...(await this.variables.compareEnvironments(projectId)),
    };
  }

  @Post(':projectId/variables/compare/transfer')
  @RequireProjectPermission(ProjectPermissions.WRITE_VARIABLES)
  async copyVariable(
    @Param('projectId') projectId: string,
    @Req() request: Request,
    @Body() dto: CopyVariableDto,
    @Res() response: Response,
  ): Promise<void> {
    if (
      request.user?.role === UserRole.EDITOR &&
      (isProductionEnvironment(dto.sourceEnvironment) || isProductionEnvironment(dto.targetEnvironment))
    ) {
      throw new ForbiddenException('Editors cannot copy variables from or to production environments');
    }
    await this.variables.copyMissingVariable(projectId, request.user!, dto);
    response.redirect(`/projects/${projectId}/variables/compare`);
  }
}
