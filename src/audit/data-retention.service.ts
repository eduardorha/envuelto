import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_INTERVAL_MS = DAY_MS;

/**
 * Limpieza periódica de datos operativos que crecen sin límite:
 *
 * - Sesiones expiradas (siempre; nunca toca sesiones activas).
 * - Registros de auditoría antiguos según AUDIT_LOG_RETENTION_DAYS (0 lo desactiva).
 *
 * Se ejecuta al arrancar y después cada 24 horas. La verificación de la cadena de
 * auditoría tolera un prefijo purgado, así que la retención no invalida la cadena.
 */
@Injectable()
export class DataRetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DataRetentionService.name);
  private readonly auditLogRetentionDays: number;
  private timer?: ReturnType<typeof setInterval>;
  private purgeInProgress = false;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService,
  ) {
    this.auditLogRetentionDays = configService.getOrThrow<number>('app.auditLogRetentionDays');
  }

  onModuleInit(): void {
    void this.purgeExpired();
    this.timer = setInterval(() => {
      void this.purgeExpired();
    }, CHECK_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async purgeExpired(now = new Date()): Promise<{ sessions: number; auditLogs: number }> {
    if (this.purgeInProgress) return { sessions: 0, auditLogs: 0 };

    this.purgeInProgress = true;
    try {
      const sessions = await this.prisma.session.deleteMany({
        where: { expiresAt: { lt: now } },
      });

      let auditLogs = 0;
      if (this.auditLogRetentionDays > 0) {
        const cutoff = new Date(now.getTime() - this.auditLogRetentionDays * DAY_MS);
        const result = await this.prisma.auditLog.deleteMany({
          where: { createdAt: { lt: cutoff } },
        });
        auditLogs = result.count;
        if (auditLogs > 0) {
          this.logger.log(
            `Eliminados ${auditLogs} registros de auditoría anteriores a ${cutoff.toISOString()}.`,
          );
        }
      }

      if (sessions.count > 0) {
        this.logger.log(`Eliminadas ${sessions.count} sesiones expiradas.`);
      }
      return { sessions: sessions.count, auditLogs };
    } catch (error: unknown) {
      this.logger.warn(`No se pudieron purgar datos operativos: ${String(error)}`);
      return { sessions: 0, auditLogs: 0 };
    } finally {
      this.purgeInProgress = false;
    }
  }
}
