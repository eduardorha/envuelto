import { Controller, Get, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthEventResult, AuthEventType } from '../prisma/client';
import type { CookieOptions, Request, Response } from 'express';
import { AuditService } from '../audit/audit.service';
import { AuthEventService } from '../auth/auth-event.service';
import { SessionService } from '../auth/session.service';
import { setRequestActor } from '../common/request-context';
import { PrismaService } from '../prisma/prisma.service';
import { CsrfService } from '../security/csrf.service';
import { SsoConfigService } from './sso-config.service';
import { SsoLoginError, SsoService } from './sso.service';

@Controller('auth/oidc')
export class SsoController {
  private readonly stateCookieName: string;
  private readonly sessionCookieName: string;
  private readonly secureCookie: boolean;

  constructor(
    private readonly sso: SsoService,
    private readonly configs: SsoConfigService,
    private readonly sessions: SessionService,
    private readonly authEvents: AuthEventService,
    private readonly csrf: CsrfService,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    configService: ConfigService,
  ) {
    this.stateCookieName = configService.getOrThrow<string>('app.ssoCookieName');
    this.sessionCookieName = configService.getOrThrow<string>('app.sessionCookieName');
    this.secureCookie = configService.getOrThrow<boolean>('app.cookieSecure');
  }

  @Get('start')
  async start(@Req() request: Request, @Res() response: Response): Promise<void> {
    try {
      const returnTo = typeof request.query.returnTo === 'string' ? request.query.returnTo : undefined;
      const result = await this.sso.start(request, returnTo);
      response.cookie(this.stateCookieName, result.state, {
        ...this.stateCookieOptions(),
        maxAge: result.maxAgeMs,
      });
      response.redirect(result.url);
    } catch (error: unknown) {
      await this.renderLoginError(response, error);
    }
  }

  @Get('callback')
  async callback(@Req() request: Request, @Res() response: Response): Promise<void> {
    const cookieState = this.readCookie(request.headers.cookie ?? '', this.stateCookieName);
    response.clearCookie(this.stateCookieName, this.stateCookieOptions());

    try {
      const result = await this.sso.callback(request, cookieState);
      setRequestActor(result.user.id);
      await this.authEvents.registerSuccess(
        result.user.id,
        {
          email: result.user.email,
          ipAddress: request.ip,
          userAgent: request.get('user-agent'),
        },
        { sso: true, provider: 'oidc' },
      );

      const session = await this.sessions.create(result.user.id, 'sso');
      this.csrf.rotateBinding(response);
      response.cookie(this.sessionCookieName, session.token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: this.secureCookie,
        expires: session.expiresAt,
        path: '/',
      });
      response.redirect(result.redirectTo);
    } catch (error: unknown) {
      const email = error instanceof SsoLoginError ? error.email : undefined;
      await this.audit
        .recordAuthEvent(this.prisma, {
          type: AuthEventType.LOGIN_FAILED,
          result: AuthEventResult.FAILURE,
          email,
          reason: 'sso_error',
          metadata: { provider: 'oidc' },
        })
        .catch(() => undefined);
      await this.renderLoginError(response, error);
    }
  }

  private async renderLoginError(response: Response, error: unknown): Promise<void> {
    const sso = await this.configs.getPublicConfig().catch(() => undefined);
    const message =
      error instanceof SsoLoginError
        ? error.message
        : 'No se pudo completar el inicio de sesión con SSO.';
    response.status(400).render('auth/login', {
      title: 'Iniciar sesión',
      user: undefined,
      error: message,
      sso,
    });
  }

  private stateCookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.secureCookie,
      path: '/',
    };
  }

  private readCookie(header: string, name: string): string | undefined {
    const item = header.split(';').find((part) => part.trim().startsWith(`${name}=`));
    return item ? decodeURIComponent(item.trim().slice(name.length + 1)) : undefined;
  }
}
