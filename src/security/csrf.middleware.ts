import { ForbiddenException, Injectable, type NestMiddleware } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NextFunction, Request, Response } from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';

@Injectable()
export class CsrfMiddleware implements NestMiddleware {
  private readonly cookieName: string;
  private readonly secureCookie: boolean;

  constructor(config: ConfigService) {
    this.cookieName = config.getOrThrow<string>('app.csrfCookieName');
    this.secureCookie = config.getOrThrow<boolean>('app.cookieSecure');
  }

  use(request: Request, response: Response, next: NextFunction): void {
    const cookies = this.parseCookies(request.headers.cookie ?? '');
    const token = cookies[this.cookieName] ?? randomBytes(32).toString('base64url');
    response.cookie(this.cookieName, token, {
      httpOnly: false,
      sameSite: 'lax',
      secure: this.secureCookie,
      path: '/',
    });
    response.locals.csrfToken = token;

    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
      next();
      return;
    }

    const submitted = request.get('x-csrf-token') ?? request.body?.csrfToken ?? request.query.csrfToken;
    if (!submitted || !this.safeEqual(token, String(submitted))) throw new ForbiddenException('Invalid CSRF token');
    next();
  }

  private safeEqual(left: string, right: string): boolean {
    const a = Buffer.from(left);
    const b = Buffer.from(right);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private parseCookies(header: string): Record<string, string> {
    return header.split(';').reduce<Record<string, string>>((result, part) => {
      const index = part.indexOf('=');
      if (index < 0) return result;
      result[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
      return result;
    }, {});
  }
}
