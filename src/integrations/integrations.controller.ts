import { BadRequestException, Body, Controller, Get, Param, Post, Query, Render, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { IntegrationType, UserRole } from '../prisma/client';
import { AuthGuard, Roles, RolesGuard } from '../auth/auth.guards';
import { SessionService } from '../auth/session.service';
import { SaveIntegrationDto } from './dto/integration.dto';
import { IntegrationsService } from './integrations.service';

@Controller('admin/integrations')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class IntegrationsController {
  constructor(
    private readonly integrations: IntegrationsService,
    private readonly sessions: SessionService,
  ) {}

  @Get()
  @Render('admin/integrations')
  async index(@Req() request: Request) {
    const flash = request.sessionId ? await this.sessions.consumeFlash(request.sessionId) : undefined;
    const integrations = await this.integrations.list();
    return {
      title: 'Integraciones',
      user: request.user,
      flash,
      integrations: integrations.map((integration) => ({
        ...integration,
        typeLabel: this.typeLabel(integration.type),
        supportsTargets: this.integrations.supportsTargets(integration.type),
      })),
    };
  }

  @Get('new')
  @Render('admin/integration-form')
  newForm(@Req() request: Request) {
    return {
      title: 'Nueva integración',
      user: request.user,
      editing: false,
      integration: null,
      configJson: JSON.stringify(this.exampleConfig(IntegrationType.WEBHOOK), null, 2),
      types: this.typeOptions(),
    };
  }

  @Get(':id/edit')
  @Render('admin/integration-form')
  async edit(@Param('id') id: string, @Req() request: Request) {
    const integration = await this.integrations.get(id);
    const config = await this.integrations.getConfig(id);
    return {
      title: 'Editar integración',
      user: request.user,
      editing: true,
      integration,
      configJson: JSON.stringify(config, null, 2),
      types: this.typeOptions(),
    };
  }

  @Post()
  async create(@Body() dto: SaveIntegrationDto, @Req() request: Request, @Res() response: Response): Promise<void> {
    try {
      const config = this.parseJson(dto.configJson);
      await this.integrations.create(dto.type, dto.name, config, dto.description);
      await this.sessions.setFlash(request.sessionId!, 'Integración creada correctamente');
      response.redirect('/admin/integrations');
    } catch (error: unknown) {
      await this.sessions.setFlash(request.sessionId!, this.message(error), 'error');
      response.redirect('/admin/integrations/new');
    }
  }

  @Post(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: SaveIntegrationDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    try {
      const config = this.parseJson(dto.configJson);
      await this.integrations.update(id, dto.name, config, dto.description);
      await this.sessions.setFlash(request.sessionId!, 'Integración actualizada correctamente');
      response.redirect('/admin/integrations');
    } catch (error: unknown) {
      await this.sessions.setFlash(request.sessionId!, this.message(error), 'error');
      response.redirect(`/admin/integrations/${id}/edit`);
    }
  }

  @Post(':id/delete')
  async remove(@Param('id') id: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    await this.integrations.remove(id);
    await this.sessions.setFlash(request.sessionId!, 'Integración eliminada');
    response.redirect('/admin/integrations');
  }

  @Post(':id/test')
  async test(@Param('id') id: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    try {
      const message = await this.integrations.test(id, request.user!.id);
      await this.sessions.setFlash(request.sessionId!, message);
    } catch (error: unknown) {
      await this.sessions.setFlash(request.sessionId!, this.message(error), 'error');
    }
    response.redirect('/admin/integrations');
  }

  @Get(':id/targets')
  @Render('admin/integration-targets')
  async targets(@Param('id') id: string, @Req() request: Request) {
    const [integration, targets, projects] = await Promise.all([
      this.integrations.get(id),
      this.integrations.listTargets(id),
      this.integrations.listProjectsWithEnvironments(),
    ]);
    return {
      title: 'Destinos de integración',
      user: request.user,
      integration,
      typeLabel: this.typeLabel(integration.type),
      targets: targets.map((target) => ({
        ...target,
        scopeLabel:
          target.scopeType === 'GLOBAL'
            ? 'Global'
            : target.scopeType === 'PROJECT'
              ? `Proyecto · ${target.project?.name ?? target.projectId}`
              : `Ambiente · ${target.project?.name ?? ''} / ${target.environment?.label ?? target.environmentId}`,
        configJson: JSON.stringify(target.config ?? {}, null, 2),
      })),
      projects,
    };
  }

  @Post(':id/targets')
  async createTarget(
    @Param('id') id: string,
    @Body() body: { scopeType?: string; projectId?: string; environmentId?: string; configJson?: string },
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    try {
      const config = body.configJson?.trim() ? this.parseJson(body.configJson) : undefined;
      await this.integrations.createTarget(id, {
        scopeType: body.scopeType ?? '',
        projectId: body.projectId,
        environmentId: body.environmentId,
        config,
      });
      await this.sessions.setFlash(request.sessionId!, 'Destino guardado');
    } catch (error: unknown) {
      await this.sessions.setFlash(request.sessionId!, this.message(error), 'error');
    }
    response.redirect(`/admin/integrations/${id}/targets`);
  }

  @Post(':id/targets/:targetId/delete')
  async deleteTarget(
    @Param('id') id: string,
    @Param('targetId') targetId: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.integrations.deleteTarget(id, targetId);
    await this.sessions.setFlash(request.sessionId!, 'Destino eliminado');
    response.redirect(`/admin/integrations/${id}/targets`);
  }

  @Get(':id/google-drive/oauth/start')
  async oauthStart(@Param('id') id: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    const state = this.integrations.createGoogleOAuthState(request.user!.id, id);
    response.redirect(await this.integrations.getGoogleOAuthUrl(state, id));
  }

  @Get('google-drive/oauth/callback')
  async oauthCallback(@Query('code') code: string, @Query('state') state: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    await this.integrations.completeGoogleOAuth(code, state);
    await this.sessions.setFlash(request.sessionId!, 'Google OAuth completado correctamente');
    response.redirect('/admin/integrations');
  }

  private parseJson(value: string): unknown {
    try {
      return JSON.parse(value);
    } catch {
      throw new BadRequestException('La configuración debe ser JSON válido');
    }
  }

  private message(error: unknown): string {
    return error instanceof Error ? error.message.slice(0, 500) : 'No se pudo completar la operación';
  }

  private typeLabel(type: IntegrationType): string {
    switch (type) {
      case IntegrationType.S3: return 'S3 / S3-compatible';
      case IntegrationType.GOOGLE_DRIVE: return 'Google Drive';
      case IntegrationType.SMTP: return 'SMTP';
      case IntegrationType.WEBHOOK: return 'Webhook genérico';
      case IntegrationType.SLACK: return 'Slack';
      case IntegrationType.TEAMS: return 'Microsoft Teams';
      default: return type;
    }
  }

  private typeOptions() {
    const options = [
      {
        value: IntegrationType.S3,
        label: this.typeLabel(IntegrationType.S3),
        description: 'Sube archivos .env a un bucket S3 o compatible.',
        example: this.exampleConfig(IntegrationType.S3),
      },
      {
        value: IntegrationType.GOOGLE_DRIVE,
        label: this.typeLabel(IntegrationType.GOOGLE_DRIVE),
        description: 'Sube archivos .env a una carpeta de Google Drive.',
        example: this.exampleConfig(IntegrationType.GOOGLE_DRIVE),
      },
      {
        value: IntegrationType.SMTP,
        label: this.typeLabel(IntegrationType.SMTP),
        description: 'Envía archivos .env por correo electrónico.',
        example: this.exampleConfig(IntegrationType.SMTP),
      },
      {
        value: IntegrationType.WEBHOOK,
        label: this.typeLabel(IntegrationType.WEBHOOK),
        description: 'Envía eventos del sistema a una URL HTTP con firma HMAC opcional.',
        example: this.exampleConfig(IntegrationType.WEBHOOK),
      },
      {
        value: IntegrationType.SLACK,
        label: this.typeLabel(IntegrationType.SLACK),
        description: 'Notifica eventos en un canal de Slack mediante Incoming Webhook.',
        example: this.exampleConfig(IntegrationType.SLACK),
      },
      {
        value: IntegrationType.TEAMS,
        label: this.typeLabel(IntegrationType.TEAMS),
        description: 'Notifica eventos en Microsoft Teams mediante webhook.',
        example: this.exampleConfig(IntegrationType.TEAMS),
      },
    ];
    return options.map((option) => ({
      ...option,
      exampleJson: JSON.stringify(option.example, null, 2),
    }));
  }

  private exampleConfig(type: IntegrationType): Record<string, unknown> {
    switch (type) {
      case IntegrationType.S3:
        return { region: 'us-east-1', bucket: 'private-env-files', prefix: 'environment-files' };
      case IntegrationType.GOOGLE_DRIVE:
        return { mode: 'service_account', folderId: 'google-drive-folder-id', serviceAccountJson: { client_email: 'service-account@example.com', private_key: 'PRIVATE_KEY_PLACEHOLDER' } };
      case IntegrationType.SMTP:
        return { host: 'smtp.example.com', port: 587, secure: false, user: 'smtp-user', password: 'SMTP_PASSWORD_PLACEHOLDER', from: 'environment@example.com' };
      case IntegrationType.WEBHOOK:
        return { url: 'https://example.com/hooks/envuelto', secret: 'optional-hmac-secret', events: ['change_request.created', 'change_request.applied'] };
      case IntegrationType.SLACK:
        return { webhookUrl: 'https://hooks.slack.com/services/...', events: ['change_request.created', 'change_request.applied'], channel: '#envuelto' };
      case IntegrationType.TEAMS:
        return { webhookUrl: 'https://outlook.office.com/webhook/...', events: ['change_request.created', 'change_request.applied'] };
      default:
        return {};
    }
  }
}
