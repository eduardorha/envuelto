import { UserRole } from '../prisma/client';
import { DashboardService } from './dashboard.service';

function createFixture() {
  const prisma = {
    auditLog: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const favorites = {
    getUserFavorites: jest.fn().mockResolvedValue({ projects: [], workspaces: [] }),
  };
  const authEvents = {
    authFailureSpike: jest.fn().mockResolvedValue({ spikeDetected: false, totalFailures: 0 }),
  };
  const service = new DashboardService(prisma as never, favorites as never, authEvents as never);
  return { service, prisma, favorites, authEvents };
}

describe('DashboardService', () => {
  it('delegates favorites to the favorites service', async () => {
    const { service, favorites } = createFixture();

    await service.getUserFavorites('user-1');

    expect(favorites.getUserFavorites).toHaveBeenCalledWith('user-1');
  });

  it('does not filter the audit log for administrators', async () => {
    const { service, prisma } = createFixture();

    await service.getRecentAuditLogs(10, { id: 'admin-1', role: UserRole.ADMIN });

    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: {}, take: 10 }),
    );
  });

  it('hides protected environments and system events from editors', async () => {
    const { service, prisma } = createFixture();

    await service.getRecentAuditLogs(10, { id: 'editor-1', role: UserRole.EDITOR });

    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          projectId: { not: null },
          OR: [{ environmentId: null }, { environment: { isProtected: false } }],
        },
      }),
    );
  });

  it('only exposes the auth failure spike to administrators', async () => {
    const { service, authEvents } = createFixture();

    await expect(
      service.getAuthFailureSpike({ id: 'editor-1', role: UserRole.EDITOR }),
    ).resolves.toEqual(expect.objectContaining({ spikeDetected: false }));
    expect(authEvents.authFailureSpike).not.toHaveBeenCalled();

    await service.getAuthFailureSpike({ id: 'admin-1', role: UserRole.ADMIN });
    expect(authEvents.authFailureSpike).toHaveBeenCalled();
  });
});
