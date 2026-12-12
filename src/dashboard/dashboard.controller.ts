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

    const [recentProjects, recentAuditLogs] = await Promise.all([
      this.dashboard.getRecentProjects(userId, 5),
      this.dashboard.getRecentAuditLogs(10),
    ]);

    return {
      title: 'Dashboard · ENVuelto',
      user: request.user,
      recentProjects,
      recentAuditLogs,
    };
  }
}
