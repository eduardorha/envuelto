import { ArgumentsHost, BadGatewayException, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { Request, Response } from 'express';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<Request>();
    const response = context.getResponse<Response>();
    if (response.headersSent) return;

    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const raw = exception instanceof HttpException ? exception.getResponse() : undefined;
    const message = exception instanceof BadGatewayException
      ? this.messageFrom(raw)
      : status >= 500
        ? 'Internal server error'
        : this.messageFrom(raw);

    if (request.accepts('html')) {
      response.status(status).render('error', { title: `Error ${status}`, status, message, user: request.user });
      return;
    }
    response.status(status).json({ statusCode: status, message });
  }

  private messageFrom(value: unknown): string {
    if (typeof value === 'string') return value;
    if (value && typeof value === 'object' && 'message' in value) {
      const message = value.message;
      if (Array.isArray(message)) return message.join(', ');
      if (typeof message === 'string') return message;
    }
    return 'Request failed';
  }
}
