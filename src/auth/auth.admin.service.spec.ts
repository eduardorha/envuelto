import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AuthAdminService } from './auth.admin.service';
import { AuthInvitationsService } from './auth-invitations.service';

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
  const invitations = new AuthInvitationsService(
    prisma as never,
    { record: jest.fn().mockResolvedValue(undefined) } as never,
    {} as never,
    i18n as never,
    config as never,
  );
  const service = new AuthAdminService(
    prisma as never,
    {} as never,
    i18n as never,
    invitations as never,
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

function createAdminFixture(user: { id: string; role: 'ADMIN' | 'EDITOR'; isActive: boolean; email?: string }) {
  const prisma: Record<string, any> = {
    user: {
      findUnique: jest.fn().mockResolvedValue({ email: 'user@example.com', ...user }),
      count: jest.fn().mockResolvedValue(1),
      update: jest.fn().mockResolvedValue(user),
    },
    session: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
    mfaRecoveryCode: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
    mfaChallenge: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
    externalIdentity: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
    favorite: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
    projectMember: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
    authEvent: { deleteMany: jest.fn().mockResolvedValue({ count: 3 }) },
    auditLog: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
  };
  prisma.$transaction = jest.fn(async (callback: (client: typeof prisma) => Promise<unknown>) =>
    callback(prisma),
  );
  const config = {
    getOrThrow: (key: string) => (key === 'app.publicBaseUrl' ? '' : 'test'),
  };
  const i18n = { translate: (_lang: string, key: string) => key };
  const service = new AuthAdminService(
    prisma as never,
    { record: jest.fn().mockResolvedValue(undefined) } as never,
    i18n as never,
    {} as never,
  );
  return { service, prisma };
}

describe('AuthAdminService role and status changes', () => {
  it('revokes every session when the role changes', async () => {
    const { service, prisma } = createAdminFixture({ id: 'user-1', role: 'EDITOR', isActive: true });

    await service.updateRole('user-1', 'ADMIN', 'admin-1');

    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'user-1' }, data: { role: 'ADMIN' } });
    expect(prisma.session.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
  });

  it('refuses to demote the last active administrator', async () => {
    const { service, prisma } = createAdminFixture({ id: 'admin-1', role: 'ADMIN', isActive: true });
    prisma.user.count.mockResolvedValue(0);

    await expect(service.updateRole('admin-1', 'EDITOR', 'admin-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('revokes sessions when a user is deactivated', async () => {
    const { service, prisma } = createAdminFixture({ id: 'user-1', role: 'EDITOR', isActive: true });

    await expect(service.toggleActive('user-1', 'admin-1')).resolves.toBe(false);

    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'user-1' }, data: { isActive: false } });
    expect(prisma.session.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
  });

  it('does not revoke sessions when a user is reactivated', async () => {
    const { service, prisma } = createAdminFixture({ id: 'user-1', role: 'EDITOR', isActive: false });

    await service.toggleActive('user-1', 'admin-1');

    expect(prisma.session.deleteMany).not.toHaveBeenCalled();
  });

  it('prevents deactivating your own account', async () => {
    const { service } = createAdminFixture({ id: 'admin-1', role: 'ADMIN', isActive: true });

    await expect(service.toggleActive('admin-1', 'admin-1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('prevents deactivating the last active administrator', async () => {
    const { service, prisma } = createAdminFixture({ id: 'admin-1', role: 'ADMIN', isActive: true });
    prisma.user.count.mockResolvedValue(0);

    await expect(service.toggleActive('admin-1', 'admin-2')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('AuthAdminService user deletion (suppression)', () => {
  it('prevents deleting your own account', async () => {
    const { service } = createAdminFixture({ id: 'admin-1', role: 'ADMIN', isActive: true });

    await expect(service.deleteUser('admin-1', 'admin-1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('prevents deleting the last active administrator', async () => {
    const { service, prisma } = createAdminFixture({ id: 'admin-1', role: 'ADMIN', isActive: true });
    prisma.user.count.mockResolvedValue(0);

    await expect(service.deleteUser('admin-1', 'admin-2')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects unknown or already deleted users', async () => {
    const { service, prisma } = createAdminFixture({ id: 'user-1', role: 'EDITOR', isActive: true });

    prisma.user.findUnique.mockResolvedValue(null);
    await expect(service.deleteUser('missing', 'admin-1')).rejects.toBeInstanceOf(NotFoundException);

    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'deleted-user-1@anonymized.invalid',
      role: 'EDITOR',
      isActive: false,
    });
    await expect(service.deleteUser('user-1', 'admin-1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('anonymizes the account and removes personal data', async () => {
    const { service, prisma } = createAdminFixture({ id: 'user-1', role: 'EDITOR', isActive: true });

    await service.deleteUser('user-1', 'admin-1');

    expect(prisma.session.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
    expect(prisma.mfaRecoveryCode.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
    expect(prisma.mfaChallenge.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
    expect(prisma.externalIdentity.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
    expect(prisma.favorite.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
    expect(prisma.projectMember.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
    expect(prisma.authEvent.deleteMany).toHaveBeenCalledWith({
      where: { OR: [{ userId: 'user-1' }, { email: 'user@example.com' }] },
    });
    expect(prisma.auditLog.updateMany).toHaveBeenCalledWith({
      where: { actorUserId: 'user-1' },
      data: { ipAddress: null, userAgent: null },
    });

    const update = prisma.user.update.mock.calls[0][0];
    expect(update.data.email).toBe('deleted-user-1@anonymized.invalid');
    expect(update.data.isActive).toBe(false);
    expect(update.data.mfaEnabled).toBe(false);
    expect(update.data.firstName).toBeNull();
    expect(update.data.lastName).toBeNull();
    expect(update.data.passwordHash).toMatch(/^\$argon2id\$/);
  });
});
