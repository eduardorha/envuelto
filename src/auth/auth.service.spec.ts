import argon2 from 'argon2';
import { AuthService } from './auth.service';

const USER = {
  id: 'user-1',
  email: 'admin@example.com',
  passwordHash: '',
  role: 'ADMIN' as const,
  isActive: true,
};

function createService(user: typeof USER | null) {
  const findUnique = jest.fn().mockResolvedValue(user);
  const service = new AuthService(
    { user: { findUnique } } as never,
    {} as never,
  );
  return { service, findUnique };
}

describe('AuthService.validateCredentials', () => {
  beforeAll(async () => {
    USER.passwordHash = await argon2.hash('CorrectPass123!', { type: argon2.argon2id });
  });

  it('returns the user for valid credentials', async () => {
    const { service, findUnique } = createService(USER);

    await expect(service.validateCredentials(' ADMIN@Example.com ', 'CorrectPass123!')).resolves.toEqual({
      id: 'user-1',
      email: 'admin@example.com',
      role: 'ADMIN',
      isActive: true,
    });
    expect(findUnique).toHaveBeenCalledWith({ where: { email: 'admin@example.com' } });
  });

  it('rejects a wrong password', async () => {
    const { service } = createService(USER);
    await expect(service.validateCredentials('admin@example.com', 'wrong')).resolves.toBeNull();
  });

  it('rejects an inactive user even with the right password', async () => {
    const { service } = createService({ ...USER, isActive: false });
    await expect(service.validateCredentials('admin@example.com', 'CorrectPass123!')).resolves.toBeNull();
  });

  it('returns null for an unknown email without throwing', async () => {
    const { service } = createService(null);
    await expect(service.validateCredentials('missing@example.com', 'CorrectPass123!')).resolves.toBeNull();
  });
});
