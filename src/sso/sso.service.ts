import { BadRequestException, Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ExternalIdentity, SsoConfig, User, UserRole } from '../prisma/client';
import argon2 from 'argon2';
import type { Request } from 'express';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Issuer, generators } from 'openid-client';
import { assertSafeRemoteUrl, UnsafeRemoteTargetError } from '../common/url-safety';
import { CryptoService } from '../security/crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import { SsoConfigService } from './sso-config.service';

export class SsoLoginError extends Error {
  constructor(
    message: string,
    readonly email?: string,
  ) {
    super(message);
    this.name = 'SsoLoginError';
  }
}

export interface SsoStartResult {
  url: string;
  state: string;
  maxAgeMs: number;
}

interface SsoStatePayload {
  nonce: string;
  codeVerifier: string;
  redirectUri: string;
  returnTo?: string;
}

export interface SsoCallbackResult {
  user: User;
  redirectTo: string;
}

interface IssuerCacheEntry {
  issuer: Issuer;
  expiresAt: number;
}

const PROVIDER_PREFIX = 'oidc:';
const DISCOVERY_TTL_MS = 60 * 60 * 1000;

@Injectable()
export class SsoService implements OnModuleInit {
  private readonly stateTtlMs: number;
  private readonly allowPrivateTargets: boolean;
  private readonly nodeEnv: string;
  private readonly issuerCache = new Map<string, IssuerCacheEntry>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly configs: SsoConfigService,
    configService: ConfigService,
  ) {
    this.stateTtlMs =
      configService.getOrThrow<number>('app.ssoStateTtlMinutes') * 60_000;
    const read = (key: string): unknown => {
      const service = configService as unknown as { get?: (path: string) => unknown };
      if (typeof service.get === 'function') {
        try {
          const value = service.get(key);
          if (value !== undefined) return value;
        } catch {
          /* usar getOrThrow como alternativa */
        }
      }
      try {
        return configService.getOrThrow(key);
      } catch {
        return undefined;
      }
    };
    this.allowPrivateTargets = read('app.allowPrivateTargets') === true;
    this.nodeEnv = typeof read('app.nodeEnv') === 'string' ? String(read('app.nodeEnv')) : 'development';
  }

  async onModuleInit(): Promise<void> {
    await this.prisma.ssoLoginState
      .deleteMany({ where: { expiresAt: { lt: new Date() } } })
      .catch(() => undefined);
  }

  async start(request: Request, returnTo?: string): Promise<SsoStartResult> {
    const config = await this.requireEnabledConfig();
    const redirectUri = this.configs.buildRedirectUri(config, request);
    const client = await this.clientFor(config, redirectUri);

    await this.prisma.ssoLoginState
      .deleteMany({ where: { expiresAt: { lt: new Date() } } })
      .catch(() => undefined);

    const state = generators.state();
    const nonce = generators.nonce();
    const codeVerifier = generators.codeVerifier();
    const codeChallenge = generators.codeChallenge(codeVerifier);
    const expiresAt = new Date(Date.now() + this.stateTtlMs);

    const payload: SsoStatePayload = {
      nonce,
      codeVerifier,
      redirectUri,
      returnTo: safeReturnTo(returnTo),
    };
    await this.prisma.ssoLoginState.create({
      data: {
        stateHash: this.hashState(state),
        payloadEncrypted: this.crypto.encrypt(JSON.stringify(payload)),
        expiresAt,
      },
    });

    const url = client.authorizationUrl({
      scope: config.scopes,
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });

    return { url, state, maxAgeMs: this.stateTtlMs };
  }

  async callback(request: Request, cookieState: string | undefined): Promise<SsoCallbackResult> {
    const query = queryParams(request);
    const state = query.state;
    if (!state || !cookieState || !safeEqual(state, cookieState)) {
      throw new SsoLoginError('La sesión de SSO no es válida o expiró. Inténtalo de nuevo.');
    }

    const stored = await this.prisma.ssoLoginState.findUnique({
      where: { stateHash: this.hashState(state) },
    });
    if (!stored) {
      throw new SsoLoginError('La sesión de SSO no es válida o expiró. Inténtalo de nuevo.');
    }
    await this.prisma.ssoLoginState.delete({ where: { id: stored.id } }).catch(() => undefined);
    if (stored.expiresAt <= new Date()) {
      throw new SsoLoginError('La sesión de SSO expiró. Inténtalo de nuevo.');
    }

    if (query.error) {
      throw new SsoLoginError('El proveedor de identidad canceló o rechazó el acceso.');
    }

    let payload: SsoStatePayload;
    try {
      payload = JSON.parse(this.crypto.decrypt(stored.payloadEncrypted)) as SsoStatePayload;
    } catch {
      throw new SsoLoginError('No se pudo recuperar la sesión de SSO.');
    }

    const config = await this.requireEnabledConfig();
    const client = await this.clientFor(config, payload.redirectUri);

    let claims: Record<string, unknown>;
    try {
      const tokenSet = await client.callback(payload.redirectUri, query, {
        state,
        nonce: payload.nonce,
        code_verifier: payload.codeVerifier,
      });
      claims = tokenSet.claims() as Record<string, unknown>;
      try {
        const userinfo = await client.userinfo(tokenSet);
        if (userinfo && typeof userinfo === 'object') {
          claims = { ...claims, ...(userinfo as Record<string, unknown>) };
        }
      } catch {
        /* el proveedor puede no exponer userinfo; se usan los claims del token */
      }
    } catch {
      throw new SsoLoginError('No se pudo validar la respuesta del proveedor de identidad.');
    }

    const emailVerified = claims.email_verified === true || claims.email_verified === 'true';
    if (!emailVerified) {
      throw new SsoLoginError(
        'El proveedor no ha verificado el correo de la cuenta. No se puede iniciar sesión.',
      );
    }
    const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
    const subject = claims.sub === undefined || claims.sub === null ? '' : String(claims.sub);
    if (!email || !subject) {
      throw new SsoLoginError('El proveedor no devolvió un correo y un identificador válidos.');
    }

    const isAdmin = this.matchesAdminGroup(config, claims);
    const user = await this.resolveUser(config, subject, email, isAdmin);
    if (!user.isActive) {
      throw new SsoLoginError('La cuenta está inactiva.', email);
    }

    return {
      user,
      redirectTo: safeReturnTo(payload.returnTo) ?? '/dashboard',
    };
  }

  async testDiscovery(): Promise<{
    issuer: string;
    authorizationEndpoint: string;
    tokenEndpoint: string;
  }> {
    const config = await this.configs.getConfig();
    if (!config?.issuer) {
      throw new BadRequestException('Configura y guarda primero el Issuer.');
    }
    const issuer = await this.discover(config.issuer);
    return {
      issuer: issuer.metadata.issuer,
      authorizationEndpoint: issuer.metadata.authorization_endpoint ?? '',
      tokenEndpoint: issuer.metadata.token_endpoint ?? '',
    };
  }

  private async resolveUser(
    config: SsoConfig,
    subject: string,
    email: string,
    isAdminGroup: boolean,
  ): Promise<User> {
    const provider = `${PROVIDER_PREFIX}${config.issuer}`;

    const existingIdentity = await this.prisma.externalIdentity.findUnique({
      where: { provider_subject: { provider, subject } },
      include: { user: true },
    });
    if (existingIdentity) {
      await this.touchIdentity(existingIdentity, email);
      if (!existingIdentity.user.isActive) return existingIdentity.user;
      const syncedRole = await this.syncedRole(config, existingIdentity.user, isAdminGroup);
      if (syncedRole !== existingIdentity.user.role) {
        return this.prisma.user.update({
          where: { id: existingIdentity.user.id },
          data: { role: syncedRole },
        });
      }
      return existingIdentity.user;
    }

    const localUser = await this.prisma.user.findUnique({ where: { email } });
    if (!localUser && !config.autoProvision) {
      throw new SsoLoginError(
        'No existe una cuenta vinculada a este correo. Pide a un administrador que la cree o active el auto-provisionamiento.',
        email,
      );
    }

    if (localUser) {
      if (!localUser.isActive) return localUser;
      await this.linkIdentity(provider, subject, email, localUser.id);
      const syncedRole = await this.syncedRole(config, localUser, isAdminGroup);
      if (syncedRole !== localUser.role) {
        return this.prisma.user.update({
          where: { id: localUser.id },
          data: { role: syncedRole },
        });
      }
      return localUser;
    }

    const passwordHash = await argon2.hash(randomBytes(32).toString('hex'), {
      type: argon2.argon2id,
    });
    const initialRole =
      isAdminGroup && config.syncAdminRole ? UserRole.ADMIN : config.defaultRole;
    return this.prisma.$transaction(async (transaction) => {
      const user = await transaction.user.create({
        data: {
          email,
          passwordHash,
          role: initialRole,
          isActive: true,
        },
      });
      await transaction.externalIdentity.create({
        data: {
          provider,
          subject,
          userId: user.id,
          email,
          lastLoginAt: new Date(),
        },
      });
      return user;
    });
  }

  private async linkIdentity(
    provider: string,
    subject: string,
    email: string,
    userId: string,
  ): Promise<void> {
    await this.prisma.externalIdentity
      .create({
        data: { provider, subject, userId, email, lastLoginAt: new Date() },
      })
      .catch(async (error: unknown) => {
        const existing = await this.prisma.externalIdentity.findUnique({
          where: { provider_subject: { provider, subject } },
        });
        if (!existing || existing.userId !== userId) throw error;
        await this.touchIdentity(existing, email);
      });
  }

  private async touchIdentity(identity: ExternalIdentity, email: string): Promise<void> {
    await this.prisma.externalIdentity
      .update({
        where: { id: identity.id },
        data: { email, lastLoginAt: new Date() },
      })
      .catch(() => undefined);
  }

  private async syncedRole(
    config: SsoConfig,
    user: Pick<User, 'id' | 'role'>,
    isAdminGroup: boolean,
  ): Promise<UserRole> {
    if (!config.syncAdminRole) return user.role;
    if (isAdminGroup) return UserRole.ADMIN;
    if (user.role !== UserRole.ADMIN) return user.role;
    return config.defaultRole;
  }

  private matchesAdminGroup(config: SsoConfig, claims: Record<string, unknown>): boolean {
    if (!config.adminGroupClaim || !config.adminGroupValue) return false;
    const value = claims[config.adminGroupClaim];
    const groups = Array.isArray(value)
      ? value.map(String)
      : typeof value === 'string'
        ? value.split(/[,\s]+/).filter(Boolean)
        : [];
    return groups.includes(config.adminGroupValue);
  }

  private async requireEnabledConfig(): Promise<SsoConfig> {
    const config = await this.configs.getConfig();
    if (!config?.enabled) {
      throw new SsoLoginError('El inicio de sesión con SSO no está habilitado.');
    }
    if (!config.issuer || !config.clientId) {
      throw new SsoLoginError('La configuración SSO está incompleta.');
    }
    return config;
  }

  private async clientFor(config: SsoConfig, redirectUri: string) {
    const issuer = await this.discover(config.issuer);
    const clientSecret = this.configs.clientSecret(config);
    return new issuer.Client({
      client_id: config.clientId,
      ...(clientSecret ? { client_secret: clientSecret } : {}),
      token_endpoint_auth_method: (clientSecret
        ? config.tokenEndpointAuthMethod
        : 'none') as 'client_secret_basic' | 'client_secret_post' | 'none',
      redirect_uris: [redirectUri],
      response_types: ['code'],
    });
  }

  private async discover(issuerUrl: string): Promise<Issuer> {
    const cached = this.issuerCache.get(issuerUrl);
    if (cached && cached.expiresAt > Date.now()) return cached.issuer;

    try {
      await assertSafeRemoteUrl(issuerUrl, {
        allowPrivate: this.allowPrivateTargets,
        allowUnresolved: this.nodeEnv !== 'production',
      });
      const issuer = await Issuer.discover(issuerUrl);
      this.issuerCache.set(issuerUrl, {
        issuer,
        expiresAt: Date.now() + DISCOVERY_TTL_MS,
      });
      return issuer;
    } catch (error) {
      if (error instanceof UnsafeRemoteTargetError) {
        throw new SsoLoginError('El Issuer debe ser una URL pública válida.');
      }
      throw new SsoLoginError(
        'No se pudo contactar con el proveedor de identidad. Revisa el Issuer y la conectividad.',
      );
    }
  }

  private hashState(state: string): string {
    return createHash('sha256').update(state, 'utf8').digest('hex');
  }
}

export function safeReturnTo(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (/[\u0000-\u001f]/.test(value) || /%2f|%5c/i.test(value)) return undefined;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return undefined;
  return value;
}

function queryParams(request: Request): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(request.query)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === 'string') params[key] = first;
  }
  return params;
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
