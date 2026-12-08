import { BadGatewayException, BadRequestException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IntegrationType, DeliveryStatus, DeliveryType } from '@prisma/client';
import { S3Client, HeadBucketCommand } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { google } from 'googleapis';
import nodemailer from 'nodemailer';
import { Readable } from 'node:stream';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { CryptoService } from '../security/crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import type { GoogleDriveIntegrationConfig, IntegrationConfig, S3IntegrationConfig, SmtpIntegrationConfig } from './integration.types';

const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'];

@Injectable()
export class IntegrationsService {
  private readonly oauthStates = new Map<string, { expiresAt: number; userId: string }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  async list() {
    return this.prisma.integrationConfig.findMany({
      select: { id: true, type: true, name: true, isActive: true, createdAt: true, updatedAt: true },
      orderBy: { type: 'asc' },
    });
  }

  async save(type: IntegrationType, name: string, rawConfig: unknown) {
    const config = this.validateAndNormalize(type, rawConfig);
    return this.prisma.integrationConfig.upsert({
      where: { type },
      update: { name: name.trim(), isActive: true, encryptedConfig: this.crypto.encrypt(JSON.stringify(config)) },
      create: { type, name: name.trim(), encryptedConfig: this.crypto.encrypt(JSON.stringify(config)) },
    });
  }

  async getConfig<T extends IntegrationConfig>(type: IntegrationType): Promise<T> {
    const record = await this.prisma.integrationConfig.findUnique({ where: { type } });
    if (!record || !record.isActive) throw new NotFoundException(`${type} integration is not configured`);
    return JSON.parse(this.crypto.decrypt(record.encryptedConfig)) as T;
  }

  async test(type: IntegrationType): Promise<string> {
    if (type === IntegrationType.S3) {
      const config = await this.getConfig<S3IntegrationConfig>(type);
      try {
        const client = this.createS3Client(config);
        await client.send(new HeadBucketCommand({ Bucket: config.bucket }));
        return `S3 bucket ${config.bucket} is reachable`;
      } catch (error: unknown) {
        throw new BadGatewayException(this.s3ErrorMessage(error));
      }
    }
    if (type === IntegrationType.SMTP) {
      const config = await this.getConfig<SmtpIntegrationConfig>(type);
      const transporter = nodemailer.createTransport({
        host: config.host, port: config.port, secure: config.secure,
        auth: { user: config.user, pass: config.password },
      });
      await transporter.verify();
      return `SMTP ${config.host}:${config.port} is reachable`;
    }

    const config = await this.getConfig<GoogleDriveIntegrationConfig>(type);
    const drive = this.createDriveClient(config);
    const response = await drive.about.get({ fields: 'user(emailAddress,displayName)' });
    return `Google Drive authenticated as ${response.data.user?.emailAddress ?? 'configured account'}`;
  }

  createGoogleOAuthState(userId: string): string {
    const state = randomBytes(24).toString('base64url');
    this.oauthStates.set(state, { userId, expiresAt: Date.now() + 10 * 60 * 1000 });
    return state;
  }

  async getGoogleOAuthUrl(state: string): Promise<string> {
    const config = await this.getConfig<GoogleDriveIntegrationConfig>(IntegrationType.GOOGLE_DRIVE);
    if (!config.clientId || !config.clientSecret || !config.redirectUri) throw new BadRequestException('Google OAuth client is incomplete');
    const client = new google.auth.OAuth2(config.clientId, config.clientSecret, config.redirectUri);
    return client.generateAuthUrl({ access_type: 'offline', scope: DRIVE_SCOPES, state, prompt: 'consent' });
  }

  async completeGoogleOAuth(code: string, state: string): Promise<void> {
    const pending = this.oauthStates.get(state);
    this.oauthStates.delete(state);
    if (!pending || pending.expiresAt < Date.now()) throw new BadRequestException('Invalid or expired OAuth state');
    const config = await this.getConfig<GoogleDriveIntegrationConfig>(IntegrationType.GOOGLE_DRIVE);
    if (!config.clientId || !config.clientSecret || !config.redirectUri) throw new BadRequestException('Google OAuth client is incomplete');
    const client = new google.auth.OAuth2(config.clientId, config.clientSecret, config.redirectUri);
    const { tokens } = await client.getToken(code);
    if (!tokens.refresh_token) throw new BadRequestException('Google did not return a refresh token');
    await this.save(IntegrationType.GOOGLE_DRIVE, 'Google Drive OAuth', { ...config, mode: 'oauth', refreshToken: tokens.refresh_token });
  }

