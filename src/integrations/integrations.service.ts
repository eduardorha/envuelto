import { BadGatewayException, BadRequestException, HttpException, Injectable, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IntegrationOperation, IntegrationRunStatus, IntegrationType, Prisma } from '../prisma/client';
import { S3Client, HeadBucketCommand } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { google } from 'googleapis';
import nodemailer from 'nodemailer';
import { Readable } from 'node:stream';
import { createHmac, randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { isUnsafeHostnameLiteral, UnsafeRemoteTargetError, assertSafeHost, assertSafeRemoteUrl } from '../common/url-safety';
import { CryptoService } from '../security/crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  DEFAULT_NOTIFICATION_EVENTS,
  isNotificationType,
  type GoogleDriveIntegrationConfig,
  type IntegrationConfig,
  type S3IntegrationConfig,
  type SlackIntegrationConfig,
  type SmtpIntegrationConfig,
  type TeamsIntegrationConfig,
  type WebhookIntegrationConfig,
} from './integration.types';

const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'];
export const INTEGRATION_SECRET_MASK = '********';
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const OAUTH_CLEANUP_INTERVAL_MS = 10 * 60 * 1000;

const SECRET_FIELDS: Record<IntegrationType, string[]> = {
  [IntegrationType.S3]: ['secretAccessKey'],
  [IntegrationType.GOOGLE_DRIVE]: ['clientSecret', 'refreshToken'],
  [IntegrationType.SMTP]: ['password'],
  [IntegrationType.WEBHOOK]: ['secret'],
  [IntegrationType.SLACK]: [],
  [IntegrationType.TEAMS]: [],
};

interface TargetInput {
  scopeType: string;
  projectId?: string;
  environmentId?: string;
  config?: unknown;
}

