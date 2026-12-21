import {
  DEFAULT_AUTH_EVENT_RETENTION_DAYS,
  DEFAULT_LOGIN_MAX_FAILURES,
  DEFAULT_LOGIN_RATE_LIMIT_MAX,
  DEFAULT_MFA_CHALLENGE_TTL_MINUTES,
  DEFAULT_MFA_MAX_ATTEMPTS,
  DEFAULT_MFA_PENDING_TTL_MINUTES,
  DEFAULT_SSO_STATE_TTL_MINUTES,
  EXAMPLE_MASTER_ENCRYPTION_KEY,
  EXAMPLE_SEED_ADMIN_PASSWORD,
  parseEncryptionKeys,
  parseKeyProvider,
  parseMasterKeyId,
  parseTrustProxy,
  validateConfiguration,
} from './configuration';

const VALID_KEY = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

function baseConfig(overrides: Record<string, unknown> = {}) {
  return {
    NODE_ENV: 'development',
    PORT: '3020',
    DATABASE_URL: 'file:../data/environment.db',
    SESSION_TTL_DAYS: '7',
    COOKIE_SECURE: 'false',
    MASTER_ENCRYPTION_KEY: VALID_KEY,
    BACKUP_MAX_SIZE_MB: '512',
    SEED_ADMIN_PASSWORD: 'A-different-password',
    ...overrides,
  };
}