  async deliver(
    type: IntegrationType,
    projectId: string,
    environmentId: string,
    requestedById: string,
    content: string,
    filename: string,
    recipient?: string,
  ): Promise<{ destination: string; deliveryId: string }> {
    const environment = await this.prisma.environment.findFirst({ where: { id: environmentId, projectId }, include: { project: true } });
    if (!environment) throw new NotFoundException('Environment not found');
    const version = await this.prisma.environmentVersion.findFirst({ where: { environmentId }, orderBy: { versionNumber: 'desc' } });
    const delivery = await this.prisma.deliveryRecord.create({
      data: {
        environmentId, versionId: version?.id, requestedById,
        type: this.toDeliveryType(type), destination: recipient ?? type, status: DeliveryStatus.PENDING,
      },
    });

    try {
      let destination: string;
      if (type === IntegrationType.S3) destination = await this.deliverS3(content, filename, environment.name, await this.getConfig<S3IntegrationConfig>(type));
      else if (type === IntegrationType.GOOGLE_DRIVE) destination = await this.deliverDrive(content, filename, await this.getConfig<GoogleDriveIntegrationConfig>(type));
      else {
        if (!recipient) throw new BadRequestException('Email recipient is required');
        destination = await this.deliverEmail(content, filename, recipient, await this.getConfig<SmtpIntegrationConfig>(type));
      }
      await this.prisma.deliveryRecord.update({ where: { id: delivery.id }, data: { status: DeliveryStatus.SUCCEEDED, destination } });
      await this.audit.record(this.prisma, {
        actorUserId: requestedById, projectId, environmentId, action: 'DELIVERY_SUCCEEDED', resourceType: 'DeliveryRecord', resourceId: delivery.id,
        metadata: { type, destination },
      });
      return { destination, deliveryId: delivery.id };
    } catch (error: unknown) {
      const message = this.deliveryErrorMessage(type, error);
      await this.prisma.deliveryRecord.update({ where: { id: delivery.id }, data: { status: DeliveryStatus.FAILED, errorMessage: message } });
      if (!(error instanceof HttpException)) {
        throw new BadGatewayException(message);
      }
      throw error;
    }
  }

  private deliveryErrorMessage(type: IntegrationType, error: unknown): string {
    if (type === IntegrationType.S3) return this.s3ErrorMessage(error);
    if (type !== IntegrationType.SMTP) return error instanceof Error ? error.message.slice(0, 500) : 'Delivery failed';
    const responseCode = this.smtpResponseCode(error);
    if (responseCode === 530 || responseCode === 535) {
      return `SMTP authentication rejected (response ${responseCode}). Verify the SMTP username, app password or OAuth credentials, and sender address.`;
    }
    if (responseCode) return `SMTP server rejected the message (response ${responseCode}). Verify the SMTP configuration and sender address.`;
    return 'SMTP delivery failed. Verify the SMTP configuration and credentials.';
  }

