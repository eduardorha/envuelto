import {
  ForbiddenException,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Observable } from 'rxjs';
import { CsrfService } from './csrf.service';

/**
 * Valida el token de un formulario multipart después de que Multer haya
 * procesado el cuerpo. Se aplica siempre después de FileInterceptor.
 */
@Injectable()
export class CsrfMultipartInterceptor implements NestInterceptor {
  constructor(private readonly csrf: CsrfService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    if (!this.csrf.isRequestValid(request)) {
      throw new ForbiddenException('Invalid CSRF token');
    }
    return next.handle();
  }
}
