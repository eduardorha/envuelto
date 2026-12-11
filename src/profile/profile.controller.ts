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
import type { Request, Response } from 'express';
import { AuthGuard } from '../auth/auth.guards';
import { MfaService } from '../auth/mfa.service';
import { SessionService } from '../auth/session.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { EnableMfaDto, MfaPasswordCodeDto } from './dto/mfa.dto';
import { ProfileService } from './profile.service';

@Controller('profile')
@UseGuards(AuthGuard)
export class ProfileController {
  constructor(
    private readonly profiles: ProfileService,
    private readonly sessions: SessionService,
    private readonly mfa: MfaService,
  ) {}

  @Get()
  @Render('profile/index')
  async index(
    @Req() request: Request,
    @Query('mfaRequired') mfaRequired?: string,
  ): Promise<Record<string, unknown>> {
    return {
      title: 'Mi perfil',
      user: request.user,
      profile: await this.profiles.getProfile(request.user!.id),
      flash: request.sessionId ? await this.sessions.consumeFlash(request.sessionId) : undefined,
      mfaRequired: mfaRequired === '1',
    };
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
      await this.sessions.setFlash(request.sessionId!, 'Contraseña actualizada correctamente; las demás sesiones se cerraron');
      response.redirect('/profile');
    } catch (error: unknown) {
      if (!(error instanceof BadRequestException)) throw error;
      response.status(400).render('profile/index', {
        title: 'Mi perfil',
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
      await this.redirectWithError(response, request, error, 'No se pudo iniciar la configuración de MFA.');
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
        title: 'Configurar MFA',
        user: request.user,
        ...enrollment,
        error: null,
      });
    } catch (error: unknown) {
      await this.redirectWithError(response, request, error, 'No hay una configuración MFA pendiente.');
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
        title: 'Códigos de recuperación',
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
          title: 'Configurar MFA',
          user: request.user,
          ...enrollment,
          error: error.message,
        });
      } catch {
        await this.redirectWithError(response, request, error, 'La configuración MFA expiró.');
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
      await this.sessions.setFlash(request.sessionId!, 'MFA desactivado correctamente');
      response.redirect('/profile');
    } catch (error: unknown) {
      await this.redirectWithError(response, request, error, 'No se pudo desactivar MFA.');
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
        title: 'Códigos de recuperación',
        user: request.user,
        recoveryCodes,
        action: 'regenerated',
      });
    } catch (error: unknown) {
      await this.redirectWithError(response, request, error, 'No se pudieron regenerar los códigos.');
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
