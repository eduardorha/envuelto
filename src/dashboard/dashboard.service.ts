import { Injectable } from '@nestjs/common';
import { UserRole } from '../prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { FavoritesService } from '../favorites/favorites.service';
import { AuthEventService } from '../auth/auth-event.service';

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly favorites: FavoritesService,
    private readonly authEvents: AuthEventService,
  ) {}

  async getUserFavorites(userId: string) {
    return this.favorites.getUserFavorites(userId);
  }

  async getRecentAuditLogs(limit = 10, viewer?: Pick<Express.User, 'id' | 'role'>) {
    const isAdmin = viewer?.role === UserRole.ADMIN;
    const where = isAdmin
      ? {}
      : {
          projectId: { not: null },
          OR: [
            { environmentId: null },
            { environment: { isProtected: false } },
          ],
        };
    return this.prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        actor: { select: { id: true, email: true, role: true } },
        project: { select: { id: true, name: true, slug: true } },
      },
    });
  }

  async getAuthFailureSpike(viewer?: Pick<Express.User, 'id' | 'role'>) {
    if (viewer?.role !== UserRole.ADMIN) {
      return { spikeDetected: false, totalFailures: 0, message: 'Acceso denegado' };
    }
    return this.authEvents.authFailureSpike();
  }
}
