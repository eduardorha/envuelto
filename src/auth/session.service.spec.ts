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
