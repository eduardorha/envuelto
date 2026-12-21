import { registerAs } from '@nestjs/config';
import { BACKUP_HARD_MAX_SIZE_MB, DEFAULT_BACKUP_MAX_SIZE_MB } from '../backups/backup.constants';

export const EXAMPLE_MASTER_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
export const EXAMPLE_SEED_ADMIN_PASSWORD = 'ChangeMe123!';

export const DEFAULT_LOGIN_RATE_LIMIT_MAX = 10;
export const DEFAULT_LOGIN_RATE_LIMIT_WINDOW_MINUTES = 15;
export const DEFAULT_LOGIN_MAX_FAILURES = 5;
export const DEFAULT_LOGIN_FAILURE_WINDOW_MINUTES = 15;
export const DEFAULT_AUTH_EVENT_RETENTION_DAYS = 90;
export const DEFAULT_MFA_CHALLENGE_TTL_MINUTES = 10;
export const DEFAULT_MFA_PENDING_TTL_MINUTES = 15;
export const DEFAULT_MFA_MAX_ATTEMPTS = 5;
export const DEFAULT_SSO_STATE_TTL_MINUTES = 10;
export const DEFAULT_KEY_PROVIDER = 'local';
export const DEFAULT_MASTER_ENCRYPTION_KEY_ID = 'k1';

export type TrustProxySetting = boolean | number | string | string[];
export type EncryptionKeyProvider = 'local' | 'vault' | 'aws-kms';
export function parseEncryptionKeys(raw: unknown): Record<string, string> {
  const value = String(raw ?? '').trim();
  if (!value) return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error('MASTER_ENCRYPTION_KEYS must be a valid JSON object');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('MASTER_ENCRYPTION_KEYS must be a JSON object of keyId to 64-hex key');
  }

  const keys: Record<string, string> = {};
  for (const [keyId, keyValue] of Object.entries(parsed)) {
    if (!/^[A-Za-z0-9._:-]{1,64}$/.test(keyId)) {
      throw new Error(`MASTER_ENCRYPTION_KEYS contains an invalid key id: ${keyId}`);
    }
    if (typeof keyValue !== 'string' || !/^[0-9a-fA-F]{64}$/.test(keyValue)) {
      throw new Error(`MASTER_ENCRYPTION_KEYS.${keyId} must be 64 hexadecimal characters`);
    }
    keys[keyId] = keyValue.toLowerCase();
  }
  return keys;
}

export function parseKeyProvider(raw: unknown): EncryptionKeyProvider {
  const value = String(raw ?? DEFAULT_KEY_PROVIDER).trim().toLowerCase();
  if (!['local', 'vault', 'aws-kms'].includes(value)) {
    throw new Error('KEY_PROVIDER must be local, vault or aws-kms');
  }
  return value as EncryptionKeyProvider;
}

export function parseMasterKeyId(raw: unknown): string {
  const value = String(raw ?? DEFAULT_MASTER_ENCRYPTION_KEY_ID).trim();
  if (!/^[A-Za-z0-9._:-]{1,64}$/.test(value)) {
    throw new Error('MASTER_ENCRYPTION_KEY_ID must be 1-64 characters (letters, digits, . _ : -)');
  }
  return value;
}

/**
 * Interpreta TRUST_PROXY para Express.
 *
 * - Vacío o `false`: no se confía en cabeceras de proxy.
 * - Número: número de saltos de proxy.
 * - `loopback`, `linklocal`, `uniquelocal` o una lista de IP/CIDR: redes de confianza.
 *
 * `true` se rechaza a propósito: confiar en cualquier proxy permite falsear la IP
 * con `X-Forwarded-For` y saltar el rate limit.
 */
