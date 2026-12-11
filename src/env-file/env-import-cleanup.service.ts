import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ImportStatus } from '../prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class EnvImportCleanupService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    void this.cleanupExpired();
    this.timer = setInterval(() => void this.cleanupExpired(), 60 * 60 * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async cleanupExpired(): Promise<void> {
    const now = new Date();
    await this.prisma.envImport.updateMany({
      where: { status: ImportStatus.PENDING, expiresAt: { lt: now } },
      data: { status: ImportStatus.EXPIRED },
    });
    await this.prisma.envImportEntry.deleteMany({
      where: {
        import: {
          status: { in: [ImportStatus.APPLIED, ImportStatus.REJECTED, ImportStatus.EXPIRED] },
          expiresAt: { lt: now },
        },
      },
    });
  }
}
