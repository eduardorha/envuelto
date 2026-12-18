import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { PrismaClient, UserRole } from '../prisma/client';
import { createPrismaClient } from '../prisma/create-client';
import type { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { Issuer, generators } from 'openid-client';
import { AuditService } from '../audit/audit.service';
import { CryptoService } from '../security/crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import { SsoConfigService, type SsoConfigInput } from './sso-config.service';
import { SsoLoginError, SsoService, safeReturnTo } from './sso.service';

jest.mock('openid-client', () => ({
  Issuer: { discover: jest.fn() },
  generators: {
    state: jest.fn(),
    nonce: jest.fn(),
    codeVerifier: jest.fn(),
    codeChallenge: jest.fn(),
  },
}));

jest.setTimeout(60_000);

const KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const ISSUER = 'https://idp.example.com';
const REDIRECT_URI = 'https://app.example.com/auth/oidc/callback';

describe('safeReturnTo', () => {
  it('accepts only local paths', () => {
    expect(safeReturnTo('/projects')).toBe('/projects');
    expect(safeReturnTo('/admin/audit?page=2')).toBe('/admin/audit?page=2');
    expect(safeReturnTo('//evil.example.com')).toBeUndefined();
    expect(safeReturnTo('/\\evil.example.com')).toBeUndefined();
    expect(safeReturnTo('https://evil.example.com')).toBeUndefined();
    expect(safeReturnTo('/%2f%2fevil.example.com')).toBeUndefined();
    expect(safeReturnTo('/%5cevil.example.com')).toBeUndefined();
    expect(safeReturnTo('/projects\nSet-Cookie: x')).toBeUndefined();
    expect(safeReturnTo(42)).toBeUndefined();
  });
});

describe('SSO OIDC', () => {
  let root: string;
  let client: PrismaClient;
  let configs: SsoConfigService;
  let service: SsoService;
  let audit: { record: jest.Mock; recordAuthEvent: jest.Mock };
  let callbackClient: {
    authorizationUrl: jest.Mock;
    callback: jest.Mock;
    userinfo: jest.Mock;
  };
  let claims: Record<string, unknown>;
  let sequence = 0;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'envuelto-sso-test-'));
    const databasePath = join(root, 'sso.db');
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: `file:${databasePath}` },
      stdio: 'pipe',
    });
    client = createPrismaClient(`file:${databasePath}`);

    const configValues: Record<string, unknown> = {
      'app.nodeEnv': 'test',
      'app.publicBaseUrl': 'https://app.example.com',
      'app.ssoStateTtlMinutes': 10,
    };
    const configService = {
      getOrThrow: (key: string) => configValues[key],
    } as unknown as ConfigService;
    audit = {
      record: jest.fn().mockResolvedValue(undefined),
      recordAuthEvent: jest.fn().mockResolvedValue(undefined),
    };
    const crypto = new CryptoService({ getOrThrow: () => KEY } as unknown as ConfigService);
    configs = new SsoConfigService(
      client as unknown as PrismaService,
      crypto,
      audit as unknown as AuditService,
      configService,
    );
    service = new SsoService(
      client as unknown as PrismaService,
      crypto,
      configs,
      configService,
    );
  });

  afterAll(async () => {
    await client.$disconnect().catch(() => undefined);
    if (root) rmSync(root, { recursive: true, force: true });
  });

  beforeEach(async () => {
    sequence = 0;
    (generators.state as jest.Mock).mockImplementation(() => `state-${++sequence}`);
    (generators.nonce as jest.Mock).mockImplementation(() => `nonce-${++sequence}`);
    (generators.codeVerifier as jest.Mock).mockImplementation(() => `verifier-${++sequence}`);
    (generators.codeChallenge as jest.Mock).mockImplementation(() => `challenge-${++sequence}`);

    callbackClient = {
      authorizationUrl: jest.fn(() => 'https://idp.example.com/authorize?state=state-1'),
      callback: jest.fn(async () => ({ claims: () => claims })),
      userinfo: jest.fn(async () => claims),
    };
    (Issuer.discover as jest.Mock).mockResolvedValue({
      Client: jest.fn(() => callbackClient),
    });

    await client.ssoLoginState.deleteMany();
    await client.externalIdentity.deleteMany();
    await client.ssoConfig.upsert({
      where: { id: 'default' },
      create: {
        id: 'default',
        enabled: true,
        providerName: 'Test IdP',
        issuer: ISSUER,
        clientId: 'client-id',
        redirectUri: REDIRECT_URI,
        scopes: 'openid profile email',
        allowLocalLogin: true,
        autoProvision: false,
        defaultRole: UserRole.EDITOR,
        adminGroupClaim: 'groups',
        adminGroupValue: 'envuelto-admins',
        syncAdminRole: true,
      },
      update: {
        enabled: true,
        providerName: 'Test IdP',
        issuer: ISSUER,
        clientId: 'client-id',
        clientSecretEncrypted: null,
        redirectUri: REDIRECT_URI,
        scopes: 'openid profile email',
        allowLocalLogin: true,
        autoProvision: false,
        defaultRole: UserRole.EDITOR,
        adminGroupClaim: 'groups',
        adminGroupValue: 'envuelto-admins',
        syncAdminRole: true,
      },
    });
  });

  function request(query: Record<string, string> = {}): Request {
    return {
      query,
      headers: {},
      protocol: 'https',
      get: () => 'app.example.com',
    } as unknown as Request;
  }

  async function startFlow(returnTo?: string) {
    const started = await service.start(request(), returnTo);
    return service.callback(request({ state: started.state, code: 'code-1' }), started.state);
  }

  it('starts an authorization request with PKCE, nonce and bound state', async () => {
    const started = await service.start(request(), '/projects');

    expect(started.url).toContain('https://idp.example.com/authorize');
    expect(await client.ssoLoginState.count()).toBe(1);
    expect(callbackClient.authorizationUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        state: started.state,
        nonce: 'nonce-2',
        code_challenge: 'challenge-4',
        code_challenge_method: 'S256',
      }),
    );
  });

  it('links a verified email to an existing local user', async () => {
    const user = await client.user.create({
      data: { email: 'linked@example.com', passwordHash: 'unused', role: UserRole.EDITOR },
    });
    claims = { sub: 'subject-1', email: 'linked@example.com', email_verified: true };

    const result = await startFlow('/admin/audit');

    expect(result.redirectTo).toBe('/admin/audit');
    expect(result.user.id).toBe(user.id);
    const identity = await client.externalIdentity.findFirstOrThrow({ where: { userId: user.id } });
    expect(identity.provider).toBe(`oidc:${ISSUER}`);
    expect(identity.subject).toBe('subject-1');
  });

  it('rejects an email the provider has not verified', async () => {
    claims = { sub: 'subject-2', email: 'unverified@example.com', email_verified: false };

    await expect(startFlow()).rejects.toThrow('verificado');
  });

  it('demotes an existing admin when syncAdminRole is enabled and the IdP group is removed', async () => {
    const user = await client.user.create({
      data: { email: 'demote@example.com', passwordHash: 'unused', role: UserRole.ADMIN },
    });
    claims = { sub: 'subject-demote', email: 'demote@example.com', email_verified: true, groups: [] };

    const result = await startFlow();

    expect(result.user.id).toBe(user.id);
    expect(result.user.role).toBe(UserRole.EDITOR);
    const stored = await client.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.role).toBe(UserRole.EDITOR);
  });

  it('rejects an unknown account when auto-provisioning is disabled', async () => {
    claims = { sub: 'subject-3', email: 'missing@example.com', email_verified: true };

    await expect(startFlow()).rejects.toThrow(SsoLoginError);
    expect(await client.user.count({ where: { email: 'missing@example.com' } })).toBe(0);
  });

  it('auto-provisions a user and promotes to admin from the configured group', async () => {
    await client.ssoConfig.update({
      where: { id: 'default' },
      data: { autoProvision: true, defaultRole: UserRole.EDITOR },
    });
    claims = {
      sub: 'subject-4',
      email: 'new-admin@example.com',
      email_verified: true,
      groups: ['team', 'envuelto-admins'],
    };

    const result = await startFlow();

    expect(result.user.email).toBe('new-admin@example.com');
    expect(result.user.role).toBe(UserRole.ADMIN);
    expect(
      await client.externalIdentity.count({ where: { subject: 'subject-4' } }),
    ).toBe(1);
  });

  it('does not reuse an authorization state twice', async () => {
    const user = await client.user.create({
      data: { email: 'reuse@example.com', passwordHash: 'unused', role: UserRole.EDITOR },
    });
    claims = { sub: 'subject-5', email: 'reuse@example.com', email_verified: true };
    const started = await service.start(request());

    await service.callback(request({ state: started.state, code: 'code-1' }), started.state);
    await expect(
      service.callback(request({ state: started.state, code: 'code-2' }), started.state),
    ).rejects.toThrow('no es válida');
    expect(await client.user.count({ where: { id: user.id } })).toBe(1);
  });

  it('rejects a callback whose state does not match the browser cookie', async () => {
    const started = await service.start(request());
    await expect(
      service.callback(request({ state: started.state, code: 'code-1' }), 'different-state'),
    ).rejects.toThrow('no es válida');
  });

  it('saves and encrypts the client secret without exposing it', async () => {
    const admin = await client.user.create({
      data: { email: 'admin@example.com', passwordHash: 'unused', role: UserRole.ADMIN },
    });
    const input: SsoConfigInput = {
      enabled: true,
      providerName: 'Keycloak',
      issuer: ISSUER,
      clientId: 'client-id',
      clientSecret: 'super-secret-value',
      tokenEndpointAuthMethod: 'client_secret_basic',
      redirectUri: REDIRECT_URI,
      scopes: 'profile email',
      allowLocalLogin: false,
      autoProvision: true,
      defaultRole: UserRole.EDITOR,
      adminGroupClaim: 'groups',
      adminGroupValue: 'admins',
      syncAdminRole: true,
    };

    await configs.save(input, admin.id);

    const stored = await client.ssoConfig.findUniqueOrThrow({ where: { id: 'default' } });
    expect(stored.clientSecretEncrypted).not.toContain('super-secret-value');
    expect(configs.clientSecret(stored)).toBe('super-secret-value');
    expect(stored.scopes).toBe('openid profile email');
    expect((await configs.getAdminConfig()).clientSecretConfigured).toBe(true);

    await configs.save({ ...input, clientSecret: undefined }, admin.id);
    const kept = await client.ssoConfig.findUniqueOrThrow({ where: { id: 'default' } });
    expect(configs.clientSecret(kept)).toBe('super-secret-value');

    await configs.save({ ...input, clearClientSecret: true }, admin.id);
    const cleared = await client.ssoConfig.findUniqueOrThrow({ where: { id: 'default' } });
    expect(cleared.clientSecretEncrypted).toBeNull();
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'SSO_CONFIG_UPDATED' }),
    );
  });
});
