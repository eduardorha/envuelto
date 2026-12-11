import { AuthEventResult, AuthEventType } from '../prisma/client';
import type { ConfigService } from '@nestjs/config';
import { AuthEventService } from './auth-event.service';

const WINDOW_MS = 15 * 60 * 1000;

function createService(options: { failures?: number; lastFailureAt?: Date } = {}) {
  const count = jest.fn().mockResolvedValue(options.failures ?? 0);
  const findFirst = jest
    .fn()
    .mockResolvedValue(options.lastFailureAt ? { createdAt: options.lastFailureAt } : null);
  const recordAuthEvent = jest.fn().mockResolvedValue(undefined);

  const config = {
    getOrThrow: (key: string) => {
      if (key === 'app.loginMaxFailures') return 5;
      if (key === 'app.loginFailureWindowMs') return WINDOW_MS;
      throw new Error(`Unexpected config key: ${key}`);
    },
  } as unknown as ConfigService;

  const service = new AuthEventService(
    { authEvent: { count, findFirst } } as never,
    { recordAuthEvent } as never,
    config,
  );

  return { service, count, findFirst, recordAuthEvent };
}

describe('AuthEventService', () => {
  const now = new Date('2026-01-01T12:00:00.000Z');

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(now);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('does not lock below the failure threshold', async () => {
    const { service } = createService({ failures: 4, lastFailureAt: now });

    await expect(service.lockState('Admin@Example.com', '10.0.0.1')).resolves.toEqual({
      locked: false,
      retryAfterSeconds: 0,
      failures: 4,
    });
  });

  it('applies progressive backoff based on the number of failures', async () => {
    const first = createService({ failures: 5, lastFailureAt: now });
    await expect(first.service.lockState('admin@example.com', '10.0.0.1')).resolves.toEqual({
      locked: true,
      retryAfterSeconds: 60,
      failures: 5,
    });

    const second = createService({ failures: 10, lastFailureAt: now });
    await expect(second.service.lockState('admin@example.com', '10.0.0.1')).resolves.toEqual({
      locked: true,
      retryAfterSeconds: 300,
      failures: 10,
    });

    const third = createService({ failures: 15, lastFailureAt: now });
    await expect(third.service.lockState('admin@example.com', '10.0.0.1')).resolves.toEqual({
      locked: true,
      retryAfterSeconds: 900,
      failures: 15,
    });
  });

  it('unlocks when the backoff has elapsed without clearing the audit trail', async () => {
    const lastFailureAt = new Date(now.getTime() - 61_000);
    const { service } = createService({ failures: 5, lastFailureAt });

    await expect(service.lockState('admin@example.com', '10.0.0.1')).resolves.toEqual({
      locked: false,
      retryAfterSeconds: 0,
      failures: 5,
    });
  });

  it('scopes attempts by normalized email and IP address', async () => {
    const { service, count, findFirst } = createService({ failures: 0 });

    await service.lockState('  ADMIN@Example.com ', '10.0.0.1');

    const expectedWhere = {
      type: AuthEventType.LOGIN_FAILED,
      email: 'admin@example.com',
      ipAddress: '10.0.0.1',
      createdAt: { gte: new Date(now.getTime() - WINDOW_MS) },
    };
    expect(count).toHaveBeenCalledWith({ where: expectedWhere });
    expect(findFirst).toHaveBeenCalledWith({
      where: expectedWhere,
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
  });

  it('records failed and successful login events without storing passwords', async () => {
    const { service, recordAuthEvent } = createService({ failures: 1, lastFailureAt: now });

    await service.registerFailure({
      email: ' ADMIN@Example.com ',
      ipAddress: '10.0.0.1',
      userAgent: 'jest',
    });
    await service.registerSuccess('user-1', {
      email: 'admin@example.com',
      ipAddress: '10.0.0.1',
      userAgent: 'jest',
    });
    await service.registerLogout('user-1', {
      email: 'admin@example.com',
      ipAddress: '10.0.0.1',
    });

    expect(recordAuthEvent).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        type: AuthEventType.LOGIN_FAILED,
        result: AuthEventResult.FAILURE,
        email: 'admin@example.com',
        ipAddress: '10.0.0.1',
        userAgent: 'jest',
        reason: 'invalid_credentials',
      }),
    );
    expect(recordAuthEvent).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({
        type: AuthEventType.LOGIN_SUCCEEDED,
        result: AuthEventResult.SUCCESS,
        userId: 'user-1',
        email: 'admin@example.com',
      }),
    );
    expect(recordAuthEvent).toHaveBeenNthCalledWith(
      3,
      expect.anything(),
      expect.objectContaining({
        type: AuthEventType.LOGOUT,
        result: AuthEventResult.SUCCESS,
        userId: 'user-1',
      }),
    );
    for (const call of recordAuthEvent.mock.calls) {
      expect(JSON.stringify(call)).not.toContain('password');
    }
  });
});
