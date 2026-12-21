import { BadRequestException, NotFoundException } from '@nestjs/common';
import argon2 from 'argon2';
import { ProfileService } from './profile.service';

const CURRENT_PASSWORD = 'CurrentPass123!';

async function createFixture(options: { user?: Record<string, any> | null } = {}) {
  const passwordHash = await argon2.hash(CURRENT_PASSWORD, { type: argon2.argon2id });
  const defaultUser = {
    id: 'user-1',
    email: 'user@example.com',
    firstName: null,
    lastName: null,
    role: 'EDITOR',
    languagePreference: 'en',
    isActive: true,
    mfaEnabled: false,
    mfaEnabledAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    passwordHash,
  };
  const prisma: Record<string, any> = {
    user: {
      findUnique: jest.fn().mockResolvedValue(options.user === undefined ? defaultUser : options.user),
      update: jest.fn().mockResolvedValue(undefined),
    },
    mfaRecoveryCode: { count: jest.fn().mockResolvedValue(4) },
    session: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
  };
  prisma.$transaction = jest.fn(async (callback: (client: typeof prisma) => Promise<unknown>) =>
    callback(prisma),
  );
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const mfa = { verifyForUser: jest.fn().mockResolvedValue({ valid: true, method: 'totp' }) };
  return { service: new ProfileService(prisma as never, audit as never, mfa as never), prisma, audit, mfa };
}

describe('ProfileService', () => {
  it('returns the profile with remaining recovery codes', async () => {
    const { service, prisma } = await createFixture();
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1', email: 'u@example.com', role: 'ADMIN', isActive: true, mfaEnabled: true,
      mfaEnabledAt: new Date(), languagePreference: 'en', createdAt: new Date(), updatedAt: new Date(),
    });

    const profile = await service.getProfile('user-1');

    expect(profile.mfaRecoveryCodesRemaining).toBe(4);
  });

  it('throws when the profile does not exist', async () => {
    const { service } = await createFixture({ user: null });

    await expect(service.getProfile('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('validates and audits language changes', async () => {
    const { service, prisma, audit } = await createFixture();

    await expect(service.updateLanguage('user-1', 'es')).resolves.toBe('es');
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'user-1' }, data: { languagePreference: 'es' } });
    expect(audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'LANGUAGE_UPDATED' }));

    await expect(service.updateLanguage('user-1', 'fr' as never)).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('changePassword', () => {
    it('rejects an invalid current password', async () => {
      const { service } = await createFixture();

      await expect(
        service.changePassword('user-1', 'WrongPass123!', 'NewPass123!x', 'NewPass123!x', 'session-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('requires a valid MFA code when MFA is enabled', async () => {
      const { service, prisma, mfa } = await createFixture();
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1', passwordHash: await argon2.hash(CURRENT_PASSWORD), isActive: true, mfaEnabled: true,
      });
      mfa.verifyForUser.mockResolvedValue({ valid: false, method: 'none' });

      await expect(
        service.changePassword('user-1', CURRENT_PASSWORD, 'NewPass123!x', 'NewPass123!x', 'session-1', '000000'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects mismatched confirmation and weak passwords', async () => {
      const { service } = await createFixture();

      await expect(
        service.changePassword('user-1', CURRENT_PASSWORD, 'NewPass123!x', 'OtherPass123!x', 'session-1'),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        service.changePassword('user-1', CURRENT_PASSWORD, 'weak', 'weak', 'session-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects reusing the current password', async () => {
      const { service } = await createFixture();

      await expect(
        service.changePassword('user-1', CURRENT_PASSWORD, CURRENT_PASSWORD, CURRENT_PASSWORD, 'session-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('updates the hash, keeps the current session and revokes the rest', async () => {
      const { service, prisma, audit } = await createFixture();

      await service.changePassword('user-1', CURRENT_PASSWORD, 'NewPass123!x', 'NewPass123!x', 'session-1');

      expect(prisma.session.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'user-1', id: { not: 'session-1' } },
      });
      expect(audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'PASSWORD_CHANGED' }));
    });
  });
});
