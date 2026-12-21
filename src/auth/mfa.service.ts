import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthEventResult, AuthEventType, UserRole } from '../prisma/client';
import argon2 from 'argon2';
import QRCode from 'qrcode';
import { authenticator } from 'otplib';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { CryptoService } from '../security/crypto.service';
import { PrismaService } from '../prisma/prisma.service';

export type MfaMethod = 'totp' | 'recovery' | 'none';

export interface MfaEnrollment {
  secret: string;
  otpauthUrl: string;
  qrDataUrl: string;
}

export interface MfaVerification {
  valid: boolean;
  method: MfaMethod;
}

export interface MfaChallengeToken {
  token: string;
  expiresAt: Date;
}

export interface MfaChallengeInfo {
  id: string;
  userId: string;
  email: string;
  role: UserRole;
  attempts: number;
}

const MFA_ISSUER = 'ENVuelto';
const RECOVERY_CODE_COUNT = 10;

@Injectable()
export class MfaService implements OnModuleInit {
  readonly challengeTtlMs: number;
  readonly maxAttempts: number;
  private readonly pendingTtlMs: number;
  private readonly recoveryPepper: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    configService: ConfigService,
  ) {
    this.challengeTtlMs =
      configService.getOrThrow<number>('app.mfaChallengeTtlMinutes') * 60_000;
    this.pendingTtlMs = configService.getOrThrow<number>('app.mfaPendingTtlMinutes') * 60_000;
    this.maxAttempts = configService.getOrThrow<number>('app.mfaMaxAttempts');
    this.recoveryPepper = readConfigValue(configService, 'app.mfaRecoveryPepper');
    authenticator.options = { window: 1 };
  }

  async onModuleInit(): Promise<void> {
    const pendingCutoff = new Date(Date.now() - this.pendingTtlMs);
    await Promise.all([
      this.prisma.mfaChallenge
        .deleteMany({ where: { expiresAt: { lt: new Date() } } })
        .catch(() => undefined),
      this.prisma.user
        .updateMany({
          where: {
            mfaPendingSecretEncrypted: { not: null },
            mfaPendingCreatedAt: { lt: pendingCutoff },
          },
          data: { mfaPendingSecretEncrypted: null, mfaPendingCreatedAt: null },
        })
        .catch(() => undefined),
    ]);
  }

  async beginEnrollment(userId: string, email: string): Promise<MfaEnrollment> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { mfaEnabled: true },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    if (user.mfaEnabled) {
      throw new BadRequestException('MFA ya está activado. Desactívalo antes de configurarlo de nuevo.');
    }

    const secret = authenticator.generateSecret();
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        mfaPendingSecretEncrypted: this.crypto.encrypt(secret),
        mfaPendingCreatedAt: new Date(),
      },
    });

    return this.enrollmentFor(email, secret);
  }

  async getPendingEnrollment(userId: string, email: string): Promise<MfaEnrollment> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        mfaEnabled: true,
        mfaPendingSecretEncrypted: true,
        mfaPendingCreatedAt: true,
      },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    if (user.mfaEnabled) {
      throw new BadRequestException('MFA ya está activado.');
    }
    if (!user.mfaPendingSecretEncrypted || !user.mfaPendingCreatedAt) {
      throw new BadRequestException('No hay una configuración MFA pendiente.');
    }
    if (Date.now() - user.mfaPendingCreatedAt.getTime() > this.pendingTtlMs) {
      await this.clearPendingEnrollment(userId);
      throw new BadRequestException('La configuración MFA expiró. Inicia el proceso de nuevo.');
    }

    return this.enrollmentFor(email, this.crypto.decrypt(user.mfaPendingSecretEncrypted));
  }

  async confirmEnrollment(userId: string, email: string, code: string): Promise<string[]> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        mfaEnabled: true,
        mfaPendingSecretEncrypted: true,
        mfaPendingCreatedAt: true,
      },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    if (user.mfaEnabled) throw new BadRequestException('MFA ya está activado.');
    if (!user.mfaPendingSecretEncrypted || !user.mfaPendingCreatedAt) {
      throw new BadRequestException('No hay una configuración MFA pendiente.');
    }
    if (Date.now() - user.mfaPendingCreatedAt.getTime() > this.pendingTtlMs) {
      await this.clearPendingEnrollment(userId);
      throw new BadRequestException('La configuración MFA expiró. Inicia el proceso de nuevo.');
    }

    const secret = this.crypto.decrypt(user.mfaPendingSecretEncrypted);
    if (!this.verifyTotp(secret, code)) {
      await this.recordEvent(userId, email, AuthEventType.MFA_FAILED, AuthEventResult.FAILURE, 'invalid_totp');
      throw new BadRequestException('El código de verificación no es válido.');
    }

    const recoveryCodes = this.generateRecoveryCodes();
    const salts = recoveryCodes.map(() => randomBytes(16).toString('hex'));
    const hashes = recoveryCodes.map((value, index) => this.hashRecoveryCode(value, salts[index]));

    await this.prisma.$transaction(async (transaction) => {
      await transaction.user.update({
        where: { id: userId },
        data: {
          mfaEnabled: true,
          mfaSecretEncrypted: user.mfaPendingSecretEncrypted,
          mfaPendingSecretEncrypted: null,
          mfaPendingCreatedAt: null,
          mfaEnabledAt: new Date(),
        },
      });
      await transaction.mfaRecoveryCode.deleteMany({ where: { userId } });
      await transaction.mfaRecoveryCode.createMany({
        data: hashes.map((codeHash, index) => ({ userId, codeHash, salt: salts[index] })),
      });
      await transaction.mfaChallenge.deleteMany({ where: { userId } });
      await this.audit.recordAuthEvent(transaction, {
        type: AuthEventType.MFA_ENABLED,
        result: AuthEventResult.SUCCESS,
        userId,
        email,
      });
    });

    return recoveryCodes;
  }

  async disable(userId: string, password: string, code: string): Promise<void> {
    const user = await this.requireUserWithPassword(userId);
    if (!user.mfaEnabled) throw new BadRequestException('MFA no está activado.');
    await this.assertPassword(user.passwordHash, password);
    await this.assertCode(userId, code);

    await this.prisma.$transaction(async (transaction) => {
      await transaction.user.update({
        where: { id: userId },
        data: {
          mfaEnabled: false,
          mfaSecretEncrypted: null,
          mfaPendingSecretEncrypted: null,
          mfaPendingCreatedAt: null,
          mfaEnabledAt: null,
        },
      });
      await transaction.mfaRecoveryCode.deleteMany({ where: { userId } });
      await transaction.mfaChallenge.deleteMany({ where: { userId } });
      await this.audit.recordAuthEvent(transaction, {
        type: AuthEventType.MFA_DISABLED,
        result: AuthEventResult.SUCCESS,
        userId,
        email: user.email,
      });
    });
  }

  async regenerateRecoveryCodes(
    userId: string,
    password: string,
    code: string,
  ): Promise<string[]> {
    const user = await this.requireUserWithPassword(userId);
    if (!user.mfaEnabled) throw new BadRequestException('MFA no está activado.');
    await this.assertPassword(user.passwordHash, password);
    await this.assertCode(userId, code);

    const recoveryCodes = this.generateRecoveryCodes();
    const salts = recoveryCodes.map(() => randomBytes(16).toString('hex'));
    const hashes = recoveryCodes.map((value, index) => this.hashRecoveryCode(value, salts[index]));

    await this.prisma.$transaction(async (transaction) => {
      await transaction.mfaRecoveryCode.deleteMany({ where: { userId } });
      await transaction.mfaRecoveryCode.createMany({
        data: hashes.map((codeHash, index) => ({ userId, codeHash, salt: salts[index] })),
      });
      await this.audit.recordAuthEvent(transaction, {
        type: AuthEventType.MFA_RECOVERY_REGENERATED,
        result: AuthEventResult.SUCCESS,
        userId,
        email: user.email,
      });
    });

    return recoveryCodes;
  }

  async verifyForUser(userId: string, code: string | undefined): Promise<MfaVerification> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        isActive: true,
        mfaEnabled: true,
        mfaSecretEncrypted: true,
      },
    });
    if (!user || !user.isActive) return { valid: false, method: 'none' };
    if (!user.mfaEnabled || !user.mfaSecretEncrypted) return { valid: true, method: 'none' };

    const submitted = code?.trim();
    if (!submitted) {
      await this.recordEvent(userId, user.email, AuthEventType.MFA_FAILED, AuthEventResult.FAILURE, 'missing_code');
      return { valid: false, method: 'none' };
    }

    try {
      if (this.verifyTotp(this.crypto.decrypt(user.mfaSecretEncrypted), submitted)) {
        return { valid: true, method: 'totp' };
      }
    } catch {
      /* si la clave maestra cambió, el secreto no se puede descifrar */
    }

    if (await this.consumeRecoveryCode(userId, submitted)) {
      return { valid: true, method: 'recovery' };
    }

    await this.recordEvent(userId, user.email, AuthEventType.MFA_FAILED, AuthEventResult.FAILURE, 'invalid_code');
    return { valid: false, method: 'none' };
  }

  async createChallenge(userId: string, email: string): Promise<MfaChallengeToken> {
    await this.prisma.mfaChallenge
      .deleteMany({ where: { expiresAt: { lt: new Date() } } })
      .catch(() => undefined);
    await this.prisma.mfaChallenge.deleteMany({ where: { userId } }).catch(() => undefined);

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.challengeTtlMs);
    await this.prisma.mfaChallenge.create({
      data: { userId, tokenHash: this.hashToken(token), expiresAt },
    });
    await this.recordEvent(userId, email, AuthEventType.MFA_CHALLENGE, AuthEventResult.SUCCESS);

    return { token, expiresAt };
  }

  async resolveChallenge(token: string | undefined): Promise<MfaChallengeInfo | null> {
    if (!token) return null;
    const challenge = await this.prisma.mfaChallenge.findUnique({
      where: { tokenHash: this.hashToken(token) },
      include: { user: { select: { id: true, email: true, role: true, isActive: true } } },
    });
    if (!challenge) return null;

    if (challenge.expiresAt <= new Date() || !challenge.user.isActive) {
      await this.deleteChallenge(challenge.id);
      return null;
    }

    return {
      id: challenge.id,
      userId: challenge.user.id,
      email: challenge.user.email,
      role: challenge.user.role,
      attempts: challenge.attempts,
    };
  }

  async registerChallengeFailure(
    challengeId: string,
  ): Promise<{ attempts: number; locked: boolean }> {
    const updated = await this.prisma.mfaChallenge.updateMany({
      where: { id: challengeId, attempts: { lt: this.maxAttempts } },
      data: { attempts: { increment: 1 } },
    });
    const challenge = await this.prisma.mfaChallenge.findUnique({
      where: { id: challengeId },
      select: { attempts: true },
    });
    if (!challenge) return { attempts: this.maxAttempts, locked: true };
    if (updated.count === 0 || challenge.attempts >= this.maxAttempts) {
      await this.deleteChallenge(challengeId);
      return { attempts: challenge.attempts, locked: true };
    }
    return { attempts: challenge.attempts, locked: false };
  }

  /** Atomically consumes a challenge so concurrent logins cannot reuse it. */
  async consumeChallenge(challengeId: string): Promise<boolean> {
    const deleted = await this.prisma.mfaChallenge.deleteMany({ where: { id: challengeId } });
    return deleted.count === 1;
  }

  async deleteChallenge(id: string): Promise<void> {
    await this.prisma.mfaChallenge.deleteMany({ where: { id } }).catch(() => undefined);
  }

  private enrollmentFor(email: string, secret: string): Promise<MfaEnrollment> {
    const otpauthUrl = authenticator.keyuri(email, MFA_ISSUER, secret);
    return QRCode.toDataURL(otpauthUrl, { width: 240, margin: 1 }).then((qrDataUrl) => ({
      secret,
      otpauthUrl,
      qrDataUrl,
    }));
  }

  private verifyTotp(secret: string, code: string): boolean {
    const token = code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(token)) return false;
    return authenticator.check(token, secret);
  }

  private async consumeRecoveryCode(userId: string, code: string): Promise<boolean> {
    const normalized = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const records = await this.prisma.mfaRecoveryCode.findMany({
      where: { userId, usedAt: null },
    });
    for (const record of records) {
      const expectedHash = this.hashRecoveryCode(normalized, record.salt);
      if (record.codeHash === expectedHash) {
        const updated = await this.prisma.mfaRecoveryCode.updateMany({
          where: { id: record.id, usedAt: null },
          data: { usedAt: new Date() },
        });
        return updated.count === 1;
      }
    }
    return false;
  }

  private generateRecoveryCodes(): string[] {
    const codes = new Set<string>();
    while (codes.size < RECOVERY_CODE_COUNT) {
      const raw = randomBytes(8).toString('hex').toUpperCase();
      codes.add(`${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`);
    }
    return [...codes];
  }

  private hashRecoveryCode(code: string, salt: string): string {
    const normalized = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    return createHmac('sha256', this.recoveryPepper)
      .update(`${normalized}.${salt}`, 'utf8')
      .digest('hex');
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
  }

  private async requireUserWithPassword(userId: string): Promise<{
    id: string;
    email: string;
    passwordHash: string;
    isActive: boolean;
    mfaEnabled: boolean;
  }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, passwordHash: true, isActive: true, mfaEnabled: true },
    });
    if (!user || !user.isActive) throw new UnauthorizedException('La cuenta no está disponible');
    return user;
  }

  private async assertPassword(passwordHash: string, password: string): Promise<void> {
    const valid = await argon2.verify(passwordHash, password).catch(() => false);
    if (!valid) throw new BadRequestException('La contraseña actual no es correcta');
  }

  private async assertCode(userId: string, code: string): Promise<void> {
    const verification = await this.verifyForUser(userId, code);
    if (!verification.valid) {
      throw new BadRequestException('El código MFA no es válido.');
    }
  }

  private async clearPendingEnrollment(userId: string): Promise<void> {
    await this.prisma.user
      .update({
        where: { id: userId },
        data: { mfaPendingSecretEncrypted: null, mfaPendingCreatedAt: null },
      })
      .catch(() => undefined);
  }

  private async recordEvent(
    userId: string,
    email: string,
    type: AuthEventType,
    result: AuthEventResult,
    reason?: string,
  ): Promise<void> {
    await this.audit.recordAuthEvent(this.prisma, {
      type,
      result,
      userId,
      email,
      reason,
    });
  }
}

function readConfigValue(
  configService: ConfigService,
  key: string,
): string {
  const service = configService as unknown as { get?: (path: string) => unknown };
  if (typeof service.get === 'function') {
    try {
      const value = service.get(key);
      if (typeof value === 'string') return value;
    } catch {
      /* usar getOrThrow como alternativa */
    }
  }
  try {
    const value = configService.getOrThrow<string>(key);
    return typeof value === 'string' ? value : '';
  } catch {
    return '';
  }
}
