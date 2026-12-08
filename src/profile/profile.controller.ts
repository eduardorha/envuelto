import { BadRequestException, Body, Controller, Get, Post, Render, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthGuard } from '../auth/auth.guards';
import { SessionService } from '../auth/session.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ProfileService } from './profile.service';

@Controller('profile')
@UseGuards(AuthGuard)
export class ProfileController {
  constructor(
    private readonly profiles: ProfileService,
    private readonly sessions: SessionService,
  ) {}

  @Get()
  @Render('profile/index')
  async index(@Req() request: Request): Promise<Record<string, unknown>> {
    return {
      title: 'Mi perfil',
      user: request.user,
      profile: await this.profiles.getProfile(request.user!.id),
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
}
