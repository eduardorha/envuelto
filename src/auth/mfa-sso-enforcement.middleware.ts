import { Injectable, type NestMiddleware } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '../prisma/client';
import type { NextFunction, Request, Response } from 'express';

const ALLOWED_PATHS = [
  /^\/profile(\/|$)/,
  /^\/logout$/,
  /^\/login(\/|$)/,
  /^\/auth\/sessions(\/|$)/,
  /^\/auth\/sessions\/revoke/,
  /^\/health$/,
  /^\/language$/,
];

/**
 * Si MFA_REQUIRED_FOR_SSO_ADMINS=true, un administrador que inicie sesión por SSO
 * pero no tenga MFA configurado solo puede acceder al perfil y a las sesiones
 * para configurar MFA.
 */
@Injectable()
export class MfaSsoEnforcementMiddleware implements NestMiddleware {
  private readonly required: boolean;

  constructor(configService: ConfigService) {
    this.required = configService.getOrThrow<boolean>('app.mfaRequiredForSsoAdmins');
  }

  use(request: Request, response: Response, next: NextFunction): void {
    const user = request.user;
    if (
      !this.required ||
      !user ||
      user.role !== UserRole.ADMIN ||
      user.authMethod !== 'sso' ||
      user.mfaEnabled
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
