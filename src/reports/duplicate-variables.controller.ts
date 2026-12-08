import { Controller, Get, Query, Render, Req, Res, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { Request, Response } from 'express';
import { AuthGuard, Roles, RolesGuard } from '../auth/auth.guards';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { DuplicateVariablesService } from './duplicate-variables.service';

@Controller('reports')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class DuplicateVariablesController {
  constructor(
    private readonly reports: DuplicateVariablesService,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('duplicate-variables')
  @Render('reports/duplicate-variables')
  async index(
    @Req() request: Request,
    @Query('environment') environment = 'develop',
    @Query('search') search = '',
    @Query('page') page = '1',
  ) {
    const environments = await this.environmentNames();
    const selectedEnvironment = environments.includes(environment)
      ? environment
      : environments.includes('develop')
        ? 'develop'
        : environments[0] ?? 'develop';
    const report = await this.reports.list(selectedEnvironment, search, this.parsePage(page));
    await this.audit.record(this.prisma, {
      actorUserId: request.user!.id,
      action: 'REPORT_VIEWED',
      resourceType: 'DuplicateVariablesReport',
      resourceId: report.environment,
      metadata: {
        environment: report.environment,
        searchApplied: Boolean(report.search),
        page: report.page,
        totalGroups: report.totalGroups,
      },
    });
    return {
      title: 'Variables con valores repetidos',
      user: request.user,
      environments,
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
    @Res() response: Response,
  ): Promise<void> {
    const selectedEnvironment = this.reports.parseEnvironment(environment);
    const normalizedSearch = search.trim().slice(0, 100);
    const firstPage = await this.reports.list(selectedEnvironment, normalizedSearch, 1, 100);
    await this.audit.record(this.prisma, {
      actorUserId: request.user!.id,
      action: 'REPORT_EXPORTED',
      resourceType: 'DuplicateVariablesReport',
      resourceId: selectedEnvironment,
      metadata: {
        environment: selectedEnvironment,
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
      report = await this.reports.list(selectedEnvironment, normalizedSearch, report.page + 1, 100);
    }
    response.end();
  }

  private async environmentNames(): Promise<string[]> {
    const environments = await this.prisma.environment.findMany({
      distinct: ['name'],
      select: { name: true },
      orderBy: { name: 'asc' },
    });
    return environments.map((environment) => environment.name);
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
