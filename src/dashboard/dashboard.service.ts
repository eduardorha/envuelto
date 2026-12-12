import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { Request } from 'express';

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getRecentProjects(userId: string, limit = 5) {
    const memberships = await this.prisma.projectMember.findMany({
      where: { userId },
      select: { projectId: true },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    if (memberships.length === 0) return [];

    const projectIds = memberships.map((m) => m.projectId);

    return this.prisma.project.findMany({
      where: { id: { in: projectIds } },
      include: {
        workspace: { select: { id: true, name: true, slug: true } },
        environments: {
          include: { _count: { select: { variables: true } } },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });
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
