import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Query,
  Render,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { AuthGuard } from '../auth/auth.guards';
import { MfaService } from '../auth/mfa.service';
import { SessionService } from '../auth/session.service';
import { I18nService, LANGUAGE_COOKIE_NAME, normalizeLanguage } from '../i18n/i18n.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { EnableMfaDto, MfaPasswordCodeDto } from './dto/mfa.dto';
import { UpdateLanguageDto } from './dto/update-language.dto';
import { ProfileService } from './profile.service';

@Controller('profile')
@UseGuards(AuthGuard)
export class ProfileController {
  private readonly secureCookie: boolean;

  constructor(
    private readonly profiles: ProfileService,
    private readonly sessions: SessionService,
    private readonly mfa: MfaService,
    private readonly i18n: I18nService,
    configService: ConfigService,
  ) {
    this.secureCookie = configService.getOrThrow<boolean>('app.cookieSecure');
  }

  @Get()
  @Render('profile/index')
  async index(
    @Req() request: Request,
    @Query('mfaRequired') mfaRequired?: string,
  ): Promise<Record<string, unknown>> {
    const lang = normalizeLanguage(request.lang ?? request.user?.languagePreference);
    return {
      title: this.i18n.translate(lang, 'profile.title'),
      user: request.user,
      profile: await this.profiles.getProfile(request.user!.id),
      flash: request.sessionId ? await this.sessions.consumeFlash(request.sessionId) : undefined,
      mfaRequired: mfaRequired === '1',
      currentLanguage: lang,
    };
  }

  @Get('language')
  @Render('profile/language')
  async languagePage(@Req() request: Request): Promise<Record<string, unknown>> {
    const profile = await this.profiles.getProfile(request.user!.id);
    const lang = normalizeLanguage(request.lang ?? profile.languagePreference);
    return {
      title: this.i18n.translate(lang, 'profile.languageTitle'),
      user: request.user,
      profile,
      currentLanguage: lang,
      flash: request.sessionId ? await this.sessions.consumeFlash(request.sessionId) : undefined,
    };
  }

  @Post('language')
  async updateLanguage(
    @Body() dto: UpdateLanguageDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const language = await this.profiles.updateLanguage(request.user!.id, dto.language);
    response.cookie(LANGUAGE_COOKIE_NAME, language, {
      httpOnly: false,
      sameSite: 'lax',
      secure: this.secureCookie,
      path: '/',
      maxAge: 365 * 24 * 60 * 60 * 1000,
    });
    if (request.sessionId) {
      await this.sessions.setFlash(
        request.sessionId,
        this.i18n.translate(language, 'profile.languageUpdated'),
      );
    }
    response.redirect('/profile');
  }

  @Post('password')
  async changePassword(
    @Body() dto: ChangePasswordDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    try {
      await this.profiles.changePassword(
        request.user!.id,
        dto.currentPassword,
        dto.newPassword,
        dto.confirmPassword,
        request.sessionId!,
        dto.mfaCode,
      );
      await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.passwordChanged'));
      response.redirect('/profile');
    } catch (error: unknown) {
      if (!(error instanceof BadRequestException)) throw error;
      response.status(400).render('profile/index', {
        title: this.i18n.translate(normalizeLanguage(request.lang), 'profile.title'),
        user: request.user,
        profile: await this.profiles.getProfile(request.user!.id),
        error: error.message,
      });
    }
  }

  @Post('mfa/setup')
  async startMfaSetup(@Req() request: Request, @Res() response: Response): Promise<void> {
    try {
      await this.mfa.beginEnrollment(request.user!.id, request.user!.email);
      response.redirect('/profile/mfa/setup');
    } catch (error: unknown) {
      await this.redirectWithError(response, request, error, this.i18n.translate(normalizeLanguage(request.lang), 'profile.mfaSetupError'));
    }
  }

  @Get('mfa/setup')
  async mfaSetup(@Req() request: Request, @Res() response: Response): Promise<void> {
    try {
      const enrollment = await this.mfa.getPendingEnrollment(
        request.user!.id,
        request.user!.email,
      );
      response.render('profile/mfa-setup', {
        title: this.i18n.translate(normalizeLanguage(request.lang), 'profile.mfaSetup'),
        user: request.user,
        ...enrollment,
        error: null,
      });
    } catch (error: unknown) {
      await this.redirectWithError(response, request, error, this.i18n.translate(normalizeLanguage(request.lang), 'profile.mfaNoPending'));
    }
  }

  @Post('mfa/enable')
  async enableMfa(
    @Body() dto: EnableMfaDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    try {
      const recoveryCodes = await this.mfa.confirmEnrollment(
        request.user!.id,
        request.user!.email,
        dto.code,
      );
      response.status(200).render('profile/mfa-recovery', {
        title: this.i18n.translate(normalizeLanguage(request.lang), 'profile.mfaRecoveryCodes'),
        user: request.user,
        recoveryCodes,
        action: 'enabled',
      });
    } catch (error: unknown) {
      if (!(error instanceof BadRequestException)) throw error;
      try {
        const enrollment = await this.mfa.getPendingEnrollment(
          request.user!.id,
          request.user!.email,
        );
        response.status(400).render('profile/mfa-setup', {
          title: this.i18n.translate(normalizeLanguage(request.lang), 'profile.mfaSetup'),
          user: request.user,
          ...enrollment,
          error: error.message,
        });
      } catch {
        await this.redirectWithError(response, request, error, this.i18n.translate(normalizeLanguage(request.lang), 'profile.mfaExpiredError'));
      }
    }
  }

  @Post('mfa/disable')
  async disableMfa(
    @Body() dto: MfaPasswordCodeDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    try {
      await this.mfa.disable(request.user!.id, dto.password, dto.code);
      await this.sessions.setFlash(request.sessionId!, this.i18n.translate(normalizeLanguage(request.lang), 'flash.mfaDisabled'));
      response.redirect('/profile');
    } catch (error: unknown) {
      await this.redirectWithError(response, request, error, this.i18n.translate(normalizeLanguage(request.lang), 'profile.mfaDisableError'));
    }
  }

  @Post('mfa/recovery-codes')
  async regenerateRecoveryCodes(
    @Body() dto: MfaPasswordCodeDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    try {
      const recoveryCodes = await this.mfa.regenerateRecoveryCodes(
        request.user!.id,
        dto.password,
        dto.code,
      );
      response.status(200).render('profile/mfa-recovery', {
        title: this.i18n.translate(normalizeLanguage(request.lang), 'profile.mfaRecoveryCodes'),
        user: request.user,
        recoveryCodes,
        action: 'regenerated',
      });
    } catch (error: unknown) {
      await this.redirectWithError(response, request, error, this.i18n.translate(normalizeLanguage(request.lang), 'profile.mfaRecoveryError'));
    }
  }

  private async redirectWithError(
    response: Response,
    request: Request,
    error: unknown,
    fallback: string,
  ): Promise<void> {
    if (!(error instanceof BadRequestException)) throw error;
    await this.sessions.setFlash(request.sessionId!, error.message || fallback, 'error');
    response.redirect('/profile');
  }
}
