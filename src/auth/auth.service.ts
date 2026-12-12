import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { SessionService } from './session.service';

@Injectable()
export class AuthService {
  /**
   * Hash de relleno para igualar el coste de verificación cuando el correo no
   * existe. Evita distinguir cuentas válidas por diferencias de tiempo.
   */
  private static readonly DUMMY_PASSWORD_HASH =
    '$argon2id$v=19$m=65536,t=3,p=4$nN49JABoarJu/fvAU82LkQ$5kg29709tObYWmMs2fsL8rMdt3yTubGjK1sf+oouI74';

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  async validateCredentials(email: string, password: string): Promise<Express.User | null> {
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });

    const valid = await argon2
      .verify(user?.passwordHash ?? AuthService.DUMMY_PASSWORD_HASH, password)
      .catch(() => false);

    if (!user || !user.isActive || !valid) return null;

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      isActive: user.isActive,
      languagePreference: user.languagePreference,
      mfaEnabled: user.mfaEnabled,
    };
  }

  createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
    return this.sessions.create(userId);
  }

  revokeSession(token: string): Promise<void> {
    return this.sessions.revoke(token);
  }
}
