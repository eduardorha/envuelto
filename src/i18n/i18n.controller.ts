import { Body, Controller, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateLanguageDto } from '../profile/dto/update-language.dto';
import { LANGUAGE_COOKIE_NAME } from './i18n.service';

@Controller('language')
export class I18nController {
  private readonly secureCookie: boolean;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService,
  ) {
    this.secureCookie = configService.getOrThrow<boolean>('app.cookieSecure');
  }

  @Post()
  async switchLanguage(
    @Body() dto: UpdateLanguageDto,
    @Body('redirectTo') redirectTo: string | undefined,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    if (request.user?.id) {
      await this.prisma.user.update({
        where: { id: request.user.id },
        data: { languagePreference: dto.language },
      });
    }

    response.cookie(LANGUAGE_COOKIE_NAME, dto.language, {
      httpOnly: false,
      sameSite: 'lax',
      secure: this.secureCookie,
      path: '/',
      maxAge: 365 * 24 * 60 * 60 * 1000,
    });

    const target = this.safeRedirect(redirectTo);
    response.redirect(target);
  }

  private safeRedirect(value?: string): string {
    if (!value) return '/login';
    const trimmed = value.trim();
    if (
      !trimmed.startsWith('/') ||
      trimmed.startsWith('//') ||
      trimmed.includes('\\') ||
      /[\u0000-\u001f\u007f]/.test(trimmed) ||
      /%2f|%5c/i.test(trimmed)
    ) {
      return '/login';
    }
    return trimmed;
  }
}
