import { Controller, Get, Render, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { AuthGuard } from '../auth/auth.guards';
import { DashboardService } from './dashboard.service';

@Controller('dashboard')
@UseGuards(AuthGuard)
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  @Render('dashboard')
  async index(@Req() request: Request) {
    const userId = request.user!.id;

    const [favorites, recentAuditLogs] = await Promise.all([
      this.dashboard.getUserFavorites(userId),
      this.dashboard.getRecentAuditLogs(10),
    ]);

    return {
      title: 'Dashboard · ENVuelto',
      user: request.user,
      favoriteProjects: favorites.projects,
      favoriteWorkspaces: favorites.workspaces,
      recentAuditLogs,
    };
  }
}
