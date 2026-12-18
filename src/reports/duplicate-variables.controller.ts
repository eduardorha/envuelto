import { Controller, ForbiddenException, Get, Query, Render, Req, Res, UseGuards } from '@nestjs/common';
import { UserRole } from '../prisma/client';
import type { Request, Response } from 'express';
import { AuthGuard, EditorGuard, Roles, RolesGuard } from '../auth/auth.guards';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { DuplicateVariablesService } from './duplicate-variables.service';

@Controller('reports')
@UseGuards(AuthGuard, EditorGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.EDITOR)
export class DuplicateVariablesController {
  constructor(
    private readonly reports: DuplicateVariablesService,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    private readonly i18n: I18nService,
  ) {}

  @Get('duplicate-variables')
  @Render('reports/duplicate-variables')
  async index(
    @Req() request: Request,
    @Query('environment') environment = 'develop',
    @Query('search') search = '',
    @Query('workspace') workspace = '',
    @Query('page') page = '1',
  ) {
    const isEditor = request.user?.role === UserRole.EDITOR;
    const workspaces = await this.workspaceOptions();
    const selectedWorkspaceId = workspaces.some((item) => item.id === workspace) ? workspace : '';
    const allEnvironments = await this.environmentNames(selectedWorkspaceId);
    const allowedEnvironments = isEditor
      ? await this.environmentNames(selectedWorkspaceId, true)
      : allEnvironments;
    if (isEditor && allEnvironments.includes(environment) && !allowedEnvironments.includes(environment)) {
      throw new ForbiddenException('Editors cannot access production environment reports');
    }
    const environments = allowedEnvironments;
    const selectedEnvironment = environments.includes(environment)
      ? environment
      : environments.includes('develop')
        ? 'develop'
        : environments[0] ?? 'develop';
    const selectedWorkspace = workspaces.find((item) => item.id === selectedWorkspaceId);
    const report = await this.reports.list(
      selectedEnvironment,
      search,
      this.parsePage(page),
      50,
      selectedWorkspaceId,
      isEditor,
    );
    await this.audit.record(this.prisma, {
      actorUserId: request.user!.id,
      action: 'REPORT_VIEWED',
      resourceType: 'DuplicateVariablesReport',
      resourceId: report.environment,
      metadata: {
        environment: report.environment,
        workspaceId: report.workspaceId || null,
        searchApplied: Boolean(report.search),
        page: report.page,
        totalGroups: report.totalGroups,
      },
    });
    const lang = normalizeLanguage(request.lang);
    return {
      title: this.i18n.translate(lang, 'reports.duplicateVariables'),
      user: request.user,
      environments,
      workspaces,
      workspace: selectedWorkspaceId,
      workspaceName: selectedWorkspace?.name ?? this.i18n.translate(lang, 'reports.allWorkspaces'),
      hasPrevious: report.page > 1,
      hasNext: report.page < report.totalPages,
      previousPage: report.page - 1,
      nextPage: report.page + 1,
      ...report,
    };
  }

  @Get('duplicate-variables.csv')
  async csv(
    @Req() request: Request,
    @Query('environment') environment = 'develop',
    @Query('search') search = '',
    @Query('workspace') workspace = '',
    @Res() response: Response,
  ): Promise<void> {
    const selectedWorkspaceId = await this.validateWorkspaceId(workspace);
    const selectedEnvironment = this.reports.parseEnvironment(environment);
    if (request.user?.role === UserRole.EDITOR) {
      const allowedEnvironments = await this.environmentNames(selectedWorkspaceId, true);
      if (!allowedEnvironments.includes(selectedEnvironment)) {
        throw new ForbiddenException('Editors cannot export production environment reports');
      }
    }
    const normalizedSearch = search.trim().slice(0, 100);
    const firstPage = await this.reports.list(
      selectedEnvironment,
      normalizedSearch,
      1,
      100,
      selectedWorkspaceId,
      request.user?.role === UserRole.EDITOR,
    );
    await this.audit.record(this.prisma, {
      actorUserId: request.user!.id,
      action: 'REPORT_EXPORTED',
      resourceType: 'DuplicateVariablesReport',
      resourceId: selectedEnvironment,
      metadata: {
        environment: selectedEnvironment,
        workspaceId: selectedWorkspaceId || null,
        searchApplied: Boolean(normalizedSearch),
        totalGroups: firstPage.totalGroups,
      },
    });

    response.status(200);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="duplicate-variables-${selectedEnvironment.toLowerCase()}.csv"`);
    response.write('\ufeffgroup,project,slug,environment,variable,project_count,variable_count\n');

    let report = firstPage;
    while (true) {
      for (const group of report.groups) {
        for (const entry of group.entries) {
          response.write([
            group.groupNumber,
            entry.projectName,
            entry.projectSlug,
            entry.environment,
            entry.key,
            group.projectCount,
            group.variableCount,
          ].map((value) => this.csvCell(value)).join(',') + '\n');
        }
      }
      if (report.page >= report.totalPages) break;
      report = await this.reports.list(
        selectedEnvironment,
        normalizedSearch,
        report.page + 1,
        100,
        selectedWorkspaceId,
        request.user?.role === UserRole.EDITOR,
      );
    }
    response.end();
  }

  private async environmentNames(workspaceId = '', onlyUnprotected = false): Promise<string[]> {
    const environments = await this.prisma.environment.findMany({
      where: {
        ...(workspaceId ? { project: { workspaceId } } : {}),
        ...(onlyUnprotected ? { isProtected: false } : {}),
      },
      distinct: ['name'],
      select: { name: true },
      orderBy: { name: 'asc' },
    });
    return environments.map((environment) => environment.name);
  }

  private async workspaceOptions(): Promise<Array<{ id: string; name: string; slug: string }>> {
    return this.prisma.workspace.findMany({
      select: { id: true, name: true, slug: true },
      orderBy: { name: 'asc' },
    });
  }

  private async validateWorkspaceId(workspaceId: string): Promise<string> {
    if (!workspaceId.trim()) return '';
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId.trim() },
      select: { id: true },
    });
    return workspace?.id ?? '';
  }

  private parsePage(value: string): number {
    const page = Number.parseInt(value, 10);
    return Number.isInteger(page) && page > 0 ? page : 1;
  }

  private csvCell(value: string | number): string {
    let text = String(value);
    if (/^[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }
}
