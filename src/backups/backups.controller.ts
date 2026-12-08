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
import type { Request, Response } from 'express';
import { UserRole } from '@prisma/client';
import { AuthGuard, Roles, RolesGuard } from '../auth/auth.guards';
import { AuthService } from '../auth/auth.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { BACKUP_CONFIRMATION_PHRASE } from './backup.constants';
import { backupHardMaxSizeBytes, backupMaxSizeMb, backupUploadDirectory } from './backup-paths';
import { ApplyBackupDto } from './dto/apply-backup.dto';
import { BackupsService, type UploadedBackupFile } from './backups.service';
import type { BackupInspection } from './backup.types';

@Controller('admin/backups')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class BackupsController {
  private readonly sessionCookieName: string;
  private readonly secureCookie: boolean;

  constructor(
    private readonly backups: BackupsService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    configService: ConfigService,
  ) {
    this.sessionCookieName = configService.getOrThrow<string>('app.sessionCookieName');
    this.secureCookie = configService.getOrThrow<boolean>('app.cookieSecure');
  }

  @Get()
  @Render('admin/backups')
  async index(@Req() request: Request) {
    return {
      title: 'Respaldos',
      user: request.user,
      stats: await this.backups.getSystemStats(),
      maxSizeMb: backupMaxSizeMb(),
    };
  }

  @Get('download')
  async download(@Req() request: Request, @Res() response: Response): Promise<void> {
    const snapshot = await this.backups.createExportSnapshot();
    try {
      await this.audit.record(this.prisma, {
        actorUserId: request.user!.id,
        action: 'BACKUP_EXPORTED',
        resourceType: 'System',
        resourceId: 'database',
        metadata: { fileName: snapshot.fileName, sizeBytes: snapshot.sizeBytes },
      });
    } catch (error: unknown) {
      await this.backups.removeFile(snapshot.path);
      throw error;
    }

    response.setHeader('Cache-Control', 'no-store');
    response.type('application/vnd.sqlite3');
    response.download(snapshot.path, snapshot.fileName, (error) => {
      void this.backups.removeFile(snapshot.path);
      if (error && !response.headersSent) {
        response.status(500).send('No se pudo descargar el respaldo.');
      }
    });
  }

  @Post('inspect')
  @UseInterceptors(
    FileInterceptor('file', {
      dest: backupUploadDirectory(),
      limits: { fileSize: backupHardMaxSizeBytes() },
    }),
  )
  async inspect(
    @Req() request: Request,
    @UploadedFile() file: UploadedBackupFile | undefined,
    @Res() response: Response,
  ): Promise<void> {
    if (!file) throw new BadRequestException('Selecciona un archivo de respaldo.');
    const staged = await this.backups.stageUploadedFile(file, request.user!.id);
    let inspection: BackupInspection;
    try {
      inspection = await this.backups.inspectStaged(staged.id, request.user!.id, request.user!.email);
    } catch (error: unknown) {
      await this.backups.discardStaged(staged.id);
      throw error;
    }

    if (inspection.errors.length) {
      await this.backups.discardStaged(staged.id);
      response.status(400).render('admin/backup-preview', {
        title: 'Revisar respaldo',
        user: request.user,
        inspection,
        importId: null,
        error: null,
      });
      return;
    }

    response.render('admin/backup-preview', {
      title: 'Revisar respaldo',
      user: request.user,
      inspection,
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
      await this.renderPreviewError(
        response,
        request,
        dto.importId,
        `Escribe ${BACKUP_CONFIRMATION_PHRASE} para confirmar la importación.`,
      );
      return;
    }

    const credentials = await this.auth.validateCredentials(request.user!.email, dto.currentPassword);
    if (!credentials) {
      await this.renderPreviewError(response, request, dto.importId, 'La contraseña actual no es correcta.');
      return;
    }

    await this.backups.applyStaged(dto.importId, request.user!);
    response.clearCookie(this.sessionCookieName, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.secureCookie,
      path: '/',
    });
    response.redirect('/login?restored=1');
  }

  private async renderPreviewError(
    response: Response,
    request: Request,
    importId: string,
    error: string,
  ): Promise<void> {
    const inspection = await this.backups
      .getStagedInspection(importId, request.user!.id, request.user!.email)
      .catch(() => null);
    if (!inspection) throw new BadRequestException(error);
    response.status(400).render('admin/backup-preview', {
      title: 'Revisar respaldo',
      user: request.user,
      inspection,
      importId,
      error,
    });
  }
}