describe('validateConfiguration', () => {
  it('accepts a valid development configuration with the example key', () => {
    expect(() => validateConfiguration(baseConfig({ MASTER_ENCRYPTION_KEY: EXAMPLE_MASTER_ENCRYPTION_KEY }))).not.toThrow();
  });

  it('rejects the example master key in production', () => {
    expect(() =>
      validateConfiguration(
        baseConfig({
          NODE_ENV: 'production',
          COOKIE_SECURE: 'true',
          TRUST_PROXY: '1',
          MASTER_ENCRYPTION_KEY: EXAMPLE_MASTER_ENCRYPTION_KEY,
        }),
      ),
    ).toThrow('example key');
  });

  it('rejects the default seed password in production', () => {
    expect(() =>
      validateConfiguration(
        baseConfig({
          NODE_ENV: 'production',
          COOKIE_SECURE: 'true',
          TRUST_PROXY: '1',
          SEED_ADMIN_PASSWORD: EXAMPLE_SEED_ADMIN_PASSWORD,
        }),
      ),
    ).toThrow('SEED_ADMIN_PASSWORD');
  });

  it('requires secure cookies in production', () => {
    expect(() =>
      validateConfiguration(baseConfig({ NODE_ENV: 'production', COOKIE_SECURE: 'false' })),
    ).toThrow('COOKIE_SECURE=true');
  });

  it('rejects malformed master keys', () => {
    expect(() =>
      validateConfiguration(baseConfig({ MASTER_ENCRYPTION_KEY: 'not-a-key' })),
    ).toThrow('64 hexadecimal');
  });

  it('rejects invalid login and proxy settings', () => {
    expect(() => validateConfiguration(baseConfig({ LOGIN_RATE_LIMIT_MAX: '0' }))).toThrow(
      'LOGIN_RATE_LIMIT_MAX',
    );
    expect(() => validateConfiguration(baseConfig({ TRUST_PROXY: 'true' }))).toThrow(
      'TRUST_PROXY=true',
    );
    expect(() => validateConfiguration(baseConfig({ TRUST_PROXY: 'not-a-proxy' }))).toThrow(
      'TRUST_PROXY',
    );
  });

  it('uses safe login defaults', () => {
    expect(DEFAULT_LOGIN_RATE_LIMIT_MAX).toBe(10);
    expect(DEFAULT_LOGIN_MAX_FAILURES).toBe(5);
    expect(DEFAULT_AUTH_EVENT_RETENTION_DAYS).toBe(90);
    expect(DEFAULT_MFA_CHALLENGE_TTL_MINUTES).toBe(10);
    expect(DEFAULT_MFA_PENDING_TTL_MINUTES).toBe(15);
    expect(DEFAULT_MFA_MAX_ATTEMPTS).toBe(5);
    expect(DEFAULT_SSO_STATE_TTL_MINUTES).toBe(10);
  });

  it('validates MFA and SSO settings', () => {
    expect(() => validateConfiguration(baseConfig({ MFA_MAX_ATTEMPTS: '0' }))).toThrow(
      'MFA_MAX_ATTEMPTS',
    );
    expect(() =>
      validateConfiguration(baseConfig({ MFA_CHALLENGE_TTL_MINUTES: '61' })),
    ).toThrow('MFA_CHALLENGE_TTL_MINUTES');
    expect(() =>
      validateConfiguration(
        baseConfig({
          MFA_MAX_ATTEMPTS: '7',
          MFA_CHALLENGE_TTL_MINUTES: '5',
          MFA_PENDING_TTL_MINUTES: '20',
        }),
      ),
    ).not.toThrow();
    expect(() => validateConfiguration(baseConfig({ SSO_STATE_TTL_MINUTES: '0' }))).toThrow(
      'SSO_STATE_TTL_MINUTES',
    );
    expect(() => validateConfiguration(baseConfig({ APP_BASE_URL: 'not-a-url' }))).toThrow(
      'APP_BASE_URL',
    );
    expect(() =>
      validateConfiguration(baseConfig({ APP_BASE_URL: 'ftp://app.example.com' })),
    ).toThrow('http or https');
    expect(() =>
      validateConfiguration(baseConfig({ APP_BASE_URL: 'https://app.example.com' })),
    ).not.toThrow();
  });

  it('validates the encryption keyring and external providers', () => {
    expect(() =>
      validateConfiguration(
        baseConfig({
          MASTER_ENCRYPTION_KEY_ID: '2026-12',
          MASTER_ENCRYPTION_KEYS: JSON.stringify({ k0: 'b'.repeat(64) }),
        }),
      ),
    ).not.toThrow();
    expect(() =>
      validateConfiguration(baseConfig({ MASTER_ENCRYPTION_KEYS: 'not-json' })),
    ).toThrow('MASTER_ENCRYPTION_KEYS');
    expect(() =>
      validateConfiguration(baseConfig({ KEY_PROVIDER: 'unknown' })),
    ).toThrow('KEY_PROVIDER');
    expect(() =>
      validateConfiguration(
        baseConfig({
          KEY_PROVIDER: 'vault',
          MASTER_ENCRYPTION_KEY: '',
          FINGERPRINT_KEY: 'f'.repeat(64),
        }),
      ),
    ).toThrow('VAULT_ADDR');
    expect(() =>
      validateConfiguration(
        baseConfig({
          KEY_PROVIDER: 'aws-kms',
          MASTER_ENCRYPTION_KEY: '',
          FINGERPRINT_KEY: 'f'.repeat(64),
        }),
      ),
    ).toThrow('AWS_KMS_KEY_ID');
  });

  it('parses key ids, providers and old keys', () => {
    expect(parseMasterKeyId(undefined)).toBe('k1');
    expect(() => parseMasterKeyId('bad key')).toThrow('MASTER_ENCRYPTION_KEY_ID');
    expect(parseKeyProvider(undefined)).toBe('local');
    expect(parseKeyProvider('vault')).toBe('vault');
    expect(parseEncryptionKeys(undefined)).toEqual({});
    expect(parseEncryptionKeys(JSON.stringify({ k0: 'a'.repeat(64) }))).toEqual({
      k0: 'a'.repeat(64),
    });
    expect(() =>
      parseEncryptionKeys(JSON.stringify({ 'bad key': 'a'.repeat(64) })),
    ).toThrow('invalid key id');
  });

  it('accepts disabling auth event retention and rejects invalid values', () => {
    expect(() => validateConfiguration(baseConfig({ AUTH_EVENT_RETENTION_DAYS: '0' }))).not.toThrow();
    expect(() => validateConfiguration(baseConfig({ AUTH_EVENT_RETENTION_DAYS: '-1' }))).toThrow(
      'AUTH_EVENT_RETENTION_DAYS',
    );
  });
});

describe('parseTrustProxy', () => {
  it('defaults to false', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('')).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
  });

  it('accepts a hop count', () => {
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('3')).toBe(3);
  });

  it('accepts named ranges and explicit addresses', () => {
    expect(parseTrustProxy('loopback')).toBe('loopback');
    expect(parseTrustProxy('loopback,10.0.0.0/8,192.168.1.10')).toEqual([
      'loopback',
      '10.0.0.0/8',
      '192.168.1.10',
    ]);
  });

  it('rejects unsafe or invalid values', () => {
    expect(() => parseTrustProxy('true')).toThrow('TRUST_PROXY=true');
    expect(() => parseTrustProxy('0')).toThrow('between 1 and 10');
    expect(() => parseTrustProxy('nginx')).toThrow('invalid proxy address');
  });
});
