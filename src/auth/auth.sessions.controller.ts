import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Render,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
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
  async list(@Req() request: Request) {
    const lang = normalizeLanguage(request.lang);
    const sessions = await this.sessions.listSessions(request.user!.id);
    return {
      title: this.i18n.translate(lang, 'auth.sessionsTitle'),
      user: request.user,
      sessions: sessions.map((session) => ({
        ...session,
        isCurrent: false, // Se marca en la vista si coincide con request.sessionId
      })),
      currentSessionId: request.sessionId,
      lang,
    };
  }

  @Post('revoke-all')
  async revokeAll(
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.sessions.revokeAllExcept(request.user!.id, request.sessionId!);
    await response.clearCookie('env_session', {
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
      path: '/',
    });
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
