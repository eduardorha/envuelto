import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { parseCookieHeader } from '../common/cookies';
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_COOKIE_NAME,
  normalizeLanguage,
  type SupportedLanguage,
} from './i18n.service';

@Injectable()
export class LanguageMiddleware implements NestMiddleware {
  use(request: Request, response: Response, next: NextFunction): void {
    const lang = this.resolveLanguage(request);
    request.lang = lang;
    response.locals.lang = lang;
    response.locals.isEn = lang === 'en';
    response.locals.isEs = lang === 'es';
    next();
  }

  private resolveLanguage(request: Request): SupportedLanguage {
    if (request.user?.languagePreference) {
      return normalizeLanguage(request.user.languagePreference);
    }

    const cookies = parseCookieHeader(request.headers.cookie);
    if (cookies[LANGUAGE_COOKIE_NAME]) {
      return normalizeLanguage(cookies[LANGUAGE_COOKIE_NAME]);
    }

    return DEFAULT_LANGUAGE;
  }
}
