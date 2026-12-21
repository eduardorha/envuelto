import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { AuditService } from '../audit/audit.service';
import { I18nService, type SupportedLanguage } from '../i18n/i18n.service';
import { ProjectRole, UserRole } from '../prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { AcceptInvitationDto } from './dto/accept-invitation.dto';
import type { CreateUserDto } from './dto/create-user.dto';
import { AuthInvitationsService, INVITATION_TTL_DAYS } from './auth-invitations.service';
import { assertPasswordPolicy } from './password-policy';

const ANONYMIZED_EMAIL_PREFIX = 'deleted-';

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
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly i18n: I18nService,
    private readonly invitations: AuthInvitationsService,
  ) {}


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
    const invitationTokenHash = rawToken ? this.invitations.hashToken(rawToken) : null;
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

    const baseUrl = rawToken || shouldSendEmail ? this.invitations.resolveBaseUrl(requestBaseUrl) : '';
    const invitationUrl = rawToken
      ? `${baseUrl}/signup-invitation?token=${encodeURIComponent(rawToken)}`
      : undefined;
    const loginUrl = baseUrl ? `${baseUrl}/login` : '';

    let emailSent = false;
    if (shouldSendEmail) {
      emailSent = await this.invitations.sendInvitationEmail({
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

  /**
   * Suprime una cuenta: elimina sus datos personales y de autenticación y
   * anonimiza el registro de User. No se borra físicamente porque las claves
   * foráneas de auditoría (Restrict) lo impiden; la fila anonimizada conserva la
   * integridad referencial sin contener datos personales.
   */
  async deleteUser(userId: string, actorUserId: string): Promise<void> {
    if (userId === actorUserId) {
      throw new BadRequestException('You cannot delete your own account');
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (user.email.startsWith(ANONYMIZED_EMAIL_PREFIX)) {
      throw new BadRequestException('User is already deleted');
    }
    if (user.role === UserRole.ADMIN && user.isActive) {
      const otherAdmins = await this.prisma.user.count({
        where: { role: UserRole.ADMIN, isActive: true, id: { not: userId } },
      });
      if (otherAdmins === 0) {
        throw new BadRequestException('Cannot delete the last active administrator');
      }
    }

    const anonymizedEmail = `${ANONYMIZED_EMAIL_PREFIX}${user.id}@anonymized.invalid`;
    const passwordHash = await argon2.hash(randomBytes(32).toString('hex'), {
      type: argon2.argon2id,
    });

    await this.prisma.$transaction(async (transaction) => {
      await transaction.session.deleteMany({ where: { userId } });
      await transaction.mfaRecoveryCode.deleteMany({ where: { userId } });
      await transaction.mfaChallenge.deleteMany({ where: { userId } });
      await transaction.externalIdentity.deleteMany({ where: { userId } });
      await transaction.favorite.deleteMany({ where: { userId } });
      await transaction.projectMember.deleteMany({ where: { userId } });
      await transaction.authEvent.deleteMany({
        where: { OR: [{ userId }, { email: user.email }] },
      });
      // ipAddress y userAgent no forman parte del hash de la cadena: se pueden
      // borrar sin romper la verificación de integridad de la auditoría.
      await transaction.auditLog.updateMany({
        where: { actorUserId: userId },
        data: { ipAddress: null, userAgent: null },
      });
      await transaction.user.update({
        where: { id: userId },
        data: {
          email: anonymizedEmail,
          firstName: null,
          lastName: null,
          passwordHash,
          isActive: false,
          mfaEnabled: false,
          mfaSecretEncrypted: null,
          mfaPendingSecretEncrypted: null,
          mfaPendingCreatedAt: null,
          mfaEnabledAt: null,
          invitationTokenHash: null,
          invitationExpiresAt: null,
          invitationSentAt: null,
        },
      });
      await this.audit.record(transaction, {
        actorUserId,
        action: 'USER_DELETED',
        resourceType: 'User',
        resourceId: userId,
        metadata: { anonymized: true },
      });
    });
  }

  // Fachada de invitaciones: la implementación vive en AuthInvitationsService.
  resendInvitation(
    userId: string,
    actorUserId: string,
    requestBaseUrl: string,
    lang: SupportedLanguage = 'en',
  ) {
    return this.invitations.resendInvitation(userId, actorUserId, requestBaseUrl, lang);
  }

  getInvitationByToken(token: string) {
    return this.invitations.getInvitationByToken(token);
  }

  acceptInvitation(dto: AcceptInvitationDto): Promise<void> {
    return this.invitations.acceptInvitation(dto);
  }
}
