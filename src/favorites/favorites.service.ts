import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { FavoriteType } from '../prisma/client';

@Injectable()
export class FavoritesService {
  constructor(private readonly prisma: PrismaService) {}

  async toggleProject(userId: string, projectId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
    if (!project) throw new NotFoundException('Project not found');
    const existing = await this.prisma.favorite.findUnique({
      where: {
        userId_type_projectId: { userId, type: FavoriteType.PROJECT, projectId },
      },
    });

    if (existing) {
      await this.prisma.favorite.delete({ where: { id: existing.id } });
      return { favorited: false };
    }

    await this.prisma.favorite.create({
      data: {
        userId,
        type: FavoriteType.PROJECT,
        projectId,
      },
    });
    return { favorited: true };
  }

  async toggleWorkspace(userId: string, workspaceId: string) {
    const workspace = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } });
    if (!workspace) throw new NotFoundException('Workspace not found');
    const existing = await this.prisma.favorite.findUnique({
      where: {
        userId_type_workspaceId: { userId, type: FavoriteType.WORKSPACE, workspaceId },
      },
    });

    if (existing) {
      await this.prisma.favorite.delete({ where: { id: existing.id } });
      return { favorited: false };
    }

    await this.prisma.favorite.create({
      data: {
        userId,
        type: FavoriteType.WORKSPACE,
        workspaceId,
      },
    });
    return { favorited: true };
  }

  async getUserFavorites(userId: string) {
    const [projectFavorites, workspaceFavorites] = await Promise.all([
      this.prisma.favorite.findMany({
        where: { userId, type: FavoriteType.PROJECT },
        include: {
          project: {
            include: {
              workspace: { select: { id: true, name: true, slug: true } },
              environments: {
                include: { _count: { select: { variables: true } } },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.favorite.findMany({
        where: { userId, type: FavoriteType.WORKSPACE },
        include: {
          workspace: {
            include: {
              projects: {
                include: { environments: { include: { _count: { select: { variables: true } } } } },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return {
      projects: projectFavorites.map((f) => f.project!),
      workspaces: workspaceFavorites.map((f) => f.workspace!),
    };
  }

  async isProjectFavorited(userId: string, projectId: string) {
    const favorite = await this.prisma.favorite.findUnique({
      where: {
        userId_type_projectId: { userId, type: FavoriteType.PROJECT, projectId },
      },
    });
    return !!favorite;
  }

  async isWorkspaceFavorited(userId: string, workspaceId: string) {
    const favorite = await this.prisma.favorite.findUnique({
      where: {
        userId_type_workspaceId: { userId, type: FavoriteType.WORKSPACE, workspaceId },
      },
    });
    return !!favorite;
  }
}