export function parseTrustProxy(raw: unknown): TrustProxySetting {
  const value = String(raw ?? '').trim();
  if (!value || value === 'false') return false;

  if (value === 'true') {
    throw new Error(
      'TRUST_PROXY=true is not allowed; use a hop count (e.g. 1) or explicit proxy addresses',
    );
  }

  if (/^\d+$/.test(value)) {
    const hops = Number(value);
    if (hops < 1 || hops > 10) {
      throw new Error('TRUST_PROXY hop count must be between 1 and 10');
    }
    return hops;
  }

  const known = new Set(['loopback', 'linklocal', 'uniquelocal']);
  const entries = value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (!entries.length) {
    throw new Error('TRUST_PROXY must be false, a hop count or a list of proxies');
  }

  for (const entry of entries) {
    if (known.has(entry)) continue;
    const isAddress = /^[0-9a-fA-F:.]+$/.test(entry);
    const isCidr = new RegExp('^[0-9a-fA-F:.]+/\\d{1,3}$').test(entry);
    if (!isAddress && !isCidr) {
      throw new Error(`TRUST_PROXY contains an invalid proxy address: ${entry}`);
    }
  }

  return entries.length === 1 ? entries[0] : entries;
}

export default registerAs('app', () => ({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 3000),
  sessionTtlDays: Number(process.env.SESSION_TTL_DAYS ?? 7),
  sessionCookieName: process.env.SESSION_COOKIE_NAME ?? 'env_session',
  csrfCookieName: process.env.CSRF_COOKIE_NAME ?? 'env_csrf',
  mfaCookieName: process.env.MFA_COOKIE_NAME ?? 'env_mfa',
  mfaChallengeTtlMinutes: Number(
    process.env.MFA_CHALLENGE_TTL_MINUTES ?? DEFAULT_MFA_CHALLENGE_TTL_MINUTES,
  ),
  mfaPendingTtlMinutes: Number(
    process.env.MFA_PENDING_TTL_MINUTES ?? DEFAULT_MFA_PENDING_TTL_MINUTES,
  ),
  mfaMaxAttempts: Number(process.env.MFA_MAX_ATTEMPTS ?? DEFAULT_MFA_MAX_ATTEMPTS),
  mfaRequiredForAdmins: process.env.MFA_REQUIRED_FOR_ADMINS === 'true',
  mfaRequiredForSsoAdmins: process.env.MFA_REQUIRED_FOR_SSO_ADMINS === 'true',
  mfaRecoveryPepper: process.env.MFA_RECOVERY_PEPPER ?? '',
  publicBaseUrl: (process.env.APP_BASE_URL ?? '').replace(/\/+$/, ''),
  ssoCookieName: process.env.SSO_COOKIE_NAME ?? 'env_oidc',
  ssoStateTtlMinutes: Number(
    process.env.SSO_STATE_TTL_MINUTES ?? DEFAULT_SSO_STATE_TTL_MINUTES,
  ),
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  masterEncryptionKey: process.env.MASTER_ENCRYPTION_KEY ?? '',
  masterEncryptionKeyId: parseMasterKeyId(process.env.MASTER_ENCRYPTION_KEY_ID),
  masterEncryptionKeys: parseEncryptionKeys(process.env.MASTER_ENCRYPTION_KEYS),
  keyProvider: parseKeyProvider(process.env.KEY_PROVIDER),
  fingerprintKey: process.env.FINGERPRINT_KEY ?? '',
  csrfSecret: process.env.CSRF_SECRET ?? '',
  vaultAddr: process.env.VAULT_ADDR ?? '',
  vaultToken: process.env.VAULT_TOKEN ?? '',
  vaultTransitKey: process.env.VAULT_TRANSIT_KEY ?? '',
  vaultWrappedDek: process.env.VAULT_WRAPPED_DEK ?? '',
  awsKmsKeyId: process.env.AWS_KMS_KEY_ID ?? '',
  awsKmsWrappedDek: process.env.AWS_KMS_WRAPPED_DEK ?? '',
  awsRegion: process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? '',
  backupMaxSizeMb: Number(process.env.BACKUP_MAX_SIZE_MB ?? DEFAULT_BACKUP_MAX_SIZE_MB),
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  globalRateLimitMax: Number(process.env.RATE_LIMIT_MAX ?? 200),
  globalRateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MINUTES ?? 15) * 60_000,
  allowPrivateTargets: process.env.ALLOW_PRIVATE_INTEGRATION_TARGETS === 'true',
  loginRateLimitMax: Number(process.env.LOGIN_RATE_LIMIT_MAX ?? DEFAULT_LOGIN_RATE_LIMIT_MAX),
  loginRateLimitWindowMs:
    Number(process.env.LOGIN_RATE_LIMIT_WINDOW_MINUTES ?? DEFAULT_LOGIN_RATE_LIMIT_WINDOW_MINUTES) *
    60_000,
  loginMaxFailures: Number(process.env.LOGIN_MAX_FAILURES ?? DEFAULT_LOGIN_MAX_FAILURES),
  loginFailureWindowMs:
    Number(process.env.LOGIN_FAILURE_WINDOW_MINUTES ?? DEFAULT_LOGIN_FAILURE_WINDOW_MINUTES) * 60_000,
  authEventRetentionDays: Number(
    process.env.AUTH_EVENT_RETENTION_DAYS ?? DEFAULT_AUTH_EVENT_RETENTION_DAYS,
  ),
  auditLogRetentionDays: Number(process.env.AUDIT_LOG_RETENTION_DAYS ?? 0),
}));

