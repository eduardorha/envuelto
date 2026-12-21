import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import nodemailer from 'nodemailer';
import { AuditService } from '../audit/audit.service';
import { I18nService, normalizeLanguage, type SupportedLanguage } from '../i18n/i18n.service';
import { IntegrationType, UserRole } from '../prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CryptoService } from '../security/crypto.service';
import type { SmtpIntegrationConfig } from '../integrations/integration.types';
import type { AcceptInvitationDto } from './dto/accept-invitation.dto';
import { assertPasswordPolicy } from './password-policy';

export const INVITATION_TTL_DAYS = 7;

/**
 * Invitaciones de usuario: enlace, correo, aceptación y validación del token.
 * Separado de AuthAdminService (usuarios y roles) para reducir su tamaño.
 */
@Injectable()
export class AuthInvitationsService {
  private readonly publicBaseUrl: string;
  private readonly nodeEnv: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
    private readonly i18n: I18nService,
    configService: ConfigService,
  ) {
    this.publicBaseUrl = configService.getOrThrow<string>('app.publicBaseUrl');
    this.nodeEnv = configService.getOrThrow<string>('app.nodeEnv');
  }

  resolveBaseUrl(requestBaseUrl: string): string {
    if (this.publicBaseUrl) return this.publicBaseUrl;
    if (this.nodeEnv === 'production') {
      throw new BadRequestException('APP_BASE_URL must be configured to generate invitation links in production');
    }
    if (!requestBaseUrl) {
      throw new BadRequestException('Could not determine the base URL for the invitation link');
    }
    return requestBaseUrl;
  }

  async resendInvitation(
    userId: string,
    actorUserId: string,
    requestBaseUrl: string,
    lang: SupportedLanguage = 'en',
  ): Promise<{ invitationUrl: string; emailSent: boolean }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (!user.invitationTokenHash && !user.invitationExpiresAt) {
      throw new BadRequestException('This user does not have a pending invitation');
    }

    const rawToken = randomBytes(32).toString('base64url');
    const invitationTokenHash = this.hashToken(rawToken);
    const invitationExpiresAt = new Date(Date.now() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000);

    await this.prisma.$transaction(async (transaction) => {
      await transaction.user.update({
        where: { id: userId },
        data: {
          invitationTokenHash,
          invitationExpiresAt,
          invitationSentAt: new Date(),
        },
      });
      await this.audit.record(transaction, {
        actorUserId,
        action: 'USER_INVITATION_SENT',
        resourceType: 'User',
        resourceId: userId,
        metadata: { email: user.email },
      });
    });

    const baseUrl = this.resolveBaseUrl(requestBaseUrl);
    const invitationUrl = `${baseUrl}/signup-invitation?token=${encodeURIComponent(rawToken)}`;
    const emailSent = await this.sendInvitationEmail({
      to: user.email,
      firstName: user.firstName,
      role: user.role,
      actionUrl: invitationUrl,
      requiresPasswordSetup: true,
      lang: normalizeLanguage(user.languagePreference || lang),
    });

    return { invitationUrl, emailSent };
  }

  async getInvitationByToken(token: string) {
    if (!token.trim()) return null;
    const user = await this.prisma.user.findUnique({
      where: { invitationTokenHash: this.hashToken(token.trim()) },
      select: {
        id: true,
        email: true,
        firstName: true,
        role: true,
        isActive: true,
        invitationExpiresAt: true,
      },
    });
    if (!user || !user.isActive) return null;
    if (!user.invitationExpiresAt || user.invitationExpiresAt <= new Date()) {
      return null;
    }
    return user;
  }

  async acceptInvitation(dto: AcceptInvitationDto): Promise<void> {
    if (dto.password !== dto.confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }
    assertPasswordPolicy(dto.password);

    const user = await this.getInvitationByToken(dto.token);
    if (!user) {
      throw new BadRequestException('Invitation link is invalid or has expired');
    }

    const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });

    await this.prisma.$transaction(async (transaction) => {
      await transaction.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          invitationTokenHash: null,
          invitationExpiresAt: null,
        },
      });
      await transaction.session.deleteMany({ where: { userId: user.id } });
      await this.audit.record(transaction, {
        actorUserId: user.id,
        action: 'USER_INVITATION_ACCEPTED',
        resourceType: 'User',
        resourceId: user.id,
        metadata: { email: user.email },
      });
    });
  }

  hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  async sendInvitationEmail(input: {
    to: string;
    firstName: string | null;
    role: UserRole;
    actionUrl: string;
    requiresPasswordSetup: boolean;
    lang: SupportedLanguage;
  }): Promise<boolean> {
    try {
      const smtpIntegration = await this.prisma.integrationConfig.findFirst({
        where: { type: IntegrationType.SMTP, isActive: true },
        orderBy: { createdAt: 'asc' },
      });
      if (!smtpIntegration) return false;

      const smtp = JSON.parse(this.crypto.decrypt(smtpIntegration.encryptedConfig)) as SmtpIntegrationConfig;
      const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: { user: smtp.user, pass: smtp.password },
      });

      const greeting = input.firstName
        ? this.i18n.translate(input.lang, 'invitation.emailGreetingNamed', { name: input.firstName })
        : this.i18n.translate(input.lang, 'invitation.emailGreeting');
      const subject = this.i18n.translate(input.lang, 'invitation.emailSubject');
      const bodyIntro = input.requiresPasswordSetup
        ? this.i18n.translate(input.lang, 'invitation.emailBodySetup', { role: input.role, url: input.actionUrl })
        : this.i18n.translate(input.lang, 'invitation.emailBodyReady', { role: input.role, url: input.actionUrl });

      await transporter.sendMail({
        from: smtp.from,
        to: input.to,
        subject,
        text: `${greeting}\n\n${bodyIntro}\n\n${input.actionUrl}\n`,
      });
      return true;
    } catch {
      return false;
    }
  }
}
