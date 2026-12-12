import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SsoConfig, UserRole } from '../prisma/client';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import { CryptoService } from '../security/crypto.service';
import { PrismaService } from '../prisma/prisma.service';

export interface SsoPublicConfig {
  enabled: boolean;
  allowLocalLogin: boolean;
  providerName: string;
}

export interface SsoAdminConfig {
  enabled: boolean;
  providerName: string;
  issuer: string;
  clientId: string;
  clientSecretConfigured: boolean;
  tokenEndpointAuthMethod: string;
  redirectUri: string;
  scopes: string;
  allowLocalLogin: boolean;
  autoProvision: boolean;
  defaultRole: UserRole;
  adminGroupClaim: string;
  adminGroupValue: string;
  syncAdminRole: boolean;
}

export interface SsoConfigInput {
  enabled: boolean;
  providerName: string;
  issuer: string;
  clientId: string;
  clientSecret?: string;
  clearClientSecret?: boolean;
  tokenEndpointAuthMethod: string;
  redirectUri?: string;
  scopes: string;
  allowLocalLogin: boolean;
  autoProvision: boolean;
  defaultRole: UserRole;
  adminGroupClaim?: string;
  adminGroupValue?: string;
  syncAdminRole: boolean;
}

const SSO_CALLBACK_PATH = '/auth/oidc/callback';

@Injectable()
export class SsoConfigService {
  private readonly publicBaseUrl: string;
  private readonly nodeEnv: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    configService: ConfigService,
  ) {
    this.publicBaseUrl = configService.getOrThrow<string>('app.publicBaseUrl');
    this.nodeEnv = configService.getOrThrow<string>('app.nodeEnv');
  }

  async getConfig(): Promise<SsoConfig | null> {
    return this.prisma.ssoConfig.findUnique({ where: { id: 'default' } });
  }

  async getPublicConfig(): Promise<SsoPublicConfig> {
    const config = await this.getConfig();
    if (!config || !config.enabled) {
      return { enabled: false, allowLocalLogin: true, providerName: 'SSO' };
    }
    return {
      enabled: true,
      allowLocalLogin: config.allowLocalLogin,
      providerName: config.providerName || 'SSO',
    };
  }

  async getAdminConfig(): Promise<SsoAdminConfig> {
    const config = await this.getConfig();
    if (!config) {
      return {
        enabled: false,
        providerName: 'SSO',
        issuer: '',
        clientId: '',
        clientSecretConfigured: false,
        tokenEndpointAuthMethod: 'client_secret_basic',
        redirectUri: '',
        scopes: 'openid profile email',
        allowLocalLogin: true,
        autoProvision: false,
        defaultRole: UserRole.EDITOR,
        adminGroupClaim: '',
        adminGroupValue: '',
        syncAdminRole: true,
      };
    }
    return {
      enabled: config.enabled,
      providerName: config.providerName,
      issuer: config.issuer,
      clientId: config.clientId,
      clientSecretConfigured: Boolean(config.clientSecretEncrypted),
      tokenEndpointAuthMethod: config.tokenEndpointAuthMethod,
      redirectUri: config.redirectUri ?? '',
      scopes: config.scopes,
      allowLocalLogin: config.allowLocalLogin,
      autoProvision: config.autoProvision,
      defaultRole: config.defaultRole,
      adminGroupClaim: config.adminGroupClaim ?? '',
      adminGroupValue: config.adminGroupValue ?? '',
      syncAdminRole: config.syncAdminRole,
    };
  }

  async save(input: SsoConfigInput, actorUserId: string): Promise<void> {
    const issuer = input.issuer.trim();
    const clientId = input.clientId.trim();
    if (input.enabled && (!issuer || !clientId)) {
      throw new BadRequestException('Issuer y Client ID son obligatorios para activar SSO.');
    }
    if (issuer) this.assertAbsoluteUrl(issuer, 'Issuer');
    const redirectUri = input.redirectUri?.trim() || null;
    if (redirectUri) this.assertAbsoluteUrl(redirectUri, 'Redirect URI');
    if (input.enabled && this.nodeEnv === 'production' && !redirectUri && !this.publicBaseUrl) {
      throw new BadRequestException(
        'En producción configura APP_BASE_URL o un Redirect URI antes de activar SSO.',
      );
    }

    const scopes = this.normalizeScopes(input.scopes);
    const adminGroupClaim = input.adminGroupClaim?.trim() || null;
    const adminGroupValue = input.adminGroupValue?.trim() || null;
    if (Boolean(adminGroupClaim) !== Boolean(adminGroupValue)) {
      throw new BadRequestException(
        'El claim y el valor del grupo de administradores deben indicarse juntos.',
      );
    }

    const existing = await this.getConfig();
    let clientSecretEncrypted = existing?.clientSecretEncrypted ?? null;
    if (input.clearClientSecret) {
      clientSecretEncrypted = null;
    } else if (input.clientSecret?.trim()) {
      clientSecretEncrypted = this.crypto.encrypt(input.clientSecret.trim());
    }

    const data = {
      enabled: input.enabled,
      providerName: input.providerName.trim() || 'SSO',
      issuer,
      clientId,
      clientSecretEncrypted,
      tokenEndpointAuthMethod: input.tokenEndpointAuthMethod,
      redirectUri,
      scopes,
      allowLocalLogin: input.allowLocalLogin,
      autoProvision: input.autoProvision,
      defaultRole: input.defaultRole,
      adminGroupClaim,
      adminGroupValue,
      syncAdminRole: input.syncAdminRole,
    };

    await this.prisma.$transaction(async (transaction) => {
      await transaction.ssoConfig.upsert({
        where: { id: 'default' },
        create: { id: 'default', ...data },
        update: data,
      });
      await this.audit.record(transaction, {
        actorUserId,
        action: 'SSO_CONFIG_UPDATED',
        resourceType: 'SsoConfig',
        resourceId: 'default',
        metadata: {
          enabled: input.enabled,
          issuer,
          providerName: data.providerName,
        },
      });
    });
  }

  clientSecret(config: SsoConfig): string | undefined {
    if (!config.clientSecretEncrypted) return undefined;
    return this.crypto.decrypt(config.clientSecretEncrypted);
  }

  buildRedirectUri(config: SsoConfig, request: Request): string {
    if (config.redirectUri) return config.redirectUri;
    if (this.publicBaseUrl) return `${this.publicBaseUrl}${SSO_CALLBACK_PATH}`;
    if (this.nodeEnv === 'production') {
      throw new BadRequestException(
        'Configura APP_BASE_URL o el Redirect URI de SSO en producción.',
      );
    }
    const host = request.get('host');
    if (!host) throw new BadRequestException('No se pudo determinar el host para el callback SSO.');
    return `${request.protocol}://${host}${SSO_CALLBACK_PATH}`;
  }

  suggestedRedirectUri(request: Request): string {
    if (this.publicBaseUrl) return `${this.publicBaseUrl}${SSO_CALLBACK_PATH}`;
    const host = request.get('host');
    return host ? `${request.protocol}://${host}${SSO_CALLBACK_PATH}` : SSO_CALLBACK_PATH;
  }

  private normalizeScopes(value: string): string {
    const scopes = value
      .split(/\s+/)
      .map((scope) => scope.trim())
      .filter(Boolean);
    if (!scopes.includes('openid')) scopes.unshift('openid');
    return [...new Set(scopes)].join(' ');
  }

  private assertAbsoluteUrl(value: string, label: string): void {
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      throw new BadRequestException(`${label} debe ser una URL absoluta válida.`);
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new BadRequestException(`${label} debe usar http o https.`);
    }
  }
}
