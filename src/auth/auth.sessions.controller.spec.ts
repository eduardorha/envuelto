import type { I18nService } from '../i18n/i18n.service';
import { AuthSessionsController } from './auth.sessions.controller';
import type { SessionService } from './session.service';

/**
 * Mocks tipados en el límite: `as unknown as T` verifica que el mock encaja con
 * la firma real del constructor. Si la dependencia cambia de tipo, TypeScript
 * falla aquí (a diferencia de `as never`, que desactiva toda comprobación).
 */
function createController() {
  const sessions = {
    listSessions: jest.fn().mockResolvedValue([
      { id: 'session-1', authMethod: 'local' },
      { id: 'session-2', authMethod: 'sso' },
    ]),
    revokeAllExcept: jest.fn().mockResolvedValue(undefined),
    revokeSessionById: jest.fn().mockResolvedValue(undefined),
  };
  const i18n = { translate: jest.fn((_lang: string, key: string) => key) };
  const controller = new AuthSessionsController(
    sessions as unknown as SessionService,
    i18n as unknown as I18nService,
  );
  return { controller, sessions };
}

function request(overrides: Record<string, unknown> = {}) {
  return { user: { id: 'user-1' }, sessionId: 'session-1', lang: 'en', ...overrides } as never;
}

function response() {
  return { redirect: jest.fn(), clearCookie: jest.fn() } as never;
}

describe('AuthSessionsController', () => {
  it('lists the active sessions without dead flags', async () => {
    const { controller } = createController();

    const data = await controller.list(request());

    expect((data as { sessions: unknown[] }).sessions).toEqual([
      { id: 'session-1', authMethod: 'local' },
      { id: 'session-2', authMethod: 'sso' },
    ]);
    expect((data as { currentSessionId: string }).currentSessionId).toBe('session-1');
  });

  it('keeps the current session alive when revoking all others', async () => {
    const { controller, sessions } = createController();
    const res = response();

    await controller.revokeAll(request(), res);

    expect(sessions.revokeAllExcept).toHaveBeenCalledWith('user-1', 'session-1');
    // Nunca debe borrar la cookie de la sesión actual: la acción la conserva.
    expect((res as unknown as { clearCookie: jest.Mock }).clearCookie).not.toHaveBeenCalled();
    expect((res as unknown as { redirect: jest.Mock }).redirect).toHaveBeenCalledWith('/auth/sessions?revoked=1');
  });

  it('revokes one session scoped to the current user', async () => {
    const { controller, sessions } = createController();
    const res = response();

    await controller.revokeOne('session-2', request(), res);

    expect(sessions.revokeSessionById).toHaveBeenCalledWith('user-1', 'session-2');
    expect((res as unknown as { redirect: jest.Mock }).redirect).toHaveBeenCalledWith('/auth/sessions?revoked=1');
  });
});
