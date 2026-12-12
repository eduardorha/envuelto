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
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { AuthAdminService } from './auth.admin.service';
import { AcceptInvitationDto } from './dto/accept-invitation.dto';

@Controller('signup-invitation')
export class InvitationController {
  constructor(
    private readonly adminUsers: AuthAdminService,
    private readonly i18n: I18nService,
  ) {}

  @Get()
  @Render('auth/signup-invitation')
  async page(@Query('token') token = '', @Req() request: Request) {
    const lang = normalizeLanguage(request.lang);
    const invitation = await this.adminUsers.getInvitationByToken(token);
    return {
      title: this.i18n.translate(lang, 'invitation.title'),
      user: request.user,
      token,
      invitation,
      invalidToken: !invitation,
    };
  }

  @Post()
  async accept(
    @Body() dto: AcceptInvitationDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const lang = normalizeLanguage(request.lang);
    try {
      await this.adminUsers.acceptInvitation(dto);
      response.redirect('/login?invited=1');
    } catch (error: unknown) {
      if (!(error instanceof BadRequestException)) throw error;
      const invitation = await this.adminUsers.getInvitationByToken(dto.token);
      response.status(400).render('auth/signup-invitation', {
        title: this.i18n.translate(lang, 'invitation.title'),
        user: request.user,
        token: dto.token,
        invitation,
        invalidToken: !invitation,
        error: error.message,
        csrfToken: response.locals.csrfToken,
      });
    }
  }
}
