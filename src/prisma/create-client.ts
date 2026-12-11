import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { resolve } from 'node:path';
import { PrismaClient } from './client';

/**
 * Prisma 7 usa el driver adapter y resuelve `file:` desde el proceso actual.
 * La app históricamente usa rutas relativas a prisma/schema.prisma, así que
 * normalizamos a una ruta absoluta para mantener el mismo comportamiento.
 */
export function resolveSqliteUrl(
  rawUrl = process.env.DATABASE_URL ?? 'file:../data/environment.db',
): string {
  if (!rawUrl.startsWith('file:')) return rawUrl;

  const filePath = rawUrl.slice('file:'.length).split('?')[0];
  if (
    !filePath ||
    filePath === ':memory:' ||
    filePath.startsWith('/') ||
    /^[A-Za-z]:[\\/]/.test(filePath)
  ) {
    return rawUrl;
  }

  return `file:${resolve(process.cwd(), 'prisma', filePath)}`;
}

export function createPrismaClient(url = resolveSqliteUrl()): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaBetterSqlite3({ url }),
  });
}
