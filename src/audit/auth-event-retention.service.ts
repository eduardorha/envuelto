import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_INTERVAL_MS = DAY_MS;

/**
 * Elimina eventos de autenticación antiguos según AUTH_EVENT_RETENTION_DAYS.
 * Se ejecuta al arrancar y después cada 24 horas. Con 0 queda desactivado.
 */
@Injectable()
export class AuthEventRetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AuthEventRetentionService.name);
  private readonly retentionDays: number;
  private timer?: ReturnType<typeof setInterval>;
  private purgeInProgress = false;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService,
  ) {
    this.retentionDays = configService.getOrThrow<number>('app.authEventRetentionDays');
  }

  onModuleInit(): void {
    if (this.retentionDays <= 0) {
      this.logger.log('Retención de AuthEvent desactivada (AUTH_EVENT_RETENTION_DAYS=0).');
      return;
    }

    void this.purgeExpired();
    this.timer = setInterval(() => {
      void this.purgeExpired();
    }, CHECK_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async purgeExpired(now = new Date()): Promise<number> {
    if (this.retentionDays <= 0 || this.purgeInProgress) return 0;

    this.purgeInProgress = true;
    try {
      const cutoff = new Date(now.getTime() - this.retentionDays * DAY_MS);
      const result = await this.prisma.authEvent.deleteMany({
        where: { createdAt: { lt: cutoff } },
      });

      if (result.count > 0) {
        this.logger.log(
          `Eliminados ${result.count} eventos de autenticación anteriores a ${cutoff.toISOString()}.`,
        );
      }
      return result.count;
    } catch (error: unknown) {
      this.logger.warn(`No se pudieron purgar los eventos de autenticación: ${String(error)}`);
      return 0;
    } finally {
      this.purgeInProgress = false;
    }
  }
}
