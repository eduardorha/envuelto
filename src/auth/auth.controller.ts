import { Body, Controller, Get, Post, Query, Render, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CookieOptions, Request, Response } from 'express';
import { setRequestActor } from '../common/request-context';
import { decodeCookieValue } from '../common/cookies';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { SsoConfigService } from '../sso/sso-config.service';
import { CsrfService } from '../security/csrf.service';
import { AuthService } from './auth.service';
import { AuthEventService, type LoginTarget } from './auth-event.service';
import { MfaService } from './mfa.service';
import { LoginDto } from './dto/login.dto';
import { MfaLoginDto } from './dto/mfa-login.dto';

@Controller()
export class AuthController {
  private readonly cookieName: string;
  private readonly mfaCookieName: string;
  private readonly secureCookie: boolean;

  constructor(
    private readonly auth: AuthService,
    private readonly authEvents: AuthEventService,
    private readonly mfa: MfaService,
    private readonly ssoConfig: SsoConfigService,
    private readonly csrf: CsrfService,
    private readonly i18n: I18nService,
    configService: ConfigService,
  ) {
    this.cookieName = configService.getOrThrow<string>('app.sessionCookieName');
    this.mfaCookieName = configService.getOrThrow<string>('app.mfaCookieName');
    this.secureCookie = configService.getOrThrow<boolean>('app.cookieSecure');
  }

  @Get('login')
  @Render('auth/login')
  async loginPage(
    @Req() request: Request,
    @Query('restored') restored?: string,
    @Query('invited') invited?: string,
  ): Promise<Record<string, unknown>> {
    return {
      user: request.user,
      title: this.i18n.translate(normalizeLanguage(request.lang), 'auth.loginPage'),
      restored: restored === '1',
      invited: invited === '1',
      sso: await this.ssoConfig.getPublicConfig(),
    };
  }

  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    // Evita reutilizar un desafío MFA de otra cuenta o de un intento anterior.
    this.clearMfaCookie(response);
    const sso = await this.ssoConfig.getPublicConfig();

    const lang = normalizeLanguage(request.lang);
    if (sso.enabled && !sso.allowLocalLogin) {
      response.status(403).render('auth/login', {
        title: this.i18n.translate(lang, 'auth.loginPage'),
        error: this.i18n.translate(lang, 'auth.localLoginDisabled'),
        sso,
      });
      return;
    }

    const target = this.loginTarget(dto.email, request);
    const currentState = await this.authEvents.lockState(target.email, target.ipAddress);
    if (currentState.locked) {
      this.renderLocked(response, target.email, currentState.retryAfterSeconds, sso, lang);
      return;
    }

    const user = await this.auth.validateCredentials(dto.email, dto.password);
    if (!user) {
      const failedState = await this.authEvents.registerFailure(target);
      if (failedState.locked) {
        this.renderLocked(response, target.email, failedState.retryAfterSeconds, sso, lang);
        return;
      }

      response.status(401).render('auth/login', {
        title: this.i18n.translate(lang, 'auth.loginPage'),
        error: this.i18n.translate(lang, 'auth.errors.invalidCredentials'),
        email: dto.email,
        sso,
      });
      return;
    }

    if (user.mfaEnabled) {
      const challenge = await this.mfa.createChallenge(user.id, user.email);
      response.cookie(this.mfaCookieName, challenge.token, this.mfaCookieOptions(challenge.expiresAt));
      response.redirect('/login/mfa');
      return;
    }

    await this.authEvents.registerSuccess(user.id, { ...target, email: user.email });
    setRequestActor(user.id);

