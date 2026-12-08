import { registerAs } from '@nestjs/config';
import { BACKUP_HARD_MAX_SIZE_MB, DEFAULT_BACKUP_MAX_SIZE_MB } from '../backups/backup.constants';

export default registerAs('app', () => ({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 3000),
  sessionTtlDays: Number(process.env.SESSION_TTL_DAYS ?? 7),
  sessionCookieName: process.env.SESSION_COOKIE_NAME ?? 'env_session',
  csrfCookieName: process.env.CSRF_COOKIE_NAME ?? 'env_csrf',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  masterEncryptionKey: process.env.MASTER_ENCRYPTION_KEY ?? '',
  backupMaxSizeMb: Number(process.env.BACKUP_MAX_SIZE_MB ?? DEFAULT_BACKUP_MAX_SIZE_MB),
}));

export function validateConfiguration(config: Record<string, unknown>): Record<string, unknown> {
  const port = Number(config.PORT ?? 3000);
  const sessionTtlDays = Number(config.SESSION_TTL_DAYS ?? 7);
  const masterKey = String(config.MASTER_ENCRYPTION_KEY ?? '');
  const backupMaxSizeMb = Number(config.BACKUP_MAX_SIZE_MB ?? DEFAULT_BACKUP_MAX_SIZE_MB);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }

  if (!Number.isInteger(sessionTtlDays) || sessionTtlDays < 1) {
    throw new Error('SESSION_TTL_DAYS must be a positive integer');
  }

  if (!Number.isInteger(backupMaxSizeMb) || backupMaxSizeMb < 1) {
    throw new Error('BACKUP_MAX_SIZE_MB must be a positive integer');
  }

  if (backupMaxSizeMb > BACKUP_HARD_MAX_SIZE_MB) {
    throw new Error(`BACKUP_MAX_SIZE_MB must be less than or equal to ${BACKUP_HARD_MAX_SIZE_MB}`);
  }

  if (!/^[0-9a-fA-F]{64}$/.test(masterKey)) {
    throw new Error('MASTER_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes)');
  }

  if (!config.DATABASE_URL) {
    throw new Error('DATABASE_URL is required');
  }

  if (config.NODE_ENV === 'production' && config.COOKIE_SECURE !== 'true') {
    throw new Error('COOKIE_SECURE=true is required when NODE_ENV=production');
  }

  return config;
}
