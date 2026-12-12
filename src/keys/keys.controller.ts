import { Controller, Get, Render, Req, UseGuards } from '@nestjs/common';
import { UserRole } from '../prisma/client';
import type { Request } from 'express';
import { AuthGuard, Roles, RolesGuard } from '../auth/auth.guards';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { KeysService } from './keys.service';

@Controller('admin/keys')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class KeysController {
  constructor(
    private readonly keys: KeysService,
    private readonly i18n: I18nService,
  ) {}

  @Get()
  @Render('admin/keys')
  async index(@Req() request: Request): Promise<Record<string, unknown>> {
    const lang = normalizeLanguage(request.lang);
    return {
      title: this.i18n.translate(lang, 'keys.pageTitle'),
      user: request.user,
      status: await this.keys.getStatus(),
    };
  }
}
