import { IntegrationType, UserRole } from '../prisma/client';
import { BadRequestException, Body, Controller, ForbiddenException, Get, Param, Post, Query, Render, Req, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Request, Response } from 'express';
import { AuthGuard } from '../auth/auth.guards';
import { isProductionEnvironmentRecord } from '../common/production-environment.helper';
import { SessionService } from '../auth/session.service';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessGuard } from '../projects/project-access.guard';
import { ProjectPermissionGuard } from '../projects/project-permission.guard';
import { ProjectPermissions } from '../projects/project-permissions';
import { RequireProjectPermission } from '../projects/project-permissions.decorator';
import { CsrfMultipartInterceptor } from '../security/csrf-multipart.interceptor';
import { DeliveryEmailDto } from '../integrations/dto/integration.dto';
import { IntegrationsService } from '../integrations/integrations.service';
import { EnvironmentPolicyService } from '../change-requests/environment-policy.service';
import { EnvFileService } from './env-file.service';
import { EnvImportsService } from './env-imports.service';
import { ApplyImportDto } from './dto/apply-import.dto';

interface UploadedEnvFile {
  originalname: string;
  buffer: Buffer;
}

@Controller('projects/:projectId/environments/:environmentId')
@UseGuards(AuthGuard, ProjectAccessGuard, ProjectPermissionGuard)
export class EnvFilesController {
  constructor(
    private readonly imports: EnvImportsService,
    private readonly files: EnvFileService,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
    private readonly sessions: SessionService,
    private readonly policy: EnvironmentPolicyService,
    private readonly i18n: I18nService,
  ) {}

  @Get('variables/import')
  @RequireProjectPermission(ProjectPermissions.READ_VARIABLES)
  @Render('env-file/upload')
  async uploadPage(@Param('projectId') projectId: string, @Param('environmentId') environmentId: string, @Req() request: Request) {
    const environment = await this.imports.getEnvironmentContext(projectId, environmentId);
    this.assertNonProductionForEditor(request.user!, environment);
    return {
      title: `${environment.project.name} · ${this.i18n.translate(normalizeLanguage(request.lang), 'variables.import')} · ${environment.label}`,
      projectId,
      environmentId,
      environment,
      user: request.user,
    };
  }

