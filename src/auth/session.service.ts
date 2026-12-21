import { Prisma } from '../prisma/client';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';

export type FlashType = 'success' | 'error';

export interface FlashMessage {
  type: FlashType;
  message: string;
}

@Injectable()
export class SessionService {
  private readonly ttlDays: number;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService,
  ) {
    this.ttlDays = configService.getOrThrow<number>('app.sessionTtlDays');
  }

  async create(
    userId: string,
    authMethod: 'local' | 'sso' = 'local',
  ): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.ttlDays * 24 * 60 * 60 * 1000);
    await this.prisma.session.create({
      data: { userId, tokenHash: this.hash(token), expiresAt, authMethod },
    });
    return { token, expiresAt };
  }

  async resolve(token: string): Promise<{ id: string; user: Express.User } | null> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: this.hash(token) },
      include: { user: true },
    });

    if (!session) return null;
    if (session.expiresAt <= new Date() || !session.user.isActive) {
      await this.prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
      return null;
    }

    const inactivityCutoff = new Date(Date.now() - this.ttlDays * 24 * 60 * 60 * 1000);
    if (session.lastAccessAt && session.lastAccessAt < inactivityCutoff) {
      await this.prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
      return null;
    }

    // Evita una escritura por petición (SQLite tiene un solo escritor): basta con
    // refrescar lastAccessAt una vez por minuto para la expiración por inactividad.
    const now = Date.now();
    if (!session.lastAccessAt || now - session.lastAccessAt.getTime() > 60_000) {
      await this.prisma.session.update({
        where: { id: session.id },
        data: { lastAccessAt: new Date(now) },
      });
    }

    return {
      id: session.id,
      user: {
        id: session.user.id,
        email: session.user.email,
        role: session.user.role,
        isActive: session.user.isActive,
        languagePreference: session.user.languagePreference,
        mfaEnabled: session.user.mfaEnabled,
        authMethod: session.authMethod === 'sso' ? 'sso' : 'local',
      },
    };
  }

  async setFlash(sessionId: string, message: string, type: FlashType = 'success'): Promise<void> {
    await this.prisma.session.update({
      where: { id: sessionId },
      data: { flash: { type, message: message.slice(0, 500) } },
    });
  }

  async consumeFlash(sessionId: string): Promise<FlashMessage | undefined> {
    const session = await this.prisma.session.findUnique({ where: { id: sessionId }, select: { flash: true } });
    if (!session?.flash || typeof session.flash !== 'object' || Array.isArray(session.flash)) return undefined;

    const value = session.flash as Record<string, unknown>;
    const type = value.type === 'error' || value.type === 'success' ? value.type : undefined;
    const message = typeof value.message === 'string' ? value.message : undefined;
    await this.prisma.session.update({ where: { id: sessionId }, data: { flash: Prisma.DbNull } });
    return type && message ? { type, message } : undefined;
  }

  async revoke(token: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { tokenHash: this.hash(token) } });
  }

  async revokeAllExcept(userId: string, keepSessionId: string): Promise<void> {
    await this.prisma.session.deleteMany({
      where: { userId, id: { not: keepSessionId } },
    });
  }

  async revokeSessionById(userId: string, sessionId: string): Promise<void> {
    await this.prisma.session.deleteMany({
      where: { userId, id: sessionId },
    });
  }

  async listSessions(userId: string) {
    const sessions = await this.prisma.session.findMany({
      where: { userId },
      orderBy: { lastAccessAt: 'desc' },
      select: {
        id: true,
        createdAt: true,
        lastAccessAt: true,
        expiresAt: true,
        authMethod: true,
      },
    });
    return sessions;
  }

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
