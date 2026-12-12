import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';
import { resolve } from 'node:path';

loadEnv();

const rawUrl = process.env.DATABASE_URL ?? 'file:../data/environment.db';
const relativePrefix = 'file:';
const relativePath = rawUrl.startsWith(relativePrefix) ? rawUrl.slice(relativePrefix.length) : '';
const url =
  relativePath && !relativePath.startsWith('/')
    ? `file:${resolve(process.cwd(), 'prisma', relativePath)}`
    : rawUrl;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'node --env-file=.env -r ts-node/register prisma/seed.ts',
  },
  datasource: {
    url,
  },
});
