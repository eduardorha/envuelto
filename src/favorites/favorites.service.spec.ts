import { NotFoundException } from '@nestjs/common';
import { FavoriteType } from '../prisma/client';
import { FavoritesService } from './favorites.service';

function createFixture() {
  const prisma = {
    project: { findUnique: jest.fn().mockResolvedValue({ id: 'project-1' }) },
    workspace: { findUnique: jest.fn().mockResolvedValue({ id: 'workspace-1' }) },
    favorite: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'fav-1' }),
      delete: jest.fn().mockResolvedValue(undefined),
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  const service = new FavoritesService(prisma as never);
  return { service, prisma };
}

describe('FavoritesService', () => {
  it('creates a project favorite when it does not exist', async () => {
    const { service, prisma } = createFixture();

    await expect(service.toggleProject('user-1', 'project-1')).resolves.toEqual({ favorited: true });
    expect(prisma.favorite.create).toHaveBeenCalledWith({
      data: { userId: 'user-1', type: FavoriteType.PROJECT, projectId: 'project-1' },
    });
  });

  it('removes an existing project favorite', async () => {
    const { service, prisma } = createFixture();
    prisma.favorite.findUnique.mockResolvedValue({ id: 'fav-1' });

    await expect(service.toggleProject('user-1', 'project-1')).resolves.toEqual({ favorited: false });
    expect(prisma.favorite.delete).toHaveBeenCalledWith({ where: { id: 'fav-1' } });
  });

  it('rejects toggling a project that does not exist', async () => {
    const { service, prisma } = createFixture();
    prisma.project.findUnique.mockResolvedValue(null);

    await expect(service.toggleProject('user-1', 'missing')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.favorite.create).not.toHaveBeenCalled();
  });

  it('rejects toggling a workspace that does not exist', async () => {
    const { service, prisma } = createFixture();
    prisma.workspace.findUnique.mockResolvedValue(null);

    await expect(service.toggleWorkspace('user-1', 'missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('creates a workspace favorite when it does not exist', async () => {
    const { service, prisma } = createFixture();

    await expect(service.toggleWorkspace('user-1', 'workspace-1')).resolves.toEqual({ favorited: true });
    expect(prisma.favorite.create).toHaveBeenCalledWith({
      data: { userId: 'user-1', type: FavoriteType.WORKSPACE, workspaceId: 'workspace-1' },
    });
  });

  it('returns project and workspace favorites', async () => {
    const { service, prisma } = createFixture();
    prisma.favorite.findMany
      .mockResolvedValueOnce([{ project: { id: 'p1' } }])
      .mockResolvedValueOnce([{ workspace: { id: 'w1' } }]);

    await expect(service.getUserFavorites('user-1')).resolves.toEqual({
      projects: [{ id: 'p1' }],
      workspaces: [{ id: 'w1' }],
    });
  });

  it('reports whether a project is favorited', async () => {
    const { service, prisma } = createFixture();

    await expect(service.isProjectFavorited('user-1', 'project-1')).resolves.toBe(false);
    prisma.favorite.findUnique.mockResolvedValue({ id: 'fav-1' });
    await expect(service.isProjectFavorited('user-1', 'project-1')).resolves.toBe(true);
  });
});
