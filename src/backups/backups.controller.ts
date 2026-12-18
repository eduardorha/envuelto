import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Render,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileInterceptor } from '@nestjs/platform-express';
import { rm } from 'node:fs/promises';
import type { Request, Response } from 'express';
import { UserRole } from '../prisma/client';
import { AuthGuard, Roles, RolesGuard } from '../auth/auth.guards';
import { AuthService } from '../auth/auth.service';
import { MfaService } from '../auth/mfa.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { CsrfService } from '../security/csrf.service';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { BACKUP_CONFIRMATION_PHRASE } from './backup.constants';
import { BACKUP_MIME_TYPE } from './backup-crypto';
import { backupHardMaxSizeBytes, backupMaxSizeMb, backupUploadDirectory } from './backup-paths';
import { ApplyBackupDto } from './dto/apply-backup.dto';
import { DownloadBackupDto } from './dto/download-backup.dto';
import { InspectBackupDto } from './dto/inspect-backup.dto';
import { BackupsService, type UploadedBackupFile } from './backups.service';
import type { BackupInspection } from './backup.types';
import { CsrfMultipartInterceptor } from '../security/csrf-multipart.interceptor';

@Controller('admin/backups')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class BackupsController {
  private readonly sessionCookieName: string;
  private readonly secureCookie: boolean;

  constructor(
    private readonly backups: BackupsService,
    private readonly auth: AuthService,
    private readonly mfa: MfaService,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    private readonly csrf: CsrfService,
    private readonly i18n: I18nService,
    configService: ConfigService,
  ) {
    this.sessionCookieName = configService.getOrThrow<string>('app.sessionCookieName');
    this.secureCookie = configService.getOrThrow<boolean>('app.cookieSecure');
  }

  @Get()
  @Render('admin/backups')
  async index(@Req() request: Request) {
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'backups.title'),
      user: request.user,
      stats: await this.statsFor(request),
      maxSizeMb: backupMaxSizeMb(),
      error: null,
    };
  }

  @Post('download')
  async download(
    @Body() dto: DownloadBackupDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    if (dto.passphrase !== dto.passphraseConfirm) {
      await this.renderIndex(response, request, this.i18n.translate(normalizeLanguage(request.lang), 'backups.errors.passphraseMismatch'));
      return;
    }

    const reauth = await this.verifyReauthentication(request, dto.currentPassword, dto.mfaCode);
    if (!reauth.ok) {
      await this.audit
        .record(this.prisma, {
          actorUserId: request.user!.id,
          action: 'BACKUP_EXPORT_DENIED',
          resourceType: 'System',
          resourceId: 'database',
          metadata: { reason: reauth.reason },
        })
        .catch(() => undefined);
      const messageKey = reauth.reason === 'invalid_mfa'
        ? 'backups.errors.mfaInvalid'
        : 'backups.errors.currentPasswordInvalid';
      await this.renderIndex(response, request, this.i18n.translate(normalizeLanguage(request.lang), messageKey));
      return;
    }

    const snapshot = await this.backups.createExportSnapshot(dto.passphrase);
    try {
      await this.audit.record(this.prisma, {
        actorUserId: request.user!.id,
        action: 'BACKUP_EXPORTED',
        resourceType: 'System',
        resourceId: 'database',
        metadata: {
          fileName: snapshot.fileName,
          sizeBytes: snapshot.sizeBytes,
          encrypted: snapshot.encrypted,
          mfaVerified: request.user!.mfaEnabled,
        },
      });
    } catch (error: unknown) {
      await this.backups.removeFile(snapshot.path);
      throw error;
    }

    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Pragma', 'no-cache');
    response.setHeader('Content-Type', BACKUP_MIME_TYPE);
    response.status(200).download(snapshot.path, snapshot.fileName, (error) => {
      void this.backups.removeFile(snapshot.path);
      if (error && !response.headersSent) {
        response.status(500).send(this.i18n.translate(normalizeLanguage(request.lang), 'backups.errors.downloadFailed'));
      }
    });
  }

  @Post('inspect')
  @UseInterceptors(
    FileInterceptor('file', {
      dest: backupUploadDirectory(),
      limits: { fileSize: backupHardMaxSizeBytes() },
    }),
    CsrfMultipartInterceptor,
  )
  async inspect(
    @Body() dto: InspectBackupDto,
    @Req() request: Request,
    @UploadedFile() file: UploadedBackupFile | undefined,
    @Res() response: Response,
  ): Promise<void> {
    if (!file) throw new BadRequestException(this.i18n.translate(normalizeLanguage(request.lang), 'backups.errors.selectFile'));
    let staged;
    try {
      staged = await this.backups.stageUploadedFile(file, request.user!.id);
    } catch (error: unknown) {
      if (file.path) await rm(file.path, { force: true }).catch(() => undefined);
      throw error;
    }

    let inspection: BackupInspection;
    try {
      inspection = await this.backups.inspectStaged(
        staged.id,
        request.user!.id,
        request.user!.email,
        dto.passphrase,
      );
    } catch (error: unknown) {
      const encrypted = await this.backups
        .isStagedEncrypted(staged.id, request.user!.id)
        .catch(() => false);
      await this.backups.discardStaged(staged.id);
      const message = error instanceof Error ? error.message : this.i18n.translate(normalizeLanguage(request.lang), 'backups.errors.analyzeFailed');
      response.status(400).render('admin/backup-preview', {
        title: this.i18n.translate(normalizeLanguage(request.lang), 'backups.reviewTitle'),
        user: request.user,
        inspection: this.localizeInspection(
          this.backups.createFailedInspection(
            staged.fileName,
            staged.size,
            encrypted,
            message,
          ),
          request,
        ),
        importId: null,
        error: null,
      });
      return;
    }

    if (inspection.errors.length) {
      await this.backups.discardStaged(staged.id);
      response.status(400).render('admin/backup-preview', {
        title: this.i18n.translate(normalizeLanguage(request.lang), 'backups.reviewTitle'),
        user: request.user,
        inspection: this.localizeInspection(inspection, request),
        importId: null,
        error: null,
      });
      return;
    }

    response.status(200).render('admin/backup-preview', {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'backups.reviewTitle'),
      user: request.user,
      inspection: this.localizeInspection(inspection, request),
      importId: staged.id,
      error: null,
    });
  }

  @Post('apply')
  async apply(
    @Body() dto: ApplyBackupDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    if (dto.confirmation.trim().toUpperCase() !== BACKUP_CONFIRMATION_PHRASE) {
      const lang = normalizeLanguage(request.lang);
      await this.renderPreviewError(
        response,
        request,
        dto.importId,
        this.i18n.translate(lang, 'backups.errors.confirmation', { phrase: BACKUP_CONFIRMATION_PHRASE }),
        dto.passphrase,
      );
      return;
    }

    const reauth = await this.verifyReauthentication(request, dto.currentPassword, dto.mfaCode);
    if (!reauth.ok) {
      await this.renderPreviewError(
        response,
        request,
        dto.importId,
        this.i18n.translate(
          normalizeLanguage(request.lang),
          reauth.reason === 'invalid_mfa' ? 'backups.errors.mfaInvalid' : 'backups.errors.currentPasswordInvalid',
        ),
        dto.passphrase,
      );
      return;
    }

    try {
      await this.backups.applyStaged(dto.importId, request.user!, dto.passphrase);
    } catch (error: unknown) {
      await this.renderPreviewError(
        response,
        request,
        dto.importId,
        error instanceof Error ? error.message : this.i18n.translate(normalizeLanguage(request.lang), 'backups.errors.importFailed'),
        dto.passphrase,
      );
      return;
    }

    this.csrf.rotateBinding(response);
    response.clearCookie(this.sessionCookieName, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.secureCookie,
      path: '/',
    });
    response.redirect('/login?restored=1');
  }

  private async verifyReauthentication(
    request: Request,
    password: string | undefined,
    mfaCode: string | undefined,
  ): Promise<{ ok: true } | { ok: false; reason: 'invalid_current_password' | 'invalid_mfa' }> {
    if (request.user!.authMethod === 'sso') {
      if (!request.user!.mfaEnabled) return { ok: false, reason: 'invalid_mfa' };
      const verification = await this.mfa.verifyForUser(request.user!.id, mfaCode);
      return verification.valid ? { ok: true } : { ok: false, reason: 'invalid_mfa' };
    }
    if (!password || !(await this.auth.validateCredentials(request.user!.email, password))) {
      return { ok: false, reason: 'invalid_current_password' };
    }
    if (request.user!.mfaEnabled) {
      const verification = await this.mfa.verifyForUser(request.user!.id, mfaCode);
      if (!verification.valid) return { ok: false, reason: 'invalid_mfa' };
    }
    return { ok: true };
  }

  private async renderIndex(response: Response, request: Request, error: string): Promise<void> {
    response.status(400).render('admin/backups', {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'backups.title'),
      user: request.user,
      stats: await this.statsFor(request),
      maxSizeMb: backupMaxSizeMb(),
      error,
    });
  }

  private async statsFor(request: Request): Promise<Array<{ label: string; value: number }>> {
    const lang = normalizeLanguage(request.lang);
    return (await this.backups.getSystemStats()).map((stat) => ({
      ...stat,
      label: this.i18n.translate(lang, stat.label),
    }));
  }

  private localizeInspection(inspection: BackupInspection, request: Request): BackupInspection {
    const lang = normalizeLanguage(request.lang);
    return {
      ...inspection,
      counts: inspection.counts.map((count) => ({
        ...count,
        label: this.i18n.translate(lang, count.label),
      })),
    };
  }

  private async renderPreviewError(
    response: Response,
    request: Request,
    importId: string,
    error: string,
    passphrase?: string,
  ): Promise<void> {
    const inspection = await this.backups
      .getStagedInspection(importId, request.user!.id, request.user!.email, passphrase)
      .catch(() => null);
    if (!inspection) throw new BadRequestException(error);
    response.status(400).render('admin/backup-preview', {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'backups.reviewTitle'),
      user: request.user,
      inspection: this.localizeInspection(inspection, request),
      importId,
      error,
    });
  }
}