  @Post('variables/import')
  @RequireProjectPermission(ProjectPermissions.SUBMIT_CHANGES)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 1024 * 1024 } }), CsrfMultipartInterceptor)
  async upload(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Req() request: Request,
    @UploadedFile() file: UploadedEnvFile | undefined,
    @Res() response: Response,
  ): Promise<void> {
    if (!file) throw new BadRequestException('A .env file is required');
    const environment = await this.imports.getEnvironmentContext(projectId, environmentId);
    this.assertNonProductionForEditor(request.user!, environment);
    const submission = await this.imports.receive(projectId, environmentId, request.user!, file.originalname, file.buffer);
    response.redirect(`/projects/${projectId}/environments/${environmentId}/env-imports/${submission.id}`);
  }

  @Get('env-imports/:importId')
  @RequireProjectPermission(ProjectPermissions.READ_VARIABLES)
  @Render('env-file/preview')
  async preview(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Param('importId') importId: string,
    @Req() request: Request,
  ) {
    const data = await this.imports.getPreview(projectId, environmentId, importId);
    this.assertNonProductionForEditor(request.user!, data.submission.environment);
    return {
      title: `${data.submission.environment.project.name} · ${this.i18n.translate(normalizeLanguage(request.lang), 'envFile.previewTitle')} · ${data.submission.environment.label}`,
      projectId,
      environmentId,
      user: request.user,
      requireApproval: (await this.policy.get(environmentId)).requireApproval,
      ...data,
    };
  }

  @Post('env-imports/:importId/apply')
  @RequireProjectPermission(ProjectPermissions.WRITE_VARIABLES)
  async apply(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Param('importId') importId: string,
    @Body() dto: ApplyImportDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const environment = await this.imports.getEnvironmentContext(projectId, environmentId);
    this.assertNonProductionForEditor(request.user!, environment);
    const result = await this.imports.apply(projectId, environmentId, importId, request.user!, dto);
    const lang = normalizeLanguage(request.lang);
    if (result.applied) {
      await this.sessions.setFlash(request.sessionId!, this.i18n.translate(lang, 'flash.importApplied'));
      response.redirect(`/projects/${projectId}/environments/${environmentId}/variables`);
      return;
    }
    await this.sessions.setFlash(request.sessionId!, this.i18n.translate(lang, 'flash.approvalRequested'));
    response.redirect(`/projects/${projectId}/change-requests/${result.requestId}`);
  }

  @Post('env-imports/:importId/reject')
  @RequireProjectPermission(ProjectPermissions.SUBMIT_CHANGES)
  async reject(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Param('importId') importId: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const environment = await this.imports.getEnvironmentContext(projectId, environmentId);
    this.assertNonProductionForEditor(request.user!, environment);
    await this.imports.reject(projectId, environmentId, importId, request.user!);
    response.redirect(`/projects/${projectId}/environments/${environmentId}/variables`);
  }

  @Get('variables/export')
  @RequireProjectPermission(ProjectPermissions.EXPORT_VALUES)
  async exportCurrent(
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    this.assertCanExport(request.user!);
    const environment = await this.imports.getEnvironmentContext(projectId, environmentId);
    const variableCount = await this.imports.countVariables(environmentId);
    await this.audit.record(this.prisma, {
      actorUserId: request.user!.id,
      projectId,
      environmentId,
      action: 'EXPORT',
      resourceType: 'Environment',
      resourceId: environmentId,
      metadata: { variableCount, format: 'dotenv', streamed: true },
    });
    response.setHeader('Content-Type', 'text/plain; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${environment.project.slug}.${environment.name.toLowerCase()}.env"`);
    await pipeline(Readable.from(this.envTextStream(projectId, environmentId)), response);
  }

  @Post('variables/export/s3')
  @RequireProjectPermission(ProjectPermissions.EXPORT_VALUES)
  async exportS3(@Param('projectId') projectId: string, @Param('environmentId') environmentId: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    this.assertCanExport(request.user!);
    await this.deliver(IntegrationType.S3, projectId, environmentId, request.user!.id);
    await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.exportS3'));
    response.redirect(`/projects/${projectId}/environments/${environmentId}/variables`);
  }

  @Post('variables/export/google-drive')
  @RequireProjectPermission(ProjectPermissions.EXPORT_VALUES)
  async exportGoogleDrive(@Param('projectId') projectId: string, @Param('environmentId') environmentId: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    this.assertCanExport(request.user!);
    await this.deliver(IntegrationType.GOOGLE_DRIVE, projectId, environmentId, request.user!.id);
    await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.exportDrive'));
    response.redirect(`/projects/${projectId}/environments/${environmentId}/variables`);
  }

  @Post('variables/export/email')
  @RequireProjectPermission(ProjectPermissions.EXPORT_VALUES)
  async exportEmail(@Param('projectId') projectId: string, @Param('environmentId') environmentId: string, @Body() dto: DeliveryEmailDto, @Req() request: Request, @Res() response: Response): Promise<void> {
    this.assertCanExport(request.user!);
    await this.deliver(IntegrationType.SMTP, projectId, environmentId, request.user!.id, dto.recipient);
    await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.exportEmail'));
    response.redirect(`/projects/${projectId}/environments/${environmentId}/variables`);
  }

  private assertNonProductionForEditor(
    user: Express.User,
    environment: { name: string; label?: string | null; isProtected?: boolean | null },
  ): void {
    if (user.role === UserRole.EDITOR && isProductionEnvironmentRecord(environment)) {
      throw new ForbiddenException('Editors cannot import variables into production environments');
    }
  }

  private assertCanExport(user: Express.User): void {
    if (user.role === UserRole.EDITOR) {
      throw new ForbiddenException('Editors cannot export environment variables');
    }
  }

  private async deliver(type: IntegrationType, projectId: string, environmentId: string, userId: string, recipient?: string): Promise<void> {
    const environment = await this.imports.getEnvironmentContext(projectId, environmentId);
    const filename = `${environment.project.slug}.${environment.name.toLowerCase()}.env`;
    const stream = Readable.from(this.envTextStream(projectId, environmentId));
    await this.integrations.deliver(type, projectId, environmentId, userId, stream, filename, recipient);
  }

  private async *envTextStream(projectId: string, environmentId: string): AsyncGenerator<string> {
    for await (const entry of this.imports.streamCurrentEntries(projectId, environmentId)) {
      yield `${this.files.generateLine(entry.key, entry.value)}\n`;
    }
  }
}
