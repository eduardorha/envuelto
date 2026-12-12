import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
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

    const cookies = this.parseCookies(request.headers.cookie ?? '');
    if (cookies[LANGUAGE_COOKIE_NAME]) {
      return normalizeLanguage(cookies[LANGUAGE_COOKIE_NAME]);
    }

    return DEFAULT_LANGUAGE;
  }

  private parseCookies(header: string): Record<string, string> {
    return header.split(';').reduce<Record<string, string>>((cookies, part) => {
      const separator = part.indexOf('=');
      if (separator < 0) return cookies;
      const key = part.slice(0, separator).trim();
      const value = part.slice(separator + 1).trim();
      if (key) cookies[key] = decodeURIComponent(value);
      return cookies;
    }, {});
  }
}
