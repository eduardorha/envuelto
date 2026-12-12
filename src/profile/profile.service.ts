import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { UserRole } from '../prisma/client';
import argon2 from 'argon2';
import { AuditService } from '../audit/audit.service';
import { MfaService } from '../auth/mfa.service';
import { PrismaService } from '../prisma/prisma.service';

export interface Profile {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  role: UserRole;
  languagePreference: string;
  isActive: boolean;
  mfaEnabled: boolean;
  mfaEnabledAt: Date | null;
  mfaRecoveryCodesRemaining: number;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class ProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly mfa: MfaService,
  ) {}

  async getProfile(userId: string): Promise<Profile> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        languagePreference: true,
        isActive: true,
        mfaEnabled: true,
        mfaEnabledAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    const mfaRecoveryCodesRemaining = user.mfaEnabled
      ? await this.prisma.mfaRecoveryCode.count({ where: { userId, usedAt: null } })
      : 0;
    return { ...user, mfaRecoveryCodesRemaining };
  }

  async updateLanguage(userId: string, language: 'en' | 'es'): Promise<'en' | 'es'> {
    if (language !== 'en' && language !== 'es') {
      throw new BadRequestException('Unsupported language');
    }
    await this.prisma.$transaction(async (transaction) => {
      await transaction.user.update({
        where: { id: userId },
        data: { languagePreference: language },
      });
      await this.audit.record(transaction, {
        actorUserId: userId,
        action: 'LANGUAGE_UPDATED',
        resourceType: 'User',
        resourceId: userId,
        metadata: { language },
      });
    });
    return language;
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    confirmPassword: string,
    currentSessionId: string,
    mfaCode?: string,
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true, isActive: true, mfaEnabled: true },
    });
    if (!user || !user.isActive) throw new UnauthorizedException('La cuenta no está disponible');

    const currentPasswordValid = await argon2.verify(user.passwordHash, currentPassword).catch(() => false);
    if (!currentPasswordValid) throw new BadRequestException('La contraseña actual no es correcta');

    if (user.mfaEnabled) {
      const verification = await this.mfa.verifyForUser(userId, mfaCode);
      if (!verification.valid) {
        throw new BadRequestException('El código MFA no es válido');
      }
    }

    if (newPassword !== confirmPassword) {
      throw new BadRequestException('La nueva contraseña y su confirmación no coinciden');
    }
    if (newPassword.length < 8) {
      throw new BadRequestException('La nueva contraseña debe tener al menos 8 caracteres');
    }
    if (newPassword.length > 128) {
      throw new BadRequestException('La nueva contraseña no puede superar los 128 caracteres');
    }
    if (newPassword === currentPassword) {
      throw new BadRequestException('La nueva contraseña debe ser diferente de la actual');
    }

    const passwordHash = await argon2.hash(newPassword, { type: argon2.argon2id });
    await this.prisma.$transaction(async (transaction) => {
      await transaction.user.update({
        where: { id: userId },
        data: { passwordHash },
      });
      await transaction.session.deleteMany({
        where: { userId, id: { not: currentSessionId } },
      });
      await this.audit.record(transaction, {
        actorUserId: userId,
        action: 'PASSWORD_CHANGED',
        resourceType: 'User',
        resourceId: userId,
      });
    });
  }
}
