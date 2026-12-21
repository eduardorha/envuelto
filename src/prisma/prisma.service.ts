import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from './client';
import { resolveSqliteUrl } from './create-client';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super({ adapter: new PrismaBetterSqlite3({ url: resolveSqliteUrl() }) });
    this.ensureDatabaseDirectory();
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    await this.applySqlitePragmas();
    this.applyFilePermissions();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * SQLite crea el archivo al conectar, pero no la carpeta que lo contiene.
   * Prisma resuelve las rutas `file:...` relativas a prisma/schema.prisma.
   */
  private databaseFilePath(): string | null {
    const url = process.env.DATABASE_URL ?? '';
    if (!url.startsWith('file:')) return null;

    const filePath = url.slice('file:'.length).split('?')[0];
    if (!filePath || filePath === ':memory:') return null;

    const schemaDirectory = join(process.cwd(), 'prisma');
    return isAbsolute(filePath) ? filePath : resolve(schemaDirectory, filePath);
  }

  private ensureDatabaseDirectory(): void {
    const absolutePath = this.databaseFilePath();
    if (!absolutePath) return;
    try {
      mkdirSync(dirname(absolutePath), { recursive: true });
    } catch (error) {
      this.logger.warn(`No se pudo crear el directorio de la base de datos: ${String(error)}`);
    }
  }

  /**
   * Los secretos viven en SQLite; el archivo, WAL y SHM no deben ser legibles
   * por otros usuarios del sistema. Se aplica best-effort para no romper
   * despliegues donde el proceso no es propietario del archivo.
   */
  private applyFilePermissions(): void {
    const absolutePath = this.databaseFilePath();
    if (!absolutePath) return;

    try {
      chmodSync(dirname(absolutePath), 0o700);
    } catch (error) {
      this.logger.warn(`No se pudieron ajustar permisos del directorio de la base: ${String(error)}`);
    }

    for (const suffix of ['', '-wal', '-shm']) {
      try {
        chmodSync(`${absolutePath}${suffix}`, 0o600);
      } catch {
        /* el archivo auxiliar puede no existir todavía */
      }
    }
  }

  /**
   * WAL permite lecturas concurrentes mientras se escribe y busy_timeout evita
   * errores SQLITE_BUSY en operaciones simultáneas. synchronous=NORMAL es el
   * ajuste recomendado con WAL (un fsync por checkpoint, no por commit) y la
   * caché/mmap reducen la I/O de lectura sobre el archivo.
   */
  private async applySqlitePragmas(): Promise<void> {
    if (!(process.env.DATABASE_URL ?? '').startsWith('file:')) return;

    const pragmas = [
      'PRAGMA journal_mode = WAL',
      'PRAGMA busy_timeout = 5000',
      'PRAGMA foreign_keys = ON',
      'PRAGMA synchronous = NORMAL',
      // Caché de 64 MiB (-64000 = KiB negativos) y mmap de 256 MiB.
      'PRAGMA cache_size = -64000',
      'PRAGMA mmap_size = 268435456',
    ];
    for (const pragma of pragmas) {
      try {
        await this.$queryRawUnsafe(pragma);
      } catch (error) {
        this.logger.warn(`No se pudo aplicar "${pragma}": ${String(error)}`);
      }
    }
  }
}
