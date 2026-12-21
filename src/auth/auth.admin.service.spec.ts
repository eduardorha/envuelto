import { BadRequestException } from '@nestjs/common';
import { AuthAdminService } from './auth.admin.service';

function createService() {
  const prisma = {
    user: { findUnique: jest.fn() },
    $transaction: jest.fn(),
  };
  const config = {
    getOrThrow: (key: string) => {
      if (key === 'app.publicBaseUrl') return '';
      if (key === 'app.nodeEnv') return 'test';
      return undefined;
    },
  };
  const i18n = { translate: (_lang: string, key: string) => key };
  const service = new AuthAdminService(
    prisma as never,
    {} as never,
    {} as never,
    i18n as never,
    config as never,
  );
  return { service, prisma };
}

describe('AuthAdminService invitation password policy', () => {
  it('rejects weak invitation passwords before touching the database', async () => {
    const { service, prisma } = createService();

    await expect(
      service.acceptInvitation({ token: 'token', password: 'weak', confirmPassword: 'weak' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('rejects mismatched passwords', async () => {
    const { service } = createService();

    await expect(
      service.acceptInvitation({
        token: 'token',
        password: 'StrongPass123!',
        confirmPassword: 'StrongPass123?',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
