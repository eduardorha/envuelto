import type { ConfigService } from '@nestjs/config';
import { Prisma } from '../prisma/client';
import { SessionService } from './session.service';

describe('SessionService flash messages', () => {
  it('stores a bounded flash message in the session', async () => {
    const update = jest.fn().mockResolvedValue({});
    const service = new SessionService(
      { session: { update } } as never,
      { getOrThrow: () => 7 } as unknown as ConfigService,
    );

    await service.setFlash('session-1', 'Saved', 'success');

    expect(update).toHaveBeenCalledWith({
      where: { id: 'session-1' },
      data: { flash: { type: 'success', message: 'Saved' } },
    });
  });

  it('consumes a valid flash message and clears it', async () => {
    const update = jest.fn().mockResolvedValue({});
    const findUnique = jest.fn().mockResolvedValue({ flash: { type: 'error', message: 'Failed' } });
    const service = new SessionService(
      { session: { findUnique, update } } as never,
      { getOrThrow: () => 7 } as unknown as ConfigService,
    );

    await expect(service.consumeFlash('session-1')).resolves.toEqual({ type: 'error', message: 'Failed' });
    expect(findUnique).toHaveBeenCalledWith({ where: { id: 'session-1' }, select: { flash: true } });
    expect(update).toHaveBeenCalledWith({ where: { id: 'session-1' }, data: { flash: Prisma.DbNull } });
  });

  it('does not clear a session without a flash message', async () => {
    const update = jest.fn();
    const service = new SessionService(
      { session: { findUnique: jest.fn().mockResolvedValue({ flash: null }), update } } as never,
      { getOrThrow: () => 7 } as unknown as ConfigService,
    );

    await expect(service.consumeFlash('session-1')).resolves.toBeUndefined();
    expect(update).not.toHaveBeenCalled();
  });
});

describe('SessionService lifecycle', () => {
  const user = {
    id: 'user-1',
    email: 'u@example.com',
    role: 'EDITOR',
    isActive: true,
    languagePreference: 'en',
    mfaEnabled: false,
  };

  function createSessionFixture(session: Record<string, any> | null) {
    const prisma = {
      session: {
        findUnique: jest.fn().mockResolvedValue(session),
        update: jest.fn().mockResolvedValue({}),
        delete: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest.fn().mockResolvedValue([{ id: 'session-1' }]),
      },
    };
    const service = new SessionService(
      prisma as never,
      { getOrThrow: () => 7 } as unknown as ConfigService,
    );
    return { service, prisma };
  }

  const activeSession = () => ({
    id: 'session-1',
    expiresAt: new Date(Date.now() + 60_000),
    lastAccessAt: new Date(Date.now() - 2 * 60 * 1000),
    authMethod: 'local',
    user,
  });

  it('resolves an active session and refreshes a stale lastAccessAt', async () => {
    const { service, prisma } = createSessionFixture(activeSession());

    const result = await service.resolve('token');

    expect(result).toEqual(expect.objectContaining({
      id: 'session-1',
      user: expect.objectContaining({ id: 'user-1', authMethod: 'local' }),
    }));
    expect(prisma.session.update).toHaveBeenCalledWith({
      where: { id: 'session-1' },
      data: { lastAccessAt: expect.any(Date) },
    });
  });

  it('does not write when lastAccessAt is recent', async () => {
    const { service, prisma } = createSessionFixture({
      ...activeSession(),
      lastAccessAt: new Date(),
    });

    await service.resolve('token');

    expect(prisma.session.update).not.toHaveBeenCalled();
  });

  it('maps SSO sessions to the sso auth method', async () => {
    const { service } = createSessionFixture({ ...activeSession(), authMethod: 'sso' });

    const result = await service.resolve('token');

    expect(result?.user.authMethod).toBe('sso');
  });

  it('deletes and rejects expired sessions', async () => {
    const { service, prisma } = createSessionFixture({
      ...activeSession(),
      expiresAt: new Date(Date.now() - 1_000),
    });

    await expect(service.resolve('token')).resolves.toBeNull();
    expect(prisma.session.delete).toHaveBeenCalledWith({ where: { id: 'session-1' } });
  });

  it('deletes and rejects sessions of inactive users', async () => {
    const { service, prisma } = createSessionFixture({
      ...activeSession(),
      user: { ...user, isActive: false },
    });

    await expect(service.resolve('token')).resolves.toBeNull();
    expect(prisma.session.delete).toHaveBeenCalled();
  });

  it('deletes and rejects sessions idle beyond the TTL', async () => {
    const { service, prisma } = createSessionFixture({
      ...activeSession(),
      lastAccessAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
    });

    await expect(service.resolve('token')).resolves.toBeNull();
    expect(prisma.session.delete).toHaveBeenCalled();
  });

  it('rejects unknown tokens without touching the database', async () => {
    const { service, prisma } = createSessionFixture(null);

    await expect(service.resolve('unknown')).resolves.toBeNull();
    expect(prisma.session.delete).not.toHaveBeenCalled();
  });

  it('revokes all sessions except the current one', async () => {
    const { service, prisma } = createSessionFixture(activeSession());

    await service.revokeAllExcept('user-1', 'session-1');

    expect(prisma.session.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', id: { not: 'session-1' } },
    });
  });

  it('revokes a single session scoped to the user', async () => {
    const { service, prisma } = createSessionFixture(activeSession());

    await service.revokeSessionById('user-1', 'session-2');

    expect(prisma.session.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', id: 'session-2' },
    });
  });

  it('lists the sessions of a user', async () => {
    const { service, prisma } = createSessionFixture(activeSession());

    await expect(service.listSessions('user-1')).resolves.toEqual([{ id: 'session-1' }]);
    expect(prisma.session.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-1' }, orderBy: { lastAccessAt: 'desc' } }),
    );
  });
});