    const session = await this.auth.createSession(user.id);
    this.csrf.rotateBinding(response);
    response.cookie(this.cookieName, session.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.secureCookie,
      expires: session.expiresAt,
      path: '/',
    });
    response.redirect('/dashboard');
  }

  @Get('login/mfa')
  async mfaPage(@Req() request: Request, @Res() response: Response): Promise<void> {
    const challenge = await this.mfa.resolveChallenge(this.readCookie(request.headers.cookie ?? '', this.mfaCookieName));
    if (!challenge) {
      this.clearMfaCookie(response);
      response.redirect('/login');
      return;
    }

    response.render('auth/mfa', {
      title: this.i18n.translate(normalizeLanguage(request.lang), 'auth.mfaHeroTitle'),
      user: undefined,
      email: challenge.email,
      error: null,
      attemptsLeft: Math.max(0, this.mfa.maxAttempts - challenge.attempts),
    });
  }

  @Post('login/mfa')
  async mfaLogin(
    @Body() dto: MfaLoginDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const lang = normalizeLanguage(request.lang);
    const challenge = await this.mfa.resolveChallenge(this.readCookie(request.headers.cookie ?? '', this.mfaCookieName));
    if (!challenge) {
      this.clearMfaCookie(response);
      response.redirect('/login');
      return;
    }

    const target: LoginTarget = {
      email: challenge.email,
      ipAddress: request.ip,
      userAgent: request.get('user-agent'),
    };
    const lockState = await this.authEvents.lockState(target.email, target.ipAddress);
    if (lockState.locked) {
      await this.mfa.deleteChallenge(challenge.id);
      this.clearMfaCookie(response);
      const sso = await this.ssoConfig.getPublicConfig().catch(() => undefined);
      this.renderLocked(response, challenge.email, lockState.retryAfterSeconds, sso, lang);
      return;
    }

    const mfaLockState = await this.authEvents.mfaLockState(challenge.userId);
    if (mfaLockState.locked) {
      await this.mfa.deleteChallenge(challenge.id);
      this.clearMfaCookie(response);
      const sso = await this.ssoConfig.getPublicConfig().catch(() => undefined);
      this.renderLocked(response, challenge.email, mfaLockState.retryAfterSeconds, sso, lang);
      return;
    }

    const verification = await this.mfa.verifyForUser(challenge.userId, dto.code);
    if (!verification.valid) {
      const state = await this.mfa.registerChallengeFailure(challenge.id);
      const failedState = await this.authEvents.registerMfaFailure(challenge.userId, challenge.email, target.ipAddress, 'invalid_mfa_code');
      if (state.locked || failedState.locked) {
        this.clearMfaCookie(response);
        const sso = await this.ssoConfig.getPublicConfig().catch(() => undefined);
        if (failedState.locked) {
          this.renderLocked(response, challenge.email, failedState.retryAfterSeconds, sso, lang);
          return;
        }
        response.status(429).render('auth/login', {
          title: this.i18n.translate(lang, 'auth.loginPage'),
          error: this.i18n.translate(lang, 'auth.errors.mfaTooManyAttempts'),
          email: challenge.email,
          sso,
        });
        return;
      }

      response.status(401).render('auth/mfa', {
        title: this.i18n.translate(lang, 'auth.mfaHeroTitle'),
        user: undefined,
        email: challenge.email,
        error: this.i18n.translate(lang, 'auth.errors.invalidMfaCode'),
        attemptsLeft: Math.max(0, this.mfa.maxAttempts - state.attempts),
      });
      return;
    }

    const consumed = await this.mfa.consumeChallenge(challenge.id);
    this.clearMfaCookie(response);
    if (!consumed) {
      response.status(401).render('auth/mfa', {
        title: this.i18n.translate(lang, 'auth.mfaHeroTitle'),
        user: undefined,
        email: challenge.email,
        error: this.i18n.translate(lang, 'auth.errors.invalidMfaCode'),
        attemptsLeft: 0,
      });
      return;
    }

    await this.authEvents.registerSuccess(challenge.userId, target, {
      mfa: true,
      mfaMethod: verification.method,
    });
    setRequestActor(challenge.userId);

    const session = await this.auth.createSession(challenge.userId);
    this.csrf.rotateBinding(response);
    response.cookie(this.cookieName, session.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.secureCookie,
      expires: session.expiresAt,
      path: '/',
    });
    response.redirect('/dashboard');
  }

  @Post('logout')
  async logout(@Req() request: Request, @Res() response: Response): Promise<void> {
    const token = this.readCookie(request.headers.cookie ?? '', this.cookieName);
    if (token) await this.auth.revokeSession(token);

    const target = this.loginTarget(request.user?.email ?? '', request);
    await this.authEvents.registerLogout(request.user?.id, target);

    this.clearMfaCookie(response);
    this.csrf.rotateBinding(response);
    response.clearCookie(this.cookieName, { httpOnly: true, sameSite: 'lax', secure: this.secureCookie, path: '/' });
    response.redirect('/login');
  }

  private loginTarget(email: string, request: Request): LoginTarget {
    return {
      email,
      ipAddress: request.ip,
      userAgent: request.get('user-agent'),
    };
  }

  private renderLocked(
    response: Response,
    email: string,
    retryAfterSeconds: number,
    sso: { enabled: boolean; allowLocalLogin: boolean; providerName: string } | undefined,
    lang: 'en' | 'es',
  ): void {
    const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
    response.setHeader('Retry-After', String(retryAfterSeconds));
    response.status(429).render('auth/login', {
      title: this.i18n.translate(lang, 'auth.loginPage'),
      error: this.i18n.translate(lang, 'auth.errors.tooManyAttempts', { minutes }),
      email,
      sso,
    });
  }

  private mfaCookieOptions(expiresAt?: Date): CookieOptions {
    return {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.secureCookie,
      path: '/',
      ...(expiresAt ? { expires: expiresAt } : {}),
    };
  }

  private clearMfaCookie(response: Response): void {
    response.clearCookie(this.mfaCookieName, this.mfaCookieOptions());
  }

  private readCookie(header: string, name: string): string | undefined {
    const item = header.split(';').find((part) => part.trim().startsWith(`${name}=`));
    return item ? decodeCookieValue(item.trim().slice(name.length + 1)) : undefined;
  }
}
