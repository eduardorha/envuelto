import { Controller, Get, Param, Post, Query, Render, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthGuard } from './auth.guards';
import { SessionService } from './session.service';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';

@Controller('auth/sessions')
@UseGuards(AuthGuard)
export class AuthSessionsController {
  constructor(
    private readonly sessions: SessionService,
    private readonly i18n: I18nService,
  ) {}

  @Get()
  @Render('auth/sessions')
  async list(@Req() request: Request, @Query('revoked') revoked?: string) {
    const lang = normalizeLanguage(request.lang);
    return {
      title: this.i18n.translate(lang, 'auth.sessionsTitle'),
      user: request.user,
      sessions: await this.sessions.listSessions(request.user!.id),
      currentSessionId: request.sessionId,
      revoked: revoked === '1',
      lang,
    };
  }

  /**
   * Revoca todas las sesiones excepto la actual. No toca la cookie de sesión:
   * la sesión desde la que se ejecuta la acción debe seguir autenticada.
   */
  @Post('revoke-all')
  async revokeAll(
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.sessions.revokeAllExcept(request.user!.id, request.sessionId!);
    response.redirect('/auth/sessions?revoked=1');
  }

  @Post('revoke/:sessionId')
  async revokeOne(
    @Param('sessionId') sessionId: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.sessions.revokeSessionById(request.user!.id, sessionId);
    response.redirect('/auth/sessions?revoked=1');
  }
}
