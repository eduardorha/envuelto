import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { setRequestActor } from '../common/request-context';
import { parseCookieHeader } from '../common/cookies';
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
    const token = parseCookieHeader(request.headers.cookie)[this.cookieName];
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
}
