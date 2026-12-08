import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import argon2 from 'argon2';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

export interface Profile {
  id: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class ProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getProfile(userId: string): Promise<Profile> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    return user;
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    confirmPassword: string,
    currentSessionId: string,
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true, isActive: true },
    });
    if (!user || !user.isActive) throw new UnauthorizedException('La cuenta no está disponible');

    const currentPasswordValid = await argon2.verify(user.passwordHash, currentPassword).catch(() => false);
    if (!currentPasswordValid) throw new BadRequestException('La contraseña actual no es correcta');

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