function requireInteger(name: string, value: unknown, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

export function validateConfiguration(config: Record<string, unknown>): Record<string, unknown> {
  const nodeEnv = String(config.NODE_ENV ?? 'development');
  const port = Number(config.PORT ?? 3000);
  const sessionTtlDays = Number(config.SESSION_TTL_DAYS ?? 7);
  const masterKey = String(config.MASTER_ENCRYPTION_KEY ?? '');
  parseMasterKeyId(config.MASTER_ENCRYPTION_KEY_ID);
  parseEncryptionKeys(config.MASTER_ENCRYPTION_KEYS);
  const keyProvider = parseKeyProvider(config.KEY_PROVIDER);
  const fingerprintKey = String(config.FINGERPRINT_KEY ?? '');
  const seedPassword = String(config.SEED_ADMIN_PASSWORD ?? '');
  const csrfSecret = String(config.CSRF_SECRET ?? '');
  const mfaRecoveryPepper = String(config.MFA_RECOVERY_PEPPER ?? '');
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

  if (keyProvider === 'local' && !/^[0-9a-fA-F]{64}$/.test(masterKey)) {
    throw new Error('MASTER_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes)');
  }

  if (keyProvider !== 'local') {
    if (masterKey && !/^[0-9a-fA-F]{64}$/.test(masterKey)) {
      throw new Error('MASTER_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes)');
    }
    if (!masterKey && !fingerprintKey) {
      throw new Error(
        'FINGERPRINT_KEY is required when using an external key provider without MASTER_ENCRYPTION_KEY',
      );
    }
  }

  if (fingerprintKey && !/^[0-9a-fA-F]{64}$/.test(fingerprintKey)) {
    throw new Error('FINGERPRINT_KEY must be exactly 64 hexadecimal characters (32 bytes)');
  }

  if (keyProvider === 'vault') {
    const vaultAddr = String(config.VAULT_ADDR ?? '');
    if (!vaultAddr || !String(config.VAULT_TOKEN ?? '') || !String(config.VAULT_TRANSIT_KEY ?? '') || !String(config.VAULT_WRAPPED_DEK ?? '')) {
      throw new Error(
        'VAULT_ADDR, VAULT_TOKEN, VAULT_TRANSIT_KEY and VAULT_WRAPPED_DEK are required when KEY_PROVIDER=vault',
      );
    }
    try {
      const parsed = new URL(vaultAddr);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('protocol');
    } catch {
      throw new Error('VAULT_ADDR must be a valid http or https URL');
    }
  }

  if (keyProvider === 'aws-kms') {
    if (!String(config.AWS_KMS_KEY_ID ?? '') || !String(config.AWS_KMS_WRAPPED_DEK ?? '')) {
      throw new Error(
        'AWS_KMS_KEY_ID and AWS_KMS_WRAPPED_DEK are required when KEY_PROVIDER=aws-kms',
      );
    }
  }

  if (!config.DATABASE_URL) {
    throw new Error('DATABASE_URL is required');
  }

  requireInteger(
    'LOGIN_RATE_LIMIT_MAX',
    config.LOGIN_RATE_LIMIT_MAX ?? DEFAULT_LOGIN_RATE_LIMIT_MAX,
    1,
    10_000,
  );
  requireInteger(
    'LOGIN_RATE_LIMIT_WINDOW_MINUTES',
    config.LOGIN_RATE_LIMIT_WINDOW_MINUTES ?? DEFAULT_LOGIN_RATE_LIMIT_WINDOW_MINUTES,
    1,
    1_440,
  );
  requireInteger(
    'LOGIN_MAX_FAILURES',
    config.LOGIN_MAX_FAILURES ?? DEFAULT_LOGIN_MAX_FAILURES,
    1,
    100,
  );
  requireInteger(
    'LOGIN_FAILURE_WINDOW_MINUTES',
    config.LOGIN_FAILURE_WINDOW_MINUTES ?? DEFAULT_LOGIN_FAILURE_WINDOW_MINUTES,
    1,
    1_440,
  );
  requireInteger(
    'AUTH_EVENT_RETENTION_DAYS',
    config.AUTH_EVENT_RETENTION_DAYS ?? DEFAULT_AUTH_EVENT_RETENTION_DAYS,
    0,
    3_650,
  );
  requireInteger(
    'AUDIT_LOG_RETENTION_DAYS',
    config.AUDIT_LOG_RETENTION_DAYS ?? 0,
    0,
    3_650,
  );
  requireInteger(
    'MFA_CHALLENGE_TTL_MINUTES',
    config.MFA_CHALLENGE_TTL_MINUTES ?? DEFAULT_MFA_CHALLENGE_TTL_MINUTES,
    1,
    60,
  );
  requireInteger(
    'MFA_PENDING_TTL_MINUTES',
    config.MFA_PENDING_TTL_MINUTES ?? DEFAULT_MFA_PENDING_TTL_MINUTES,
    1,
    120,
  );
  requireInteger(
    'MFA_MAX_ATTEMPTS',
    config.MFA_MAX_ATTEMPTS ?? DEFAULT_MFA_MAX_ATTEMPTS,
    1,
    20,
  );
  requireInteger(
    'SSO_STATE_TTL_MINUTES',
    config.SSO_STATE_TTL_MINUTES ?? DEFAULT_SSO_STATE_TTL_MINUTES,
    1,
    60,
  );
  if (config.APP_BASE_URL) {
    let parsed: URL;
    try {
      parsed = new URL(String(config.APP_BASE_URL));
    } catch {
      throw new Error('APP_BASE_URL must be a valid absolute URL');
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('APP_BASE_URL must use http or https');
    }
  }

  if (nodeEnv === 'production' && config.COOKIE_SECURE !== 'true') {
    throw new Error('COOKIE_SECURE=true is required when NODE_ENV=production');
  }

  const trustProxy = parseTrustProxy(config.TRUST_PROXY);
  if (nodeEnv === 'production' && !trustProxy) {
    throw new Error('TRUST_PROXY must be configured when NODE_ENV=production');
  }

  if (nodeEnv === 'production' && masterKey.toLowerCase() === EXAMPLE_MASTER_ENCRYPTION_KEY) {
    throw new Error('MASTER_ENCRYPTION_KEY cannot use the example key in production');
  }

  if (
    nodeEnv === 'production' &&
    fingerprintKey.toLowerCase() === EXAMPLE_MASTER_ENCRYPTION_KEY
  ) {
    throw new Error('FINGERPRINT_KEY cannot use the example key in production');
  }

  if (nodeEnv === 'production' && seedPassword === EXAMPLE_SEED_ADMIN_PASSWORD) {
    throw new Error('SEED_ADMIN_PASSWORD cannot use the example password in production');
  }

  if (nodeEnv === 'production' && !csrfSecret) {
    throw new Error('CSRF_SECRET must be set when NODE_ENV=production');
  }

  if (nodeEnv === 'production' && !mfaRecoveryPepper) {
    throw new Error('MFA_RECOVERY_PEPPER must be set when NODE_ENV=production');
  }

  return config;
}
