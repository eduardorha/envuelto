import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super();
    this.ensureDatabaseDirectory();
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    await this.applySqlitePragmas();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * SQLite crea el archivo al conectar, pero no la carpeta que lo contiene.
   * Prisma resuelve las rutas `file:...` relativas a prisma/schema.prisma.
   */
  private ensureDatabaseDirectory(): void {
    const url = process.env.DATABASE_URL ?? '';
    if (!url.startsWith('file:')) return;

    const filePath = url.slice('file:'.length).split('?')[0];
    if (!filePath || filePath === ':memory:') return;

    const schemaDirectory = join(process.cwd(), 'prisma');
    const absolutePath = isAbsolute(filePath) ? filePath : resolve(schemaDirectory, filePath);
    try {
      mkdirSync(dirname(absolutePath), { recursive: true });
    } catch (error) {
      this.logger.warn(`No se pudo crear el directorio de la base de datos: ${String(error)}`);
    }
  }

  /**
   * WAL permite lecturas concurrentes mientras se escribe y busy_timeout evita
   * errores SQLITE_BUSY en operaciones simultáneas.
   */
  private async applySqlitePragmas(): Promise<void> {
    if (!(process.env.DATABASE_URL ?? '').startsWith('file:')) return;

    const pragmas = ['PRAGMA journal_mode = WAL', 'PRAGMA busy_timeout = 5000', 'PRAGMA foreign_keys = ON'];
    for (const pragma of pragmas) {
      try {
        await this.$queryRawUnsafe(pragma);
      } catch (error) {
        this.logger.warn(`No se pudo aplicar "${pragma}": ${String(error)}`);
      }
    }
  }
}
