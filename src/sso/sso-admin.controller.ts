import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Render,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '../prisma/client';
import type { Request, Response } from 'express';
import { AuthGuard, Roles, RolesGuard } from '../auth/auth.guards';
import { SessionService } from '../auth/session.service';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { SsoConfigDto } from './dto/sso-config.dto';
import { SsoConfigService } from './sso-config.service';
import { SsoService } from './sso.service';

@Controller('admin/sso')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class SsoAdminController {
  constructor(
    private readonly configs: SsoConfigService,
    private readonly sso: SsoService,
    private readonly sessions: SessionService,
    private readonly i18n: I18nService,
  ) {}

  @Get()
  @Render('admin/sso')
  async index(@Req() request: Request): Promise<Record<string, unknown>> {
    return {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'sso.pageTitle'),
      user: request.user,
      config: await this.configs.getAdminConfig(),
      suggestedRedirectUri: this.configs.suggestedRedirectUri(request),
      roles: Object.values(UserRole),
      flash: request.sessionId ? await this.sessions.consumeFlash(request.sessionId) : undefined,
    };
  }

  @Post()
  async save(
    @Body() dto: SsoConfigDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    try {
      await this.configs.save(
        {
          enabled: dto.enabled,
          providerName: dto.providerName,
          issuer: dto.issuer,
          clientId: dto.clientId,
          clientSecret: dto.clientSecret,
          clearClientSecret: dto.clearClientSecret,
          tokenEndpointAuthMethod: dto.tokenEndpointAuthMethod,
          redirectUri: dto.redirectUri,
          scopes: dto.scopes,
          allowLocalLogin: dto.allowLocalLogin,
          autoProvision: dto.autoProvision,
          defaultRole: dto.defaultRole,
          adminGroupClaim: dto.adminGroupClaim,
          adminGroupValue: dto.adminGroupValue,
          syncAdminRole: dto.syncAdminRole,
        },
        request.user!.id,
      );
      await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.ssoSaved'));
      response.redirect('/admin/sso');
    } catch (error: unknown) {
      if (!(error instanceof BadRequestException)) throw error;
      await this.sessions.setFlash(request.sessionId!, error.message, 'error');
      response.redirect('/admin/sso');
    }
  }

  @Post('test')
  async test(@Req() request: Request, @Res() response: Response): Promise<void> {
    try {
      const result = await this.sso.testDiscovery();
      const lang = normalizeLanguage(request.lang);
      await this.sessions.setFlash(
        request.sessionId!,
        this.i18n.translate(lang, 'flash.ssoDiscoveryOk', { issuer: result.issuer }),
      );
    } catch (error: unknown) {
      const lang = normalizeLanguage(request.lang);
      const message =
        error instanceof BadRequestException || error instanceof Error
          ? error.message
          : this.i18n.translate(lang, 'sso.adminTestError');
      await this.sessions.setFlash(request.sessionId!, message, 'error');
    }
    response.redirect('/admin/sso');
  }
}
