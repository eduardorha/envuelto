import { ForbiddenException, Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { CsrfService } from './csrf.service';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Rutas multipart cuyo formulario se valida después de Multer. Para cualquier
 * otra ruta multipart se rechaza la petición: no se puede validar el cuerpo
 * antes de que el parser de archivos lo procese.
 */
const DEFERRED_MULTIPART_PATHS = [
  /^\/admin\/backups\/inspect\/?$/,
  /^\/projects\/[^/]+\/environments\/[^/]+\/variables\/import\/?$/,
];

@Injectable()
export class CsrfMiddleware implements NestMiddleware {
  constructor(private readonly csrf: CsrfService) {}

  use(request: Request, response: Response, next: NextFunction): void {
    const path = this.requestPath(request);

    if (path === '/health') {
      next();
      return;
    }

    response.locals.csrfToken = this.csrf.issueToken(request, response);

    if (!UNSAFE_METHODS.has(request.method)) {
      next();
      return;
    }

    if (this.isMultipart(request)) {
      if (this.isDeferredMultipartPath(path)) {
        next();
        return;
      }
      throw new ForbiddenException('Invalid CSRF token');
    }

    if (!this.csrf.isRequestValid(request)) {
      throw new ForbiddenException('Invalid CSRF token');
    }

    next();
  }

  private isMultipart(request: Request): boolean {
    return Boolean(request.is('multipart/form-data'));
  }

  private isDeferredMultipartPath(path: string): boolean {
    return DEFERRED_MULTIPART_PATHS.some((pattern) => pattern.test(path));
  }

  /**
   * Nest monta el middleware con un comodín y Express puede dejar `req.path`
   * como `/`. `originalUrl` conserva la ruta completa antes del montaje.
   */
  private requestPath(request: Request): string {
    const original = request.originalUrl || request.url || '';
    const path = original.split('?')[0].split('#')[0];
    return path || '/';
  }
}
