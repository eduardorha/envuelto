import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import nodemailer from 'nodemailer';
import { AuditService } from '../audit/audit.service';
import { I18nService, normalizeLanguage, type SupportedLanguage } from '../i18n/i18n.service';
import { IntegrationType, ProjectRole, UserRole } from '../prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CryptoService } from '../security/crypto.service';
import type { SmtpIntegrationConfig } from '../integrations/integration.types';
import type { AcceptInvitationDto } from './dto/accept-invitation.dto';
import type { CreateUserDto } from './dto/create-user.dto';
import { assertPasswordPolicy } from './password-policy';

const INVITATION_TTL_DAYS = 7;

export interface SafeUserSummary {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  role: UserRole;
  languagePreference: string;
  isActive: boolean;
  mfaEnabled: boolean;
  invitationPending: boolean;
  invitationSentAt: Date | null;
  invitationExpiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  projectCount: number;
}

export interface CreateUserResult {
  user: SafeUserSummary;
  invitationUrl?: string;
  emailSent: boolean;
}

@Injectable()
export class AuthAdminService {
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

  private resolveBaseUrl(requestBaseUrl: string): string {
    if (this.publicBaseUrl) return this.publicBaseUrl;
    if (this.nodeEnv === 'production') {
      throw new BadRequestException('APP_BASE_URL must be configured to generate invitation links in production');
    }
    if (!requestBaseUrl) {
      throw new BadRequestException('Could not determine the base URL for the invitation link');
    }
    return requestBaseUrl;
  }

