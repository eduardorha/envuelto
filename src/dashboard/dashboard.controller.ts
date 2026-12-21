import { Controller, Get, Render, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { AuthGuard, Roles, RolesGuard } from '../auth/auth.guards';
import { UserRole } from '../prisma/client';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { DashboardService } from './dashboard.service';

@Controller('dashboard')
@UseGuards(AuthGuard)
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly i18n: I18nService,
  ) {}

  @Get()
  @Render('dashboard/index')
  async index(@Req() request: Request) {
    const userId = request.user!.id;

    const [favorites, recentAuditLogs] = await Promise.all([
      this.dashboard.getUserFavorites(userId),
      this.dashboard.getRecentAuditLogs(10, request.user!),
    ]);

    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'dashboard.title'),
      user: request.user,
      favoriteProjects: favorites.projects,
      favoriteWorkspaces: favorites.workspaces,
      recentAuditLogs,
    };
  }

  @Get('auth-failure-spike')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  async authFailureSpike(@Req() request: Request) {
    return this.dashboard.getAuthFailureSpike(request.user!);
  }
}
