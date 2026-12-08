import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { SessionService } from './session.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  async validateCredentials(email: string, password: string): Promise<Express.User | null> {
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });
    if (!user || !user.isActive) return null;

    const valid = await argon2.verify(user.passwordHash, password).catch(() => false);
    if (!valid) return null;

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      isActive: user.isActive,
    };
  }

  createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
    return this.sessions.create(userId);
  }

  revokeSession(token: string): Promise<void> {
    return this.sessions.revoke(token);
  }
}
