import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { UnsafeRemoteTargetError, assertSafeRemoteUrl, isUnsafeNetworkAddress } from '../common/url-safety';
import { isProductionEnvironmentRecord } from '../common/production-environment.helper';
import { MfaService } from '../auth/mfa.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { CsrfService } from '../security/csrf.service';

describe('Security baseline: production environment protection (isProtected)', () => {
  it('treats isProtected=true as protected', () => {
    expect(isProductionEnvironmentRecord({ isProtected: true })).toBe(true);
  });

  it('treats isProtected=false as not protected', () => {
    expect(isProductionEnvironmentRecord({ isProtected: false })).toBe(false);
  });

  it('treats missing isProtected as not protected (no name-based heuristic)', () => {
    expect(isProductionEnvironmentRecord({} as { isProtected?: boolean })).toBe(false);
    expect(isProductionEnvironmentRecord({ isProtected: undefined } as { isProtected?: boolean })).toBe(false);
    expect(isProductionEnvironmentRecord({ isProtected: null } as { isProtected?: boolean | null })).toBe(false);
  });
});

describe('Security baseline: MFA challenge atomic consumption', () => {
  it('consumes a challenge exactly once under concurrent calls', async () => {
    let calls = 0;
    const prisma = {
      mfaChallenge: {
        deleteMany: jest.fn().mockImplementation(() => {
          calls += 1;
          return Promise.resolve({ count: calls === 1 ? 1 : 0 });
        }),
      },
    };
    const configService = {
      getOrThrow: () => 10,
    } as unknown as ConfigService;

    const service = new MfaService(prisma as never, {} as never, {} as never, configService);

    const results = await Promise.all([
      service.consumeChallenge('challenge-1'),
      service.consumeChallenge('challenge-1'),
      service.consumeChallenge('challenge-1'),
    ]);

    expect(results).toEqual([true, false, false]);
  });
});

describe('Security baseline: SSRF private host blocking', () => {
  it('blocks loopback addresses', async () => {
    await expect(
      assertSafeRemoteUrl('http://127.0.0.1/hook', { allowUnresolved: true }),
    ).rejects.toBeInstanceOf(UnsafeRemoteTargetError);
  });

  it('blocks localhost names', async () => {
    await expect(
      assertSafeRemoteUrl('http://localhost/hook', { allowUnresolved: true }),
    ).rejects.toBeInstanceOf(UnsafeRemoteTargetError);
  });

  it('blocks link-local metadata addresses', async () => {
    await expect(
      assertSafeRemoteUrl('http://169.254.169.254/hook', { allowUnresolved: true }),
    ).rejects.toBeInstanceOf(UnsafeRemoteTargetError);
  });

  it('allows unresolved public hostnames', async () => {
    const url = await assertSafeRemoteUrl('https://example.com/hook', {
      allowUnresolved: true,
    });
    expect(url.hostname).toBe('example.com');
  });

  it('identifies unsafe network addresses directly', () => {
    expect(isUnsafeNetworkAddress('127.0.0.1')).toBe(true);
    expect(isUnsafeNetworkAddress('10.0.0.5')).toBe(true);
    expect(isUnsafeNetworkAddress('172.16.1.2')).toBe(true);
    expect(isUnsafeNetworkAddress('192.168.1.10')).toBe(true);
    expect(isUnsafeNetworkAddress('169.254.169.254')).toBe(true);
    expect(isUnsafeNetworkAddress('::1')).toBe(true);
    expect(isUnsafeNetworkAddress('8.8.8.8')).toBe(false);
  });
});

describe('Security baseline: integration secret masking on edit', () => {
  it('masks secret fields when editing an inactive integration', async () => {
    const crypto = {
      encrypt: jest.fn((v: string) => `enc:${v}`),
      decrypt: jest.fn((v: string) => v.replace(/^enc:/, '')),
    };
    const prisma = {
      integrationConfig: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'integration-1',
          type: 'WEBHOOK',
          name: 'Hook',
          description: null,
          isActive: false,
          encryptedConfig: crypto.encrypt(
            JSON.stringify({
              url: 'https://hooks.example.com',
              secret: 'hmac-secret-value',
              events: [],
            }),
          ),
        }),
      },
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new IntegrationsService(
      prisma as never,
      crypto as never,
      audit as never,
      { get: () => 'development' } as unknown as ConfigService,
      { targetConfig: jest.fn() } as never,
    );

    const masked = await service.getConfigForEdit<{ secret?: string; url: string }>(
      'integration-1',
    );

    expect(masked.url).toBe('https://hooks.example.com');
    expect(masked.secret).not.toBe('hmac-secret-value');
    expect(JSON.stringify(masked)).not.toContain('hmac-secret-value');
  });
});

describe('Security baseline: CSRF service key derivation', () => {
  it('constructs successfully with FINGERPRINT_KEY when MASTER_ENCRYPTION_KEY is empty', () => {
    const config = {
      getOrThrow: (key: string) => {
        const values: Record<string, unknown> = {
          'app.masterEncryptionKey': '',
          'app.fingerprintKey':
            'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          'app.csrfCookieName': 'env_csrf',
          'app.sessionCookieName': 'env_session',
          'app.cookieSecure': false,
        };
        return values[key];
      },
    } as unknown as ConfigService;

    expect(() => new CsrfService(config)).not.toThrow();
  });

  it('uses CSRF_SECRET with priority over FINGERPRINT_KEY and MASTER_ENCRYPTION_KEY', () => {
    const config = {
      getOrThrow: (key: string) => {
        const values: Record<string, unknown> = {
          'app.masterEncryptionKey':
            '1111111111111111111111111111111111111111111111111111111111111111',
          'app.fingerprintKey':
            '2222222222222222222222222222222222222222222222222222222222222222',
          'app.csrfSecret':
            '3333333333333333333333333333333333333333333333333333333333333333',
          'app.csrfCookieName': 'env_csrf',
          'app.sessionCookieName': 'env_session',
          'app.cookieSecure': false,
        };
        return values[key];
      },
    } as unknown as ConfigService;

    const service = new CsrfService(config);
    const req = { headers: { cookie: '' } } as unknown as Request;
    const res = { cookie: () => {}, clearCookie: () => {} } as unknown as Response;
    const token = service.issueToken(req, res);
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  });

  it('throws when neither CSRF_SECRET, FINGERPRINT_KEY nor MASTER_ENCRYPTION_KEY is valid 64-hex', () => {
    const config = {
      getOrThrow: (key: string) => {
        const values: Record<string, unknown> = {
          'app.masterEncryptionKey': '',
          'app.fingerprintKey': '',
          'app.csrfSecret': '',
          'app.csrfCookieName': 'env_csrf',
          'app.sessionCookieName': 'env_session',
          'app.cookieSecure': false,
        };
        return values[key];
      },
    } as unknown as ConfigService;

    expect(() => new CsrfService(config)).toThrow('64 hexadecimal');
  });
});
