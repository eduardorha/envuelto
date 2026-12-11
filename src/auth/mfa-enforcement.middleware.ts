import { Injectable, type NestMiddleware } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '../prisma/client';
import type { NextFunction, Request, Response } from 'express';

const ALLOWED_PATHS = [/^\/profile(\/|$)/, /^\/logout$/, /^\/login(\/|$)/, /^\/health$/];

/**
 * Si MFA_REQUIRED_FOR_ADMINS=true, un administrador sin MFA solo puede
 * acceder al perfil para configurarlo (y a login/logout/health).
 */
@Injectable()
export class MfaEnforcementMiddleware implements NestMiddleware {
  private readonly required: boolean;

  constructor(configService: ConfigService) {
    this.required = configService.getOrThrow<boolean>('app.mfaRequiredForAdmins');
  }

  use(request: Request, response: Response, next: NextFunction): void {
    const user = request.user;
    if (
      !this.required ||
      !user ||
      user.role !== UserRole.ADMIN ||
      user.mfaEnabled ||
      user.authMethod === 'sso'
    ) {
      next();
      return;
    }

    const path = (request.originalUrl || request.url || '/').split('?')[0].split('#')[0];
    if (ALLOWED_PATHS.some((pattern) => pattern.test(path))) {
      next();
      return;
    }

    response.redirect('/profile?mfaRequired=1');
  }
}
