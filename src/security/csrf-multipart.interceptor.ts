import { rm } from 'node:fs/promises';
import {
  ForbiddenException,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Observable } from 'rxjs';
import { catchError, throwError } from 'rxjs';
import { CsrfService } from './csrf.service';

type RequestWithUpload = Request & {
  file?: { path?: string };
  files?: Array<{ path?: string }> | Record<string, Array<{ path?: string }>>;
};

function uploadedPaths(request: RequestWithUpload): string[] {
  const paths: string[] = [];
  if (request.file?.path) paths.push(request.file.path);
  if (Array.isArray(request.files)) {
    for (const file of request.files) {
      if (file.path) paths.push(file.path);
    }
  } else if (request.files && typeof request.files === 'object') {
    for (const group of Object.values(request.files)) {
      for (const file of group) {
        if (file.path) paths.push(file.path);
      }
    }
  }
  return paths;
}

/**
 * Valida el token de un formulario multipart después de que Multer haya
 * procesado el cuerpo. Se aplica siempre después de FileInterceptor.
 */
@Injectable()
export class CsrfMultipartInterceptor implements NestInterceptor {
  constructor(private readonly csrf: CsrfService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<RequestWithUpload>();
    const cleanup = () => {
      for (const path of uploadedPaths(request)) {
        void rm(path, { force: true }).catch(() => undefined);
      }
    };
    if (!this.csrf.isRequestValid(request)) {
      cleanup();
      throw new ForbiddenException('Invalid CSRF token');
    }
    return next.handle().pipe(
      catchError((error: unknown) => {
        cleanup();
        return throwError(() => error);
      }),
    );
  }
}
