import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '../prisma/client';
import { createPrismaClient } from '../prisma/create-client';
import type { ConfigService } from '@nestjs/config';
import argon2 from 'argon2';
import { authenticator } from 'otplib';
import { CryptoService } from '../security/crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import { MfaService } from './mfa.service';

jest.setTimeout(60_000);

const KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const PASSWORD = 'MfaTestPass123!';

describe('MfaService', () => {
  let root: string;
  let client: PrismaClient;
  let service: MfaService;
  let audit: { recordAuthEvent: jest.Mock };
  let counter = 0;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'envuelto-mfa-test-'));
    const databasePath = join(root, 'mfa.db');
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: `file:${databasePath}` },
      stdio: 'pipe',
    });
    client = createPrismaClient(`file:${databasePath}`);

    const values: Record<string, number> = {
      'app.mfaChallengeTtlMinutes': 10,
      'app.mfaPendingTtlMinutes': 15,
      'app.mfaMaxAttempts': 5,
    };
    audit = { recordAuthEvent: jest.fn().mockResolvedValue(undefined) };
    service = new MfaService(
      client as unknown as PrismaService,
      new CryptoService({ getOrThrow: () => KEY } as unknown as ConfigService),
      audit as never,
      { getOrThrow: (key: string) => values[key] } as unknown as ConfigService,
    );
  });

  afterAll(async () => {
    await client.$disconnect().catch(() => undefined);
    if (root) rmSync(root, { recursive: true, force: true });
  });

  async function createUser() {
    counter += 1;
    const email = `mfa-${counter}@example.com`;
    const user = await client.user.create({
      data: {
        email,
        passwordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id }),
        role: 'EDITOR',
      },
    });
    return { id: user.id, email };
  }

  async function enroll(user: { id: string; email: string }) {
    const enrollment = await service.beginEnrollment(user.id, user.email);
    const code = authenticator.generate(enrollment.secret);
    const recoveryCodes = await service.confirmEnrollment(user.id, user.email, code);
    return { enrollment, recoveryCodes };
  }

  it('enrolls a user, encrypts the secret and returns one-time recovery codes', async () => {
    const user = await createUser();
    const { enrollment, recoveryCodes } = await enroll(user);

    expect(enrollment.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(recoveryCodes).toHaveLength(10);

    const stored = await client.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { mfaEnabled: true, mfaSecretEncrypted: true, mfaPendingSecretEncrypted: true },
    });
    expect(stored.mfaEnabled).toBe(true);
    expect(stored.mfaSecretEncrypted).not.toContain(enrollment.secret);
    expect(stored.mfaPendingSecretEncrypted).toBeNull();
    expect(await client.mfaRecoveryCode.count({ where: { userId: user.id, usedAt: null } })).toBe(10);

    const totp = await service.verifyForUser(user.id, authenticator.generate(enrollment.secret));
    expect(totp).toEqual({ valid: true, method: 'totp' });

    const recovery = await service.verifyForUser(user.id, recoveryCodes[0]);
    expect(recovery).toEqual({ valid: true, method: 'recovery' });

    const reused = await service.verifyForUser(user.id, recoveryCodes[0]);
    expect(reused.valid).toBe(false);
  });

  it('rejects wrong codes and supports disabling with password + code', async () => {
    const user = await createUser();
    const { enrollment } = await enroll(user);

    await expect(service.verifyForUser(user.id, '000000')).resolves.toEqual({
      valid: false,
      method: 'none',
    });

    await expect(service.disable(user.id, 'wrong-password', '000000')).rejects.toThrow(
      'contraseña actual',
    );
    await service.disable(user.id, PASSWORD, authenticator.generate(enrollment.secret));

    const stored = await client.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { mfaEnabled: true, mfaSecretEncrypted: true },
    });
    expect(stored.mfaEnabled).toBe(false);
    expect(stored.mfaSecretEncrypted).toBeNull();
    await expect(service.verifyForUser(user.id, 'anything')).resolves.toEqual({
      valid: true,
      method: 'none',
    });
  });

  it('regenerates recovery codes and invalidates the old ones', async () => {
    const user = await createUser();
    const { enrollment, recoveryCodes } = await enroll(user);

    const regenerated = await service.regenerateRecoveryCodes(
      user.id,
      PASSWORD,
      authenticator.generate(enrollment.secret),
    );
    expect(regenerated).toHaveLength(10);
    expect(regenerated).not.toEqual(recoveryCodes);

    await expect(service.verifyForUser(user.id, recoveryCodes[0])).resolves.toMatchObject({
      valid: false,
    });
    await expect(service.verifyForUser(user.id, regenerated[0])).resolves.toMatchObject({
      valid: true,
      method: 'recovery',
    });
  });

  it('creates a login challenge, expires it and locks after max attempts', async () => {
    const user = await createUser();
    const challenge = await service.createChallenge(user.id, user.email);
    await expect(service.resolveChallenge(challenge.token)).resolves.toMatchObject({
      userId: user.id,
      email: user.email,
    });

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await expect(service.registerChallengeFailure((await service.resolveChallenge(challenge.token))!.id)).resolves.toEqual({
        attempts: attempt,
        locked: false,
      });
    }
    const final = await service.registerChallengeFailure((await service.resolveChallenge(challenge.token))!.id);
    expect(final).toEqual({ attempts: 5, locked: true });
    await expect(service.resolveChallenge(challenge.token)).resolves.toBeNull();
  });

  it('does not allow starting enrollment twice when MFA is already active', async () => {
    const user = await createUser();
    await enroll(user);
    await expect(service.beginEnrollment(user.id, user.email)).rejects.toThrow('ya está activado');
  });
});