  async listUsers(page = 1, pageSize = 25, search = '') {
    const safePageSize = Math.min(Math.max(pageSize, 1), 100);
    const trimmedSearch = search.trim().toLowerCase();
    const where = trimmedSearch
      ? {
          OR: [
            { email: { contains: trimmedSearch } },
            { firstName: { contains: trimmedSearch } },
            { lastName: { contains: trimmedSearch } },
          ],
        }
      : undefined;

    const [total, rawUsers] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (Math.max(page, 1) - 1) * safePageSize,
        take: safePageSize,
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          role: true,
          languagePreference: true,
          isActive: true,
          mfaEnabled: true,
          invitationTokenHash: true,
          invitationSentAt: true,
          invitationExpiresAt: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { projectMemberships: true } },
        },
      }),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const currentPage = Math.min(Math.max(page, 1), totalPages);

    return {
      users: rawUsers.map((user) => ({
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
        languagePreference: user.languagePreference,
        isActive: user.isActive,
        mfaEnabled: user.mfaEnabled,
        invitationPending: Boolean(user.invitationTokenHash),
        invitationSentAt: user.invitationSentAt,
        invitationExpiresAt: user.invitationExpiresAt,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        projectCount: user._count.projectMemberships,
      })),
      pagination: { page: currentPage, pageSize: safePageSize, total, totalPages },
      search: search.trim(),
    };
  }

  async getUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        languagePreference: true,
        isActive: true,
        mfaEnabled: true,
        invitationTokenHash: true,
        invitationSentAt: true,
        invitationExpiresAt: true,
        createdById: true,
        createdAt: true,
        updatedAt: true,
        projectMemberships: {
          include: {
            project: {
              select: { id: true, name: true, slug: true },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!user) throw new NotFoundException('User not found');

    const { invitationTokenHash, ...safe } = user;
    return {
      ...safe,
      invitationPending: Boolean(invitationTokenHash),
    };
  }

  async listProjects() {
    return this.prisma.project.findMany({
      select: { id: true, name: true, slug: true, workspace: { select: { name: true } } },
      orderBy: [{ name: 'asc' }],
    });
  }

  async create(
    dto: CreateUserDto,
    actorUserId: string,
    requestBaseUrl: string,
    lang: SupportedLanguage = 'en',
  ): Promise<CreateUserResult> {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new BadRequestException(this.i18n.translate(lang, 'admin.userAlreadyExists'));
    }

    if (dto.projectId) {
      const project = await this.prisma.project.findUnique({ where: { id: dto.projectId } });
      if (!project) {
        throw new BadRequestException('Selected project does not exist');
      }
    }

    const role = dto.role === UserRole.ADMIN ? UserRole.ADMIN : UserRole.EDITOR;
    const rawPassword = dto.password?.trim();
    if (rawPassword) {
      assertPasswordPolicy(rawPassword);
    }
    const needsPasswordSetup = !rawPassword;
    const secretMaterial = rawPassword || randomBytes(32).toString('base64url');
    const passwordHash = await argon2.hash(secretMaterial, { type: argon2.argon2id });

    const rawToken = needsPasswordSetup ? randomBytes(32).toString('base64url') : undefined;
    const invitationTokenHash = rawToken ? this.hashToken(rawToken) : null;
    const invitationExpiresAt = rawToken
      ? new Date(Date.now() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000)
      : null;

    const shouldSendEmail = Boolean(dto.sendInvitation || needsPasswordSetup);
    const created = await this.prisma.$transaction(async (transaction) => {
      const user = await transaction.user.create({
        data: {
          email,
          firstName: dto.firstName?.trim() || null,
          lastName: dto.lastName?.trim() || null,
          passwordHash,
          role,
          isActive: true,
          createdById: actorUserId,
          invitationTokenHash,
          invitationExpiresAt,
          invitationSentAt: shouldSendEmail ? new Date() : null,
        },
      });

      if (dto.projectId) {
        await transaction.projectMember.create({
          data: {
            projectId: dto.projectId,
            userId: user.id,
            role: dto.projectRole ?? ProjectRole.EDITOR,
          },
        });
      }

      await this.audit.record(transaction, {
        actorUserId,
        projectId: dto.projectId || undefined,
        action: 'USER_CREATED',
        resourceType: 'User',
        resourceId: user.id,
        metadata: {
          email: user.email,
          role: user.role,
          invitationRequired: needsPasswordSetup,
          projectId: dto.projectId ?? null,
        },
      });

      return user;
    });

    const baseUrl = rawToken || shouldSendEmail ? this.resolveBaseUrl(requestBaseUrl) : '';
    const invitationUrl = rawToken
      ? `${baseUrl}/signup-invitation?token=${encodeURIComponent(rawToken)}`
      : undefined;
    const loginUrl = baseUrl ? `${baseUrl}/login` : '';

    let emailSent = false;
    if (shouldSendEmail) {
      emailSent = await this.trySendInvitationEmail({
        to: created.email,
        firstName: created.firstName,
        role: created.role,
        actionUrl: invitationUrl ?? loginUrl,
        requiresPasswordSetup: needsPasswordSetup,
        lang,
      });
    }

    return {
      user: {
        id: created.id,
        email: created.email,
        firstName: created.firstName,
        lastName: created.lastName,
        role: created.role,
        languagePreference: created.languagePreference,
        isActive: created.isActive,
        mfaEnabled: created.mfaEnabled,
        invitationPending: Boolean(created.invitationTokenHash),
        invitationSentAt: created.invitationSentAt,
        invitationExpiresAt: created.invitationExpiresAt,
        createdAt: created.createdAt,
        updatedAt: created.updatedAt,
        projectCount: dto.projectId ? 1 : 0,
      },
      invitationUrl,
      emailSent,
    };
  }

  async updateRole(userId: string, role: UserRole, actorUserId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    if (user.role === UserRole.ADMIN && role !== UserRole.ADMIN) {
      const otherAdmins = await this.prisma.user.count({
        where: { role: UserRole.ADMIN, isActive: true, id: { not: userId } },
      });
      if (otherAdmins === 0) {
        throw new BadRequestException('Cannot demote the last active administrator');
      }
    }

    await this.prisma.$transaction(async (transaction) => {
      await transaction.user.update({
        where: { id: userId },
        data: { role },
      });
      await transaction.session.deleteMany({ where: { userId } });
      await this.audit.record(transaction, {
        actorUserId,
        action: 'USER_ROLE_UPDATED',
        resourceType: 'User',
        resourceId: userId,
        metadata: { previousRole: user.role, newRole: role },
      });
    });
  }

  async toggleActive(userId: string, actorUserId: string): Promise<boolean> {
    if (userId === actorUserId) {
      throw new BadRequestException('You cannot deactivate your own account');
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    const nextActive = !user.isActive;
    if (!nextActive && user.role === UserRole.ADMIN) {
      const otherAdmins = await this.prisma.user.count({
        where: { role: UserRole.ADMIN, isActive: true, id: { not: userId } },
      });
      if (otherAdmins === 0) {
        throw new BadRequestException('Cannot deactivate the last active administrator');
      }
    }

    await this.prisma.$transaction(async (transaction) => {
      await transaction.user.update({
        where: { id: userId },
        data: { isActive: nextActive },
      });
      if (!nextActive) {
        await transaction.session.deleteMany({ where: { userId } });
      }
      await this.audit.record(transaction, {
        actorUserId,
        action: nextActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
        resourceType: 'User',
        resourceId: userId,
        metadata: { isActive: nextActive },
      });
    });

    return nextActive;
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
    const emailSent = await this.trySendInvitationEmail({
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

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private async trySendInvitationEmail(input: {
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
