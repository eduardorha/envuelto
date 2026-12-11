import { IntegrationType } from '../prisma/client';
import { BadRequestException, Body, Controller, Get, Param, Post, Query, Render, Req, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { AuthGuard } from '../auth/auth.guards';
import { SessionService } from '../auth/session.service';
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
  ) {}

  @Get('variables/import')
  @RequireProjectPermission(ProjectPermissions.READ_VARIABLES)
  @Render('env-file/upload')
  async uploadPage(@Param('projectId') projectId: string, @Param('environmentId') environmentId: string, @Req() request: Request) {
    const environment = await this.imports.getEnvironmentContext(projectId, environmentId);
    return {
      title: `${environment.project.name} · Importar .env · ${environment.label}`,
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
    return {
      title: `${data.submission.environment.project.name} · Revisar importación · ${data.submission.environment.label}`,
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
    const result = await this.imports.apply(projectId, environmentId, importId, request.user!, dto);
    if (result.applied) {
      await this.sessions.setFlash(request.sessionId!, 'Importación aplicada correctamente; se creó una nueva versión');
      response.redirect(`/projects/${projectId}/environments/${environmentId}/variables`);
      return;
    }
    await this.sessions.setFlash(request.sessionId!, 'Solicitud de aprobación creada; un aprobador debe revisarla');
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
    const current = await this.imports.getCurrentValues(projectId, environmentId);
    const content = this.files.generate(current.variables);
    await this.audit.record(this.prisma, {
      actorUserId: request.user!.id,
      projectId,
      environmentId,
      action: 'EXPORT',
      resourceType: 'Environment',
      resourceId: environmentId,
      metadata: { variableCount: current.variables.length, format: 'dotenv' },
    });
    response.setHeader('Content-Type', 'text/plain; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${current.environment.project.slug}.${current.environment.name.toLowerCase()}.env"`);
    response.send(content);
  }

  @Post('variables/export/s3')
  @RequireProjectPermission(ProjectPermissions.EXPORT_VALUES)
  async exportS3(@Param('projectId') projectId: string, @Param('environmentId') environmentId: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    await this.deliver(IntegrationType.S3, projectId, environmentId, request.user!.id);
    await this.sessions.setFlash(request.sessionId!, 'El archivo .env fue enviado exitosamente a S3');
    response.redirect(`/projects/${projectId}/environments/${environmentId}/variables`);
  }

  @Post('variables/export/google-drive')
  @RequireProjectPermission(ProjectPermissions.EXPORT_VALUES)
  async exportGoogleDrive(@Param('projectId') projectId: string, @Param('environmentId') environmentId: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    await this.deliver(IntegrationType.GOOGLE_DRIVE, projectId, environmentId, request.user!.id);
    await this.sessions.setFlash(request.sessionId!, 'El archivo .env fue enviado exitosamente a Google Drive');
    response.redirect(`/projects/${projectId}/environments/${environmentId}/variables`);
  }

  @Post('variables/export/email')
  @RequireProjectPermission(ProjectPermissions.EXPORT_VALUES)
  async exportEmail(@Param('projectId') projectId: string, @Param('environmentId') environmentId: string, @Body() dto: DeliveryEmailDto, @Req() request: Request, @Res() response: Response): Promise<void> {
    await this.deliver(IntegrationType.SMTP, projectId, environmentId, request.user!.id, dto.recipient);
    await this.sessions.setFlash(request.sessionId!, 'El archivo .env fue enviado exitosamente por email');
    response.redirect(`/projects/${projectId}/environments/${environmentId}/variables`);
  }

  private async deliver(type: IntegrationType, projectId: string, environmentId: string, userId: string, recipient?: string): Promise<void> {
    const current = await this.imports.getCurrentValues(projectId, environmentId);
    const filename = `${current.environment.project.slug}.${current.environment.name.toLowerCase()}.env`;
    await this.integrations.deliver(type, projectId, environmentId, userId, this.files.generate(current.variables), filename, recipient);
  }
}