  private s3ErrorMessage(error: unknown): string {
    const status = this.s3HttpStatus(error);
    if (status === 403) return 'S3 rejected the request (HTTP 403). Verify the access key, secret key and bucket policy.';
    if (status === 404) return 'S3 bucket was not found (HTTP 404). Verify the bucket name and endpoint.';
    if (status === 301 || status === 307) return `S3 redirected the request (HTTP ${status}). Verify the bucket region.`;
    if (status) return `S3 request failed (HTTP ${status}). Verify the endpoint, bucket and credentials.`;
    if (error instanceof Error && error.message && error.message !== 'UnknownError') return `S3 connection failed: ${error.message.slice(0, 400)}`;
    return 'S3 request failed. Verify the endpoint, bucket and credentials.';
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
      credentials: config.accessKeyId && config.secretAccessKey ? { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey } : undefined,
    });
  }

  private async deliverS3(content: string, filename: string, environment: string, config: S3IntegrationConfig): Promise<string> {
    const key = `${(config.prefix ?? 'environment-files').replace(/^\/+|\/+$/g, '')}/${environment.toLowerCase()}/${filename}`;
    const serverSideEncryption = this.resolveServerSideEncryption(config);
    const upload = new Upload({
      client: this.createS3Client(config),
      params: {
        Bucket: config.bucket,
        Key: key,
        Body: Buffer.from(content, 'utf8'),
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
      const credentials = typeof config.serviceAccountJson === 'string' ? JSON.parse(config.serviceAccountJson) : config.serviceAccountJson;
      const auth = new google.auth.GoogleAuth({ credentials: credentials as Record<string, string>, scopes: DRIVE_SCOPES });
      return google.drive({ version: 'v3', auth });
    }
    if (!config.clientId || !config.clientSecret || !config.redirectUri || !config.refreshToken) throw new BadRequestException('Google OAuth configuration is incomplete');
    const auth = new google.auth.OAuth2(config.clientId, config.clientSecret, config.redirectUri);
    auth.setCredentials({ refresh_token: config.refreshToken });
    return google.drive({ version: 'v3', auth });
  }

  private async deliverDrive(content: string, filename: string, config: GoogleDriveIntegrationConfig): Promise<string> {
    const drive = this.createDriveClient(config);
    const response = await drive.files.create({
      requestBody: { name: filename, parents: [config.folderId], mimeType: 'text/plain' },
      media: { mimeType: 'text/plain', body: Readable.from([content]) },
      fields: 'id,webViewLink',
    });
    return response.data.webViewLink ?? `drive:${response.data.id}`;
  }

  private async deliverEmail(content: string, filename: string, recipient: string, config: SmtpIntegrationConfig): Promise<string> {
    const transporter = nodemailer.createTransport({ host: config.host, port: config.port, secure: config.secure, auth: { user: config.user, pass: config.password } });
    await transporter.sendMail({ from: config.from, to: recipient, subject: `Environment file ${filename}`, text: 'Attached environment file. Handle it as a secret.', attachments: [{ filename, content }] });
    return recipient;
  }

  private toDeliveryType(type: IntegrationType): DeliveryType {
    if (type === IntegrationType.S3) return DeliveryType.S3;
    if (type === IntegrationType.GOOGLE_DRIVE) return DeliveryType.GOOGLE_DRIVE;
    return DeliveryType.EMAIL;
  }

  private validateAndNormalize(type: IntegrationType, raw: unknown): IntegrationConfig {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new BadRequestException('Integration config must be a JSON object');
    const config = raw as Record<string, unknown>;
    if (type === IntegrationType.S3) {
      if (typeof config.region !== 'string' || typeof config.bucket !== 'string') throw new BadRequestException('S3 requires region and bucket');
      if ('serverSideEncryption' in config && config.serverSideEncryption !== false && !['AES256', 'aws:kms'].includes(String(config.serverSideEncryption))) {
        throw new BadRequestException('S3 serverSideEncryption must be AES256, aws:kms or false');
      }
      return config as unknown as S3IntegrationConfig;
    }
    if (type === IntegrationType.GOOGLE_DRIVE) {
      if (!['service_account', 'oauth'].includes(String(config.mode)) || typeof config.folderId !== 'string') throw new BadRequestException('Google Drive requires mode and folderId');
      return config as unknown as GoogleDriveIntegrationConfig;
    }
    if (
      typeof config.host !== 'string' || !config.host.trim() ||
      typeof config.port !== 'number' || !Number.isInteger(config.port) || config.port < 1 || config.port > 65535 ||
      typeof config.secure !== 'boolean' ||
      typeof config.user !== 'string' || !config.user.trim() ||
      typeof config.password !== 'string' || config.password.length === 0 ||
      typeof config.from !== 'string' || !config.from.trim()
    ) {
      throw new BadRequestException('SMTP requires host, valid port, secure, user, password and from');
    }
    return config as unknown as SmtpIntegrationConfig;
  }
}
