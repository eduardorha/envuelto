import { BadRequestException, Body, Controller, Get, Param, Post, Query, Render, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { IntegrationType, UserRole } from '../prisma/client';
import { AuthGuard, Roles, RolesGuard } from '../auth/auth.guards';
import { SessionService } from '../auth/session.service';
import { I18nService, normalizeLanguage, type SupportedLanguage } from '../i18n/i18n.service';
import { SaveIntegrationDto } from './dto/integration.dto';
import { IntegrationsService } from './integrations.service';

@Controller('admin/integrations')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class IntegrationsController {
  constructor(
    private readonly integrations: IntegrationsService,
    private readonly sessions: SessionService,
    private readonly i18n: I18nService,
  ) {}

  @Get()
  @Render('admin/integrations')
  async index(@Req() request: Request) {
    const lang = normalizeLanguage(request.lang);
    const flash = request.sessionId ? await this.sessions.consumeFlash(request.sessionId) : undefined;
    const integrations = await this.integrations.list();
    return {
      title: this.i18n.translate(lang, 'integrations.title'),
      user: request.user,
      flash,
      integrations: integrations.map((integration) => ({
        ...integration,
        typeLabel: this.typeLabel(integration.type, lang),
        supportsTargets: this.integrations.supportsTargets(integration.type),
      })),
    };
  }

  @Get('new')
  @Render('admin/integration-form')
  async newForm(@Req() request: Request) {
    const lang = normalizeLanguage(request.lang);
    const flash = request.sessionId ? await this.sessions.consumeFlash(request.sessionId) : undefined;
    return {
      title: this.i18n.translate(lang, 'integrations.create'),
      user: request.user,
      flash,
      editing: false,
      integration: null,
      configJson: JSON.stringify(this.exampleConfig(IntegrationType.WEBHOOK), null, 2),
      types: this.typeOptions(lang),
    };
  }

  @Get(':id/edit')
  @Render('admin/integration-form')
  async edit(@Param('id') id: string, @Req() request: Request) {
    const lang = normalizeLanguage(request.lang);
    const [integration, config, flash] = await Promise.all([
      this.integrations.get(id),
      this.integrations.getConfigForEdit(id),
      request.sessionId ? this.sessions.consumeFlash(request.sessionId) : Promise.resolve(undefined),
    ]);
    return {
      title: this.i18n.translate(lang, 'integrations.editTitle'),
      user: request.user,
      flash,
      editing: true,
      integration,
      configJson: JSON.stringify(config, null, 2),
      types: this.typeOptions(lang),
    };
  }

  @Post()
  async create(@Body() dto: SaveIntegrationDto, @Req() request: Request, @Res() response: Response): Promise<void> {
    try {
      const config = this.parseJson(dto.configJson, normalizeLanguage(request.lang));
      await this.integrations.create(dto.type, dto.name, config, dto.description);
      await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.integrationCreated'));
      response.redirect('/admin/integrations');
    } catch (error: unknown) {
      await this.sessions.setFlash(request.sessionId!, this.message(error, normalizeLanguage(request.lang)), 'error');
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
      const config = this.parseJson(dto.configJson, normalizeLanguage(request.lang));
      await this.integrations.update(id, dto.name, config, dto.description);
      await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.integrationUpdated'));
      response.redirect('/admin/integrations');
    } catch (error: unknown) {
      await this.sessions.setFlash(request.sessionId!, this.message(error, normalizeLanguage(request.lang)), 'error');
      response.redirect(`/admin/integrations/${id}/edit`);
    }
  }

  @Post(':id/delete')
  async remove(@Param('id') id: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    await this.integrations.remove(id);
    await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.integrationDeleted'));
    response.redirect('/admin/integrations');
  }

  @Post(':id/test')
  async test(@Param('id') id: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    try {
      const message = await this.integrations.test(id, request.user!.id);
      await this.sessions.setFlash(request.sessionId!, message);
    } catch (error: unknown) {
      await this.sessions.setFlash(request.sessionId!, this.message(error, normalizeLanguage(request.lang)), 'error');
    }
    response.redirect('/admin/integrations');
  }

  @Get(':id/targets')
  @Render('admin/integration-targets')
  async targets(@Param('id') id: string, @Req() request: Request) {
    const lang = normalizeLanguage(request.lang);
    const [integration, targets, projects, flash] = await Promise.all([
      this.integrations.get(id),
      this.integrations.listTargets(id),
      this.integrations.listProjectsWithEnvironments(),
      request.sessionId ? this.sessions.consumeFlash(request.sessionId) : Promise.resolve(undefined),
    ]);
    return {
      title: this.i18n.translate(lang, 'integrations.targets'),
      user: request.user,
      flash,
      integration,
      typeLabel: this.typeLabel(integration.type, lang),
      targets: targets.map((target) => ({
        ...target,
        scopeLabel:
          target.scopeType === 'GLOBAL'
            ? this.i18n.translate(lang, 'integrations.scopeGlobal')
            : target.scopeType === 'PROJECT'
              ? this.i18n.translate(lang, 'integrations.scopeProject', { name: target.project?.name ?? target.projectId })
              : this.i18n.translate(lang, 'integrations.scopeEnvironment', {
                  project: target.project?.name ?? '',
                  environment: target.environment?.label ?? target.environmentId,
                }),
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
      const config = body.configJson?.trim() ? this.parseJson(body.configJson, normalizeLanguage(request.lang)) : undefined;
      await this.integrations.createTarget(id, {
        scopeType: body.scopeType ?? '',
        projectId: body.projectId,
        environmentId: body.environmentId,
        config,
      });
      await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.targetSaved'));
    } catch (error: unknown) {
      await this.sessions.setFlash(request.sessionId!, this.message(error, normalizeLanguage(request.lang)), 'error');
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
    await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.targetDeleted'));
    response.redirect(`/admin/integrations/${id}/targets`);
  }

  @Get(':id/google-drive/oauth/start')
  async oauthStart(@Param('id') id: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    const state = this.integrations.createGoogleOAuthState(request.user!.id, id);
    response.redirect(await this.integrations.getGoogleOAuthUrl(state, id));
  }

  @Get('google-drive/oauth/callback')
  async oauthCallback(@Query('code') code: string, @Query('state') state: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    await this.integrations.completeGoogleOAuth(code, state, request.user!.id);
    await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.googleOAuthCompleted'));
    response.redirect('/admin/integrations');
  }

  private parseJson(value: string, lang: SupportedLanguage): unknown {
    try {
      return JSON.parse(value);
    } catch {
      throw new BadRequestException(this.i18n.translate(lang, 'integrations.invalidJson'));
    }
  }

  private message(error: unknown, lang: SupportedLanguage): string {
    return error instanceof Error ? error.message.slice(0, 500) : this.i18n.translate(lang, 'common.operationFailed');
  }

  private typeLabel(type: IntegrationType, lang: SupportedLanguage): string {
    switch (type) {
      case IntegrationType.S3: return this.i18n.translate(lang, 'integrations.types.S3.label');
      case IntegrationType.GOOGLE_DRIVE: return this.i18n.translate(lang, 'integrations.types.GOOGLE_DRIVE.label');
      case IntegrationType.SMTP: return this.i18n.translate(lang, 'integrations.types.SMTP.label');
      case IntegrationType.WEBHOOK: return this.i18n.translate(lang, 'integrations.types.WEBHOOK.label');
      case IntegrationType.SLACK: return this.i18n.translate(lang, 'integrations.types.SLACK.label');
      case IntegrationType.TEAMS: return this.i18n.translate(lang, 'integrations.types.TEAMS.label');
      default: return type;
    }
  }

  private typeOptions(lang: SupportedLanguage) {
    const options = [
      {
        value: IntegrationType.S3,
        label: this.typeLabel(IntegrationType.S3, lang),
        description: this.i18n.translate(lang, 'integrations.types.S3.description'),
        example: this.exampleConfig(IntegrationType.S3),
      },
      {
        value: IntegrationType.GOOGLE_DRIVE,
        label: this.typeLabel(IntegrationType.GOOGLE_DRIVE, lang),
        description: this.i18n.translate(lang, 'integrations.types.GOOGLE_DRIVE.description'),
        example: this.exampleConfig(IntegrationType.GOOGLE_DRIVE),
      },
      {
        value: IntegrationType.SMTP,
        label: this.typeLabel(IntegrationType.SMTP, lang),
        description: this.i18n.translate(lang, 'integrations.types.SMTP.description'),
        example: this.exampleConfig(IntegrationType.SMTP),
      },
      {
        value: IntegrationType.WEBHOOK,
        label: this.typeLabel(IntegrationType.WEBHOOK, lang),
        description: this.i18n.translate(lang, 'integrations.types.WEBHOOK.description'),
        example: this.exampleConfig(IntegrationType.WEBHOOK),
      },
      {
        value: IntegrationType.SLACK,
        label: this.typeLabel(IntegrationType.SLACK, lang),
        description: this.i18n.translate(lang, 'integrations.types.SLACK.description'),
        example: this.exampleConfig(IntegrationType.SLACK),
      },
      {
        value: IntegrationType.TEAMS,
        label: this.typeLabel(IntegrationType.TEAMS, lang),
        description: this.i18n.translate(lang, 'integrations.types.TEAMS.description'),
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
