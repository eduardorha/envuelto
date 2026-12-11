import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthEventResult, AuthEventType, Prisma } from '../prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

export interface LoginTarget {
  email: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface LoginLockState {
  locked: boolean;
  retryAfterSeconds: number;
  failures: number;
}

/**
 * Registra eventos de autenticación y calcula el bloqueo progresivo.
 *
 * La clave del bloqueo es IP + correo: un atacante no puede bloquear una cuenta
 * desde otra IP, y un error legítimo desde una IP no afecta al resto de usuarios.
 * Los fallos caducan con la ventana configurada, así que nunca hay bloqueos
 * permanentes por cuenta.
 */
@Injectable()
export class AuthEventService {
  private readonly maxFailures: number;
  private readonly windowMs: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    configService: ConfigService,
  ) {
    this.maxFailures = configService.getOrThrow<number>('app.loginMaxFailures');
    this.windowMs = configService.getOrThrow<number>('app.loginFailureWindowMs');
  }

  async lockState(email: string, ipAddress?: string): Promise<LoginLockState> {
    const since = new Date(Date.now() - this.windowMs);
    const where = this.failureFilter(email, ipAddress, since);

    const [failures, lastFailure] = await Promise.all([
      this.prisma.authEvent.count({ where }),
      this.prisma.authEvent.findFirst({
        where,
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      }),
    ]);

    if (!failures || !lastFailure) {
      return { locked: false, retryAfterSeconds: 0, failures: 0 };
    }

    const backoffSeconds = this.backoffSeconds(failures);
    if (!backoffSeconds) {
      return { locked: false, retryAfterSeconds: 0, failures };
    }

    const unlockAt = lastFailure.createdAt.getTime() + backoffSeconds * 1000;
    const retryAfterSeconds = Math.max(0, Math.ceil((unlockAt - Date.now()) / 1000));

    return {
      locked: retryAfterSeconds > 0,
      retryAfterSeconds,
      failures,
    };
  }

  async registerFailure(
    target: LoginTarget,
    reason = 'invalid_credentials',
  ): Promise<LoginLockState> {
    const email = this.normalizeEmail(target.email);
    await this.audit.recordAuthEvent(this.prisma, {
      type: AuthEventType.LOGIN_FAILED,
      result: AuthEventResult.FAILURE,
      email,
      ipAddress: target.ipAddress,
      userAgent: target.userAgent,
      reason,
    });

    return this.lockState(email, target.ipAddress);
  }

  async registerSuccess(
    userId: string,
    target: LoginTarget,
    metadata?: Prisma.InputJsonValue,
  ): Promise<void> {
    await this.audit.recordAuthEvent(this.prisma, {
      type: AuthEventType.LOGIN_SUCCEEDED,
      result: AuthEventResult.SUCCESS,
      email: this.normalizeEmail(target.email),
      userId,
      ipAddress: target.ipAddress,
      userAgent: target.userAgent,
      metadata,
    });
  }

  async registerLogout(userId: string | undefined, target: LoginTarget): Promise<void> {
    await this.audit.recordAuthEvent(this.prisma, {
      type: AuthEventType.LOGOUT,
      result: AuthEventResult.SUCCESS,
      email: target.email ? this.normalizeEmail(target.email) : undefined,
      userId,
      ipAddress: target.ipAddress,
      userAgent: target.userAgent,
    });
  }

  private failureFilter(
    email: string,
    ipAddress: string | undefined,
    since: Date,
  ): Prisma.AuthEventWhereInput {
    return {
      type: AuthEventType.LOGIN_FAILED,
      email: this.normalizeEmail(email),
      ipAddress: ipAddress ?? null,
      createdAt: { gte: since },
    };
  }

  private backoffSeconds(failures: number): number {
    if (failures >= this.maxFailures * 3) return 15 * 60;
    if (failures >= this.maxFailures * 2) return 5 * 60;
    if (failures >= this.maxFailures) return 60;
    return 0;
  }

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase().slice(0, 320);
  }
}
