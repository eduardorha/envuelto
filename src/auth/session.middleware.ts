import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { setRequestActor } from '../common/request-context';
import { SessionService } from './session.service';

@Injectable()
export class SessionMiddleware implements NestMiddleware {
  private readonly cookieName: string;

  constructor(
    private readonly sessions: SessionService,
    configService: ConfigService,
  ) {
    this.cookieName = configService.getOrThrow<string>('app.sessionCookieName');
  }

  async use(request: Request, _response: Response, next: NextFunction): Promise<void> {
    const token = this.parseCookies(request.headers.cookie ?? '')[this.cookieName];
    if (token) {
      const session = await this.sessions.resolve(token);
      if (session) {
        request.user = session.user;
        request.sessionId = session.id;
        setRequestActor(session.user.id);
      }
    }
    next();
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
