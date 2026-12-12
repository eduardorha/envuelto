import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { FavoritesService } from '../favorites/favorites.service';

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly favorites: FavoritesService,
  ) {}

  async getUserFavorites(userId: string) {
    return this.favorites.getUserFavorites(userId);
  }

  async getRecentAuditLogs(limit = 10) {
    return this.prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        actor: { select: { id: true, email: true, role: true } },
        project: { select: { id: true, name: true, slug: true } },
      },
    });
  }
}
