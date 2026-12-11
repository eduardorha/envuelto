import { ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { NextFunction, Request, Response } from 'express';
import { CsrfMiddleware } from './csrf.middleware';
import { CsrfService } from './csrf.service';

const CSRF_COOKIE = 'env_csrf';

function buildService(): CsrfService {
  const values: Record<string, unknown> = {
    'app.masterEncryptionKey': '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    'app.csrfCookieName': CSRF_COOKIE,
    'app.sessionCookieName': 'env_session',
    'app.cookieSecure': false,
  };
  return new CsrfService({
    getOrThrow: (key: string) => values[key],
  } as unknown as ConfigService);
}

function buildRequest(options: {
  method?: string;
  path?: string;
  cookies?: Record<string, string>;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
  headers?: Record<string, string>;
} = {}): Request {
  const cookieHeader = Object.entries(options.cookies ?? {})
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('; ');
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (cookieHeader) headers.cookie = cookieHeader;

  return {
    method: options.method ?? 'GET',
    path: options.path ?? '/',
    originalUrl: options.path ?? '/',
    url: options.path ?? '/',
    body: options.body ?? {},
    query: options.query ?? {},
    headers,
    get(name: string) {
      return headers[name.toLowerCase()];
    },
    is(type: string) {
      const contentType = headers['content-type'] ?? '';
      return contentType.startsWith(type) ? type : false;
    },
  } as unknown as Request;
}

function buildResponse(): Response {
  return {
    locals: {},
    cookie: jest.fn(),
  } as unknown as Response;
}

function issueToken(service: CsrfService): { token: string; cookie: string } {
  const response = buildResponse();
  const token = service.issueToken(buildRequest(), response);
  const cookie = (response.cookie as jest.Mock).mock.calls[0][1] as string;
  return { token, cookie };
}

describe('CsrfMiddleware', () => {
  it('sets a token for GET requests', () => {
    const service = buildService();
    const middleware = new CsrfMiddleware(service);
    const response = buildResponse();
    const next = jest.fn() as NextFunction;

    middleware.use(buildRequest(), response, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(response.locals.csrfToken).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(response.cookie).toHaveBeenCalledWith(CSRF_COOKIE, expect.any(String), expect.any(Object));
  });

  it('accepts a valid token in the body', () => {
    const service = buildService();
    const middleware = new CsrfMiddleware(service);
    const { token, cookie } = issueToken(service);
    const next = jest.fn() as NextFunction;

    middleware.use(
      buildRequest({
        method: 'POST',
        cookies: { [CSRF_COOKIE]: cookie },
        body: { csrfToken: token },
      }),
      buildResponse(),
      next,
    );

    expect(next).toHaveBeenCalledTimes(1);
  });

  it('rejects a token that only appears in the query string', () => {
    const service = buildService();
    const middleware = new CsrfMiddleware(service);
    const { token, cookie } = issueToken(service);

    expect(() =>
      middleware.use(
        buildRequest({
          method: 'POST',
          cookies: { [CSRF_COOKIE]: cookie },
          query: { csrfToken: token },
        }),
        buildResponse(),
        jest.fn() as NextFunction,
      ),
    ).toThrow(ForbiddenException);
  });

  it('rejects a POST without a token', () => {
    const service = buildService();
    const middleware = new CsrfMiddleware(service);
    const { cookie } = issueToken(service);

    expect(() =>
      middleware.use(
        buildRequest({ method: 'POST', cookies: { [CSRF_COOKIE]: cookie } }),
        buildResponse(),
        jest.fn() as NextFunction,
      ),
    ).toThrow(ForbiddenException);
  });

  it('defers multipart validation on the allowlisted upload routes', () => {
    const service = buildService();
    const middleware = new CsrfMiddleware(service);
    const next = jest.fn() as NextFunction;
    const { cookie } = issueToken(service);
    const request = buildRequest({
      method: 'POST',
      path: '/admin/backups/inspect',
      cookies: { [CSRF_COOKIE]: cookie },
      headers: { 'content-type': 'multipart/form-data; boundary=abc' },
    });
    // Nest puede montar el middleware con `req.path` recortado; originalUrl conserva la ruta.
    (request as unknown as { path: string; url: string }).path = '/';
    (request as unknown as { path: string; url: string }).url = '/';

    middleware.use(request, buildResponse(), next);

    expect(next).toHaveBeenCalledTimes(1);
  });

  it('rejects multipart requests on routes that are not allowlisted', () => {
    const service = buildService();
    const middleware = new CsrfMiddleware(service);
    const { cookie } = issueToken(service);

    expect(() =>
      middleware.use(
        buildRequest({
          method: 'POST',
          path: '/admin/backups/apply',
          cookies: { [CSRF_COOKIE]: cookie },
          headers: { 'content-type': 'multipart/form-data; boundary=abc' },
        }),
        buildResponse(),
        jest.fn() as NextFunction,
      ),
    ).toThrow(ForbiddenException);
  });
});