@Injectable()
export class IntegrationsService implements OnModuleInit, OnModuleDestroy {
  private readonly oauthStates = new Map<string, { expiresAt: number; userId: string; integrationId: string }>();
  private cleanupTimer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    // Purgar estados OAuth expirados para que el mapa no crezca sin límite.
    this.cleanupTimer = setInterval(
      () => this.purgeExpiredOAuthStates(),
      OAUTH_CLEANUP_INTERVAL_MS,
    );
    this.cleanupTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
  }

  purgeExpiredOAuthStates(now = Date.now()): number {
    let removed = 0;
    for (const [state, pending] of this.oauthStates) {
      if (pending.expiresAt <= now) {
        this.oauthStates.delete(state);
        removed += 1;
      }
    }
    return removed;
  }

  async list() {
    return this.prisma.integrationConfig.findMany({
      select: {
        id: true,
        type: true,
        name: true,
        description: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { targets: true } },
      },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
    });
  }

  async get(id: string) {
    const integration = await this.prisma.integrationConfig.findUnique({ where: { id } });
    if (!integration) throw new NotFoundException('Integración no encontrada');
    return integration;
  }

  async create(type: IntegrationType, name: string, rawConfig: unknown, description?: string) {
    const config = this.validateAndNormalize(type, rawConfig);
    return this.prisma.integrationConfig.create({
      data: {
        type,
        name: name.trim(),
        description: description?.trim() || null,
        encryptedConfig: this.crypto.encrypt(JSON.stringify(config)),
      },
    });
  }

  async update(id: string, name: string, rawConfig: unknown, description?: string) {
    const current = await this.get(id);
    const existing = this.parseConfig(current.encryptedConfig);
    const merged = this.restoreSecrets(current.type, rawConfig, existing);
    const config = this.validateAndNormalize(current.type, merged);
    return this.prisma.integrationConfig.update({
      where: { id },
      data: {
        name: name.trim(),
        description: description?.trim() || null,
        encryptedConfig: this.crypto.encrypt(JSON.stringify(config)),
      },
    });
  }

  async remove(id: string): Promise<void> {
    await this.get(id);
    await this.prisma.integrationConfig.delete({ where: { id } });
  }

  async setActive(id: string, isActive: boolean) {
    await this.get(id);
    return this.prisma.integrationConfig.update({ where: { id }, data: { isActive } });
  }

  async getConfig<T extends IntegrationConfig>(integrationId: string): Promise<T> {
    const record = await this.get(integrationId);
    if (!record.isActive) throw new NotFoundException('La integración está inactiva');
    return JSON.parse(this.crypto.decrypt(record.encryptedConfig)) as T;
  }

  /** Returns the integration configuration even when inactive, with secret fields masked. */
  async getConfigForEdit<T extends IntegrationConfig>(integrationId: string): Promise<T> {
    const record = await this.get(integrationId);
    const config = this.parseConfig(record.encryptedConfig);
    return this.maskSecrets(record.type, config) as T;
  }

  private parseConfig(encryptedConfig: string): Record<string, unknown> {
    try {
      const parsed = JSON.parse(this.crypto.decrypt(encryptedConfig)) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }

  private maskSecrets(type: IntegrationType, config: Record<string, unknown>): Record<string, unknown> {
    const masked: Record<string, unknown> = { ...config };
    for (const field of SECRET_FIELDS[type] ?? []) {
      if (typeof masked[field] === 'string' && masked[field]) {
        masked[field] = INTEGRATION_SECRET_MASK;
      }
    }
    if (type === IntegrationType.GOOGLE_DRIVE && masked.serviceAccountJson !== undefined) {
      masked.serviceAccountJson = this.maskServiceAccount(masked.serviceAccountJson);
    }
    return masked;
  }

  private maskServiceAccount(value: unknown): unknown {
    const apply = (entry: Record<string, unknown>): Record<string, unknown> => ({
      ...entry,
      ...(typeof entry.private_key === 'string' && entry.private_key
        ? { private_key: INTEGRATION_SECRET_MASK }
        : {}),
    });
    if (typeof value === 'string') {
      try {
        const parsed = JSON.parse(value) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return JSON.stringify(apply(parsed as Record<string, unknown>));
        }
      } catch {
        return value;
      }
      return value;
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return apply(value as Record<string, unknown>);
    }
    return value;
  }

  private restoreSecrets(type: IntegrationType, rawConfig: unknown, existing: Record<string, unknown>): unknown {
    if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) return rawConfig;
    const incoming: Record<string, unknown> = { ...(rawConfig as Record<string, unknown>) };
    for (const field of SECRET_FIELDS[type] ?? []) {
      const value = incoming[field];
      if (
        (value === undefined || value === null || value === '' || value === INTEGRATION_SECRET_MASK) &&
        typeof existing[field] === 'string' &&
        existing[field]
      ) {
        incoming[field] = existing[field];
      }
    }
    if (type === IntegrationType.GOOGLE_DRIVE) {
      incoming.serviceAccountJson = this.restoreServiceAccount(incoming.serviceAccountJson, existing.serviceAccountJson);
    }
    return incoming;
  }

  private restoreServiceAccount(incoming: unknown, existing: unknown): unknown {
    if (incoming === undefined || incoming === null) return existing ?? incoming;
    const merge = (next: Record<string, unknown>, previous: Record<string, unknown>): Record<string, unknown> => {
      const privateKey = next.private_key;
      if (
        (privateKey === undefined || privateKey === null || privateKey === '' || privateKey === INTEGRATION_SECRET_MASK) &&
        typeof previous.private_key === 'string' &&
        previous.private_key
      ) {
        return { ...next, private_key: previous.private_key };
      }
      return next;
    };
    if (typeof incoming === 'object' && !Array.isArray(incoming)) {
      const previous = existing && typeof existing === 'object' && !Array.isArray(existing)
        ? (existing as Record<string, unknown>)
        : {};
      return merge(incoming as Record<string, unknown>, previous);
    }
    if (typeof incoming === 'string') {
      try {
        const parsed = JSON.parse(incoming) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          let previous: Record<string, unknown> = {};
          if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
            previous = existing as Record<string, unknown>;
          } else if (typeof existing === 'string') {
            try {
              const prevParsed = JSON.parse(existing) as unknown;
              if (prevParsed && typeof prevParsed === 'object' && !Array.isArray(prevParsed)) {
                previous = prevParsed as Record<string, unknown>;
              }
            } catch {
              previous = {};
            }
          }
          return JSON.stringify(merge(parsed as Record<string, unknown>, previous));
        }
      } catch {
        return incoming;
      }
    }
    return incoming;
  }

  async test(integrationId: string, requestedById?: string): Promise<string> {
    const record = await this.get(integrationId);
    const config = (await this.getConfig(integrationId)) as IntegrationConfig;
    let message: string;

    try {
      if (record.type === IntegrationType.S3) {
        const s3 = config as S3IntegrationConfig;
        await this.assertS3Endpoint(s3);
        const client = this.createS3Client(s3);
        await client.send(new HeadBucketCommand({ Bucket: s3.bucket }));
        message = `S3 bucket ${s3.bucket} is reachable`;
      } else if (record.type === IntegrationType.SMTP) {
        const smtp = config as SmtpIntegrationConfig;
        await this.assertSafeHostRuntime(smtp.host);
        const transporter = nodemailer.createTransport({
          host: smtp.host,
          port: smtp.port,
          secure: smtp.secure,
          auth: { user: smtp.user, pass: smtp.password },
        });
        await transporter.verify();
        message = `SMTP ${smtp.host}:${smtp.port} is reachable`;
      } else if (record.type === IntegrationType.GOOGLE_DRIVE) {
        const drive = this.createDriveClient(config as GoogleDriveIntegrationConfig);
        const response = await drive.about.get({ fields: 'user(emailAddress,displayName)' });
        message = `Google Drive authenticated as ${response.data.user?.emailAddress ?? 'configured account'}`;
      } else if (record.type === IntegrationType.WEBHOOK) {
        await this.sendTestNotification(record.type, config);
        message = 'Webhook de prueba enviado correctamente';
      } else if (record.type === IntegrationType.SLACK) {
        await this.sendTestNotification(record.type, config);
        message = 'Mensaje de prueba enviado a Slack';
      } else if (record.type === IntegrationType.TEAMS) {
        await this.sendTestNotification(record.type, config);
        message = 'Mensaje de prueba enviado a Teams';
      } else {
        throw new BadRequestException(`Tipo de integración no soportado: ${record.type}`);
      }
      if (requestedById) {
        await this.recordRun({
          integrationId,
          operation: IntegrationOperation.TEST,
          status: IntegrationRunStatus.SUCCEEDED,
          requestedById,
          destination: record.name,
        });
      }
      return message;
    } catch (error: unknown) {
      if (requestedById) {
        await this.recordRun({
          integrationId,
          operation: IntegrationOperation.TEST,
          status: IntegrationRunStatus.FAILED,
          requestedById,
          errorMessage: this.errorMessage(record.type, error),
        });
      }
      if (error instanceof HttpException) throw error;
      throw new BadGatewayException(this.errorMessage(record.type, error));
    }
  }

  async deliver(
    typeOrId: IntegrationType | string,
    projectId: string,
    environmentId: string,
    requestedById: string,
    content: string | Readable,
    filename: string,
    recipient?: string,
  ): Promise<{ destination: string; deliveryId: string }> {
    const integration = await this.resolveIntegration(typeOrId);
    if (isNotificationType(integration.type)) {
      throw new BadRequestException('Esta integración solo envía notificaciones, no archivos .env');
    }
    const environment = await this.prisma.environment.findFirst({
      where: { id: environmentId, projectId },
      include: { project: true },
    });
    if (!environment) throw new NotFoundException('Environment not found');
    const version = await this.prisma.environmentVersion.findFirst({
      where: { environmentId },
      orderBy: { versionNumber: 'desc' },
    });
    const delivery = await this.prisma.deliveryRecord.create({
      data: {
        environmentId,
        versionId: version?.id,
        requestedById,
        type: this.toDeliveryType(integration.type),
        destination: recipient ?? integration.type,
        status: 'PENDING',
      },
    });

    try {
      const config = (await this.getConfig(integration.id)) as IntegrationConfig;
      const targetConfig = await this.targetConfig(integration.id, projectId, environmentId);
      let destination: string;
      if (integration.type === IntegrationType.S3) {
        const s3 = config as S3IntegrationConfig;
        const prefix = typeof targetConfig.prefix === 'string' ? targetConfig.prefix : s3.prefix;
        destination = await this.deliverS3(content, filename, environment.name, { ...s3, prefix });
      } else if (integration.type === IntegrationType.GOOGLE_DRIVE) {
        const drive = config as GoogleDriveIntegrationConfig;
        const folderId = typeof targetConfig.folderId === 'string' ? targetConfig.folderId : drive.folderId;
        destination = await this.deliverDrive(content, filename, { ...drive, folderId });
      } else if (integration.type === IntegrationType.SMTP) {
        if (!recipient) throw new BadRequestException('Email recipient is required');
        destination = await this.deliverEmail(content, filename, recipient, config as SmtpIntegrationConfig);
      } else {
        throw new BadRequestException(`Tipo de integración no soportado: ${integration.type}`);
      }
      await this.prisma.deliveryRecord.update({
        where: { id: delivery.id },
        data: { status: 'SUCCEEDED', destination },
      });
      await this.audit.record(this.prisma, {
        actorUserId: requestedById,
        projectId,
        environmentId,
        action: 'DELIVERY_SUCCEEDED',
        resourceType: 'DeliveryRecord',
        resourceId: delivery.id,
        metadata: { type: integration.type, destination },
      });
      return { destination, deliveryId: delivery.id };
    } catch (error: unknown) {
      const message = this.errorMessage(integration.type, error);
      await this.prisma.deliveryRecord.update({
        where: { id: delivery.id },
        data: { status: 'FAILED', errorMessage: message },
      });
      if (error instanceof HttpException) throw error;
      throw new BadGatewayException(message);
    }
  }

  async notifyEvent(
    event: string,
    projectId: string,
    environmentId: string,
    actorId: string,
    actorEmail?: string,
  ): Promise<void> {
    const integrations = await this.prisma.integrationConfig.findMany({
      where: { isActive: true, type: { in: [IntegrationType.WEBHOOK, IntegrationType.SLACK, IntegrationType.TEAMS] } },
    });
    if (!integrations.length) return;

    const [project, environment] = await Promise.all([
      this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true, name: true, slug: true } }),
      this.prisma.environment.findUnique({ where: { id: environmentId }, select: { id: true, name: true, label: true } }),
    ]);

    for (const integration of integrations) {
      let config: IntegrationConfig;
      try {
        config = JSON.parse(this.crypto.decrypt(integration.encryptedConfig)) as IntegrationConfig;
      } catch {
        continue;
      }
      const events =
        'events' in config && Array.isArray(config.events) && config.events.length
          ? config.events
          : [...DEFAULT_NOTIFICATION_EVENTS];
      if (!events.includes(event)) continue;

      const destination =
        integration.type === IntegrationType.WEBHOOK
          ? (config as WebhookIntegrationConfig).url
          : (config as SlackIntegrationConfig | TeamsIntegrationConfig).webhookUrl;

      try {
        await this.sendNotification(integration.type, config, {
          event,
          project,
          environment,
          actorEmail,
        });
        await this.recordRun({
          integrationId: integration.id,
          operation: IntegrationOperation.NOTIFY,
          status: IntegrationRunStatus.SUCCEEDED,
          projectId,
          environmentId,
          requestedById: actorId,
          destination,
          metadata: { event },
        });
      } catch (error: unknown) {
        await this.recordRun({
          integrationId: integration.id,
          operation: IntegrationOperation.NOTIFY,
          status: IntegrationRunStatus.FAILED,
          projectId,
          environmentId,
          requestedById: actorId,
          destination,
          errorMessage: this.errorMessage(integration.type, error),
          metadata: { event },
        });
      }
    }
  }

  async listTargets(integrationId: string) {
    await this.get(integrationId);
    return this.prisma.integrationTarget.findMany({
      where: { integrationId },
      include: {
        project: { select: { id: true, name: true, slug: true } },
        environment: { select: { id: true, name: true, label: true } },
      },
      orderBy: [{ scopeType: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async listProjectsWithEnvironments() {
    return this.prisma.project.findMany({
      select: {
        id: true,
        name: true,
        slug: true,
        workspace: { select: { name: true } },
        environments: {
          select: { id: true, name: true, label: true, position: true },
          orderBy: [{ position: 'asc' }, { name: 'asc' }],
        },
      },
      orderBy: { name: 'asc' },
    });
  }

  async createTarget(integrationId: string, input: TargetInput) {
    const integration = await this.get(integrationId);
    const scopeType = input.scopeType as 'GLOBAL' | 'PROJECT' | 'ENVIRONMENT';
    if (!['GLOBAL', 'PROJECT', 'ENVIRONMENT'].includes(scopeType)) {
      throw new BadRequestException('scopeType debe ser GLOBAL, PROJECT o ENVIRONMENT');
    }
    let projectId: string | null = null;
    let environmentId: string | null = null;
    let scopeKey: string;

    if (scopeType === 'GLOBAL') {
      scopeKey = 'GLOBAL';
    } else if (scopeType === 'PROJECT') {
      if (!input.projectId) throw new BadRequestException('Selecciona un proyecto para el destino');
      const project = await this.prisma.project.findUnique({ where: { id: input.projectId }, select: { id: true } });
      if (!project) throw new NotFoundException('Project not found');
      projectId = project.id;
      scopeKey = `project:${project.id}`;
    } else {
      if (!input.environmentId) throw new BadRequestException('Selecciona un ambiente para el destino');
      const environment = await this.prisma.environment.findUnique({
        where: { id: input.environmentId },
        select: { id: true, projectId: true },
      });
      if (!environment) throw new NotFoundException('Environment not found');
      projectId = environment.projectId;
      environmentId = environment.id;
      scopeKey = `environment:${environment.id}`;
    }

    const targetConfig =
      input.config === undefined || input.config === null
        ? undefined
        : typeof input.config === 'object'
          ? (input.config as Prisma.InputJsonValue)
          : (JSON.parse(String(input.config)) as Prisma.InputJsonValue);

    return this.prisma.integrationTarget.upsert({
      where: { integrationId_scopeKey: { integrationId, scopeKey } },
      create: { integrationId, scopeType, scopeKey, projectId, environmentId, config: targetConfig },
      update: { config: targetConfig, isActive: true, projectId, environmentId },
    });
  }

  async deleteTarget(integrationId: string, targetId: string): Promise<void> {
    const target = await this.prisma.integrationTarget.findFirst({ where: { id: targetId, integrationId } });
    if (!target) throw new NotFoundException('Destino no encontrado');
    await this.prisma.integrationTarget.delete({ where: { id: targetId } });
  }

  createGoogleOAuthState(userId: string, integrationId: string): string {
    this.purgeExpiredOAuthStates();
    const state = randomBytes(24).toString('base64url');
    this.oauthStates.set(state, { userId, integrationId, expiresAt: Date.now() + OAUTH_STATE_TTL_MS });
    return state;
  }

  async getGoogleOAuthUrl(state: string, integrationId: string): Promise<string> {
    const config = await this.getConfig<GoogleDriveIntegrationConfig>(integrationId);
    if (!config.clientId || !config.clientSecret || !config.redirectUri) {
      throw new BadRequestException('Google OAuth client is incomplete');
    }
    const client = new google.auth.OAuth2(config.clientId, config.clientSecret, config.redirectUri);
    return client.generateAuthUrl({ access_type: 'offline', scope: DRIVE_SCOPES, state, prompt: 'consent' });
  }

  async completeGoogleOAuth(code: string, state: string, actorUserId?: string): Promise<void> {
    const pending = this.oauthStates.get(state);
    this.oauthStates.delete(state);
    if (!pending || pending.expiresAt < Date.now()) throw new BadRequestException('Invalid or expired OAuth state');
    if (actorUserId && pending.userId !== actorUserId) {
      throw new BadRequestException('OAuth state does not belong to the current session');
    }
    const record = await this.get(pending.integrationId);
    const config = (await this.getConfig(pending.integrationId)) as GoogleDriveIntegrationConfig;
    if (!config.clientId || !config.clientSecret || !config.redirectUri) {
      throw new BadRequestException('Google OAuth client is incomplete');
    }
    const client = new google.auth.OAuth2(config.clientId, config.clientSecret, config.redirectUri);
    const { tokens } = await client.getToken(code);
    if (!tokens.refresh_token) throw new BadRequestException('Google did not return a refresh token');
    await this.update(
      pending.integrationId,
      record.name,
      { ...config, mode: 'oauth', refreshToken: tokens.refresh_token },
      record.description ?? undefined,
    );
  }

  supportsTargets(type: IntegrationType): boolean {
    return type === IntegrationType.S3 || type === IntegrationType.GOOGLE_DRIVE;
  }

  private async resolveIntegration(typeOrId: IntegrationType | string) {
    const isType = (Object.values(IntegrationType) as string[]).includes(typeOrId);
    const integration = isType
      ? await this.prisma.integrationConfig.findFirst({
          where: { type: typeOrId as IntegrationType, isActive: true },
          orderBy: { createdAt: 'asc' },
        })
      : await this.prisma.integrationConfig.findUnique({ where: { id: typeOrId } });
    if (!integration || !integration.isActive) throw new NotFoundException('Integración no encontrada o inactiva');
    return integration;
  }

  private async targetConfig(integrationId: string, projectId: string, environmentId: string): Promise<Record<string, unknown>> {
    const target =
      (await this.prisma.integrationTarget.findFirst({
        where: { integrationId, scopeType: 'ENVIRONMENT', environmentId, isActive: true },
        orderBy: { createdAt: 'asc' },
      })) ??
      (await this.prisma.integrationTarget.findFirst({
        where: { integrationId, scopeType: 'PROJECT', projectId, isActive: true },
        orderBy: { createdAt: 'asc' },
      })) ??
      (await this.prisma.integrationTarget.findFirst({
        where: { integrationId, scopeType: 'GLOBAL', isActive: true },
        orderBy: { createdAt: 'asc' },
      }));
    return (target?.config as Record<string, unknown> | null) ?? {};
  }

  private async sendNotification(
    type: IntegrationType,
    config: IntegrationConfig,
    context: {
      event: string;
      project: { id: string; name: string; slug: string } | null;
      environment: { id: string; name: string; label: string } | null;
      actorEmail?: string;
    },
  ): Promise<void> {
    if (type === IntegrationType.WEBHOOK) {
      const webhook = config as WebhookIntegrationConfig;
      const occurredAt = new Date().toISOString();
      const payload = {
        event: context.event,
        occurredAt,
        actor: context.actorEmail ? { email: context.actorEmail } : null,
        project: context.project,
        environment: context.environment,
      };
      const body = JSON.stringify(payload);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Envuelto-Event': context.event,
      };
      if (webhook.secret) {
        const timestamp = occurredAt;
        headers['X-Envuelto-Timestamp'] = timestamp;
        headers['X-Envuelto-Signature'] = `sha256=${createHmac('sha256', webhook.secret)
          .update(`${timestamp}.${body}`)
          .digest('hex')}`;
      }
      await this.postJson(webhook.url, body, headers, webhook.timeoutMs ?? 5000);
      return;
    }

    if (type === IntegrationType.SLACK) {
      const slack = config as SlackIntegrationConfig;
      const text = `ENVuelto · ${context.event}\n${context.project?.name ?? ''} / ${context.environment?.label ?? ''}${context.actorEmail ? ` · ${context.actorEmail}` : ''}`;
      await this.postJson(
        slack.webhookUrl,
        JSON.stringify({ text, channel: slack.channel }),
        { 'Content-Type': 'application/json' },
        5000,
      );
      return;
    }

    if (type === IntegrationType.TEAMS) {
      const teams = config as TeamsIntegrationConfig;
      const payload = {
        '@type': 'MessageCard',
        '@context': 'https://schema.org/extensions',
        summary: `ENVuelto: ${context.event}`,
        title: 'ENVuelto',
        text: `**${context.event}**  \n${context.project?.name ?? ''} / ${context.environment?.label ?? ''}${context.actorEmail ? `  \n${context.actorEmail}` : ''}`,
      };
      await this.postJson(
        teams.webhookUrl,
        JSON.stringify(payload),
        { 'Content-Type': 'application/json' },
        5000,
      );
      return;
    }

    throw new BadRequestException('Tipo de notificación no soportado');
  }

  private async sendTestNotification(type: IntegrationType, config: IntegrationConfig): Promise<void> {
    if (type === IntegrationType.WEBHOOK) {
      const webhook = config as WebhookIntegrationConfig;
      await this.postJson(
        webhook.url,
        JSON.stringify({ event: 'test', occurredAt: new Date().toISOString() }),
        { 'Content-Type': 'application/json' },
        webhook.timeoutMs ?? 5000,
      );
      return;
    }
    if (type === IntegrationType.SLACK) {
      const slack = config as SlackIntegrationConfig;
      await this.postJson(
        slack.webhookUrl,
        JSON.stringify({ text: 'ENVuelto · Test de conexión de Slack' }),
        { 'Content-Type': 'application/json' },
        5000,
      );
      return;
    }
    if (type === IntegrationType.TEAMS) {
      const teams = config as TeamsIntegrationConfig;
      await this.postJson(
        teams.webhookUrl,
        JSON.stringify({
          '@type': 'MessageCard',
          '@context': 'https://schema.org/extensions',
          summary: 'ENVuelto test',
          title: 'ENVuelto',
          text: 'Test de conexión de Microsoft Teams',
        }),
        { 'Content-Type': 'application/json' },
        5000,
      );
      return;
    }
    throw new BadRequestException('Tipo de notificación no soportado');
  }

  private async postJson(url: string, body: string, headers: Record<string, string>, timeoutMs: number): Promise<void> {
    this.assertWebhookUrl(url);
    const parsed = new URL(url);
    await this.assertSafeHostRuntime(parsed.hostname);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.max(1000, Math.min(timeoutMs, 30_000)));
    try {
      const response = await fetch(parsed.toString(), {
        method: 'POST',
        headers,
        body,
        signal: controller.signal,
        redirect: 'error',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
    } finally {
      clearTimeout(timeout);
    }
  }

  private allowPrivateTargets(): boolean {
    return this.config.get<boolean>('app.allowPrivateTargets') === true;
  }

  private assertSafeHostSync(hostname: string, label = 'El destino'): void {
    if (this.allowPrivateTargets()) return;
    if (isUnsafeHostnameLiteral(hostname)) {
      throw new BadRequestException(`${label} debe usar una dirección pública`);
    }
  }

  private async assertSafeHostRuntime(hostname: string): Promise<void> {
    try {
      await assertSafeHost(hostname, { allowPrivate: this.allowPrivateTargets() });
    } catch (error: unknown) {
      if (error instanceof UnsafeRemoteTargetError) throw new BadRequestException(error.message);
      throw error;
    }
  }

  private async assertSafeUrlRuntime(url: string): Promise<URL> {
    try {
      return await assertSafeRemoteUrl(url, { allowPrivate: this.allowPrivateTargets() });
    } catch (error: unknown) {
      if (error instanceof UnsafeRemoteTargetError) throw new BadRequestException(error.message);
      throw error;
    }
  }

  private async assertS3Endpoint(config: S3IntegrationConfig): Promise<void> {
    if (!config.endpoint) return;
    this.validateEndpointUrl(config.endpoint);
    await this.assertSafeUrlRuntime(config.endpoint);
  }

  private validateEndpointUrl(value: string): URL {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new BadRequestException('El endpoint S3 no es una URL válida');
    }
    if (!['http:', 'https:'].includes(url.protocol)) {
      throw new BadRequestException('El endpoint S3 debe usar http o https');
    }
    this.assertSafeHostSync(url.hostname, 'El endpoint S3');
    return url;
  }

  private assertWebhookUrl(value: string): URL {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new BadRequestException('La URL del webhook no es válida');
    }
    if (!['http:', 'https:'].includes(url.protocol)) {
      throw new BadRequestException('El webhook debe usar http o https');
    }
    if (this.config.get<string>('app.nodeEnv') === 'production' && url.protocol !== 'https:') {
      throw new BadRequestException('El webhook debe usar HTTPS en producción');
    }
    this.assertSafeHostSync(url.hostname, 'El webhook');
    return url;
  }

  private async recordRun(input: {
    integrationId: string;
    operation: IntegrationOperation;
    status: IntegrationRunStatus;
    requestedById: string;
    projectId?: string;
    environmentId?: string;
    destination?: string;
    errorMessage?: string;
    metadata?: Prisma.InputJsonValue;
  }): Promise<void> {
    try {
      await this.prisma.integrationRun.create({
        data: {
          integrationId: input.integrationId,
          operation: input.operation,
          status: input.status,
          projectId: input.projectId,
          environmentId: input.environmentId,
          requestedById: input.requestedById,
          destination: input.destination,
          errorMessage: input.errorMessage?.slice(0, 500),
          metadata: input.metadata,
          finishedAt: new Date(),
        },
      });
    } catch {
      /* no bloquear la operación principal si falla el historial */
    }
  }

  private errorMessage(type: IntegrationType, error: unknown): string {
    if (type === IntegrationType.S3) return this.s3ErrorMessage(error);
    if (type === IntegrationType.SMTP) return this.smtpErrorMessage(error);
    return error instanceof Error ? error.message.slice(0, 500) : 'Integration operation failed';
  }

  private s3ErrorMessage(error: unknown): string {
    const status = this.s3HttpStatus(error);
    if (status === 403) return 'S3 rejected the request (HTTP 403). Verify the access key, secret key and bucket policy.';
    if (status === 404) return 'S3 bucket was not found (HTTP 404). Verify the bucket name and endpoint.';
    if (status === 301 || status === 307) return `S3 redirected the request (HTTP ${status}). Verify the bucket region.`;
    if (status) return `S3 request failed (HTTP ${status}). Verify the endpoint, bucket and credentials.`;
    if (error instanceof Error && error.message && error.message !== 'UnknownError') {
      return `S3 connection failed: ${error.message.slice(0, 400)}`;
    }
    return 'S3 request failed. Verify the endpoint, bucket and credentials.';
  }

  private smtpErrorMessage(error: unknown): string {
    const responseCode = this.smtpResponseCode(error);
    if (responseCode === 530 || responseCode === 535) {
      return `SMTP authentication rejected (response ${responseCode}). Verify the SMTP username, app password or OAuth credentials, and sender address.`;
    }
    if (responseCode) return `SMTP server rejected the message (response ${responseCode}). Verify the SMTP configuration and sender address.`;
    return 'SMTP delivery failed. Verify the SMTP configuration and credentials.';
  }

  private s3HttpStatus(error: unknown): number | undefined {
    if (typeof error !== 'object' || error === null) return undefined;
    const metadata = (error as { $metadata?: { httpStatusCode?: unknown } }).$metadata;
    return typeof metadata?.httpStatusCode === 'number' ? metadata.httpStatusCode : undefined;
  }

  private smtpResponseCode(error: unknown): number | undefined {
    if (typeof error !== 'object' || error === null || !('responseCode' in error)) return undefined;
    const responseCode = (error as { responseCode?: unknown }).responseCode;
    return typeof responseCode === 'number' ? responseCode : undefined;
  }

  private createS3Client(config: S3IntegrationConfig): S3Client {
    return new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      forcePathStyle: config.forcePathStyle ?? Boolean(config.endpoint),
      credentials: config.accessKeyId && config.secretAccessKey
        ? { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey }
        : undefined,
    });
  }

  private async deliverS3(content: string | Readable, filename: string, environment: string, config: S3IntegrationConfig): Promise<string> {
    await this.assertS3Endpoint(config);
    const key = `${(config.prefix ?? 'environment-files').replace(/^\/+|\/+$/g, '')}/${environment.toLowerCase()}/${filename}`;
    const serverSideEncryption = this.resolveServerSideEncryption(config);
    const upload = new Upload({
      client: this.createS3Client(config),
      params: {
        Bucket: config.bucket,
        Key: key,
        Body: typeof content === 'string' ? Buffer.from(content, 'utf8') : content,
        ContentType: 'text/plain; charset=utf-8',
        ...(serverSideEncryption ? { ServerSideEncryption: serverSideEncryption } : {}),
      },
    });
    await upload.done();
    return `s3://${config.bucket}/${key}`;
  }

  private resolveServerSideEncryption(config: S3IntegrationConfig): 'AES256' | 'aws:kms' | undefined {
    if (config.serverSideEncryption === false) return undefined;
    if (config.serverSideEncryption) return config.serverSideEncryption;
    return config.endpoint ? undefined : 'AES256';
  }

  private createDriveClient(config: GoogleDriveIntegrationConfig) {
    if (config.mode === 'service_account') {
      const credentials = typeof config.serviceAccountJson === 'string'
        ? JSON.parse(config.serviceAccountJson)
        : config.serviceAccountJson;
      const safeCredentials = {
        ...(credentials as Record<string, unknown>),
        token_uri: 'https://oauth2.googleapis.com/token',
      };
      const auth = new google.auth.GoogleAuth({ credentials: safeCredentials as Record<string, string>, scopes: DRIVE_SCOPES });
      return google.drive({ version: 'v3', auth });
    }
    if (!config.clientId || !config.clientSecret || !config.redirectUri || !config.refreshToken) {
      throw new BadRequestException('Google OAuth configuration is incomplete');
    }
    const auth = new google.auth.OAuth2(config.clientId, config.clientSecret, config.redirectUri);
    auth.setCredentials({ refresh_token: config.refreshToken });
    return google.drive({ version: 'v3', auth });
  }

  private async deliverDrive(content: string | Readable, filename: string, config: GoogleDriveIntegrationConfig): Promise<string> {
    const drive = this.createDriveClient(config);
    const response = await drive.files.create({
      requestBody: { name: filename, parents: [config.folderId], mimeType: 'text/plain' },
      media: {
        mimeType: 'text/plain',
        body: typeof content === 'string' ? Readable.from([content]) : content,
      },
      fields: 'id,webViewLink',
    });
    return response.data.webViewLink ?? `drive:${response.data.id}`;
  }

  private async deliverEmail(content: string | Readable, filename: string, recipient: string, config: SmtpIntegrationConfig): Promise<string> {
    await this.assertSafeHostRuntime(config.host);
    const transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: { user: config.user, pass: config.password },
    });
    await transporter.sendMail({
      from: config.from,
      to: recipient,
      subject: `Environment file ${filename}`,
      text: 'Attached environment file. Handle it as a secret.',
      attachments: [{ filename, content }],
    });
    return recipient;
  }

  private toDeliveryType(type: IntegrationType): 'S3' | 'GOOGLE_DRIVE' | 'EMAIL' {
    if (type === IntegrationType.S3) return 'S3';
    if (type === IntegrationType.GOOGLE_DRIVE) return 'GOOGLE_DRIVE';
    return 'EMAIL';
  }

  private validateAndNormalize(type: IntegrationType, raw: unknown): IntegrationConfig {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new BadRequestException('La configuración debe ser un objeto JSON');
    }
    const config = raw as Record<string, unknown>;
    if (type === IntegrationType.S3) {
      if (typeof config.region !== 'string' || typeof config.bucket !== 'string') {
        throw new BadRequestException('S3 requiere region y bucket');
      }
      if (config.endpoint !== undefined) {
        if (typeof config.endpoint !== 'string' || !config.endpoint.trim()) {
          throw new BadRequestException('S3 endpoint debe ser una URL válida');
        }
        this.validateEndpointUrl(config.endpoint);
      }
      if ('serverSideEncryption' in config && config.serverSideEncryption !== false && !['AES256', 'aws:kms'].includes(String(config.serverSideEncryption))) {
        throw new BadRequestException('S3 serverSideEncryption debe ser AES256, aws:kms o false');
      }
      return config as unknown as S3IntegrationConfig;
    }
    if (type === IntegrationType.GOOGLE_DRIVE) {
      if (!['service_account', 'oauth'].includes(String(config.mode)) || typeof config.folderId !== 'string') {
        throw new BadRequestException('Google Drive requiere mode y folderId');
      }
      return config as unknown as GoogleDriveIntegrationConfig;
    }
    if (type === IntegrationType.SMTP) {
      if (
        typeof config.host !== 'string' || !config.host.trim() ||
        typeof config.port !== 'number' || !Number.isInteger(config.port) || config.port < 1 || config.port > 65535 ||
        typeof config.secure !== 'boolean' ||
        typeof config.user !== 'string' || !config.user.trim() ||
        typeof config.password !== 'string' || config.password.length === 0 ||
        typeof config.from !== 'string' || !config.from.trim()
      ) {
        throw new BadRequestException('SMTP requiere host, port válido, secure, user, password y from');
      }
      this.assertSafeHostSync(config.host.trim(), 'El host SMTP');
      return config as unknown as SmtpIntegrationConfig;
    }
    if (type === IntegrationType.WEBHOOK) {
      this.validateWebhookUrl(config.url);
      this.validateEvents(config.events);
      if (config.secret !== undefined && typeof config.secret !== 'string') {
        throw new BadRequestException('Webhook secret debe ser string');
      }
      if (config.timeoutMs !== undefined && (typeof config.timeoutMs !== 'number' || config.timeoutMs < 1000)) {
        throw new BadRequestException('Webhook timeoutMs debe ser un número mayor o igual a 1000');
      }
      return config as unknown as WebhookIntegrationConfig;
    }
    if (type === IntegrationType.SLACK || type === IntegrationType.TEAMS) {
      this.validateWebhookUrl(config.webhookUrl);
      this.validateEvents(config.events);
      return config as unknown as SlackIntegrationConfig | TeamsIntegrationConfig;
    }
    throw new BadRequestException(`Tipo de integración no soportado: ${type}`);
  }

  private validateWebhookUrl(value: unknown): void {
    if (typeof value !== 'string') throw new BadRequestException('La URL del webhook es obligatoria');
    this.assertWebhookUrl(value);
  }

  private validateEvents(value: unknown): void {
    if (value === undefined) return;
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
      throw new BadRequestException('events debe ser un array de strings');
    }
  }
}
