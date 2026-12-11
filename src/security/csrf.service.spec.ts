import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { CsrfService } from './csrf.service';

const MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const CSRF_COOKIE = 'env_csrf';
const SESSION_COOKIE = 'env_session';

function buildService(): CsrfService {
  const values: Record<string, unknown> = {
    'app.masterEncryptionKey': MASTER_KEY,
    'app.csrfCookieName': CSRF_COOKIE,
    'app.sessionCookieName': SESSION_COOKIE,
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

function buildResponse() {
  const cookies: Record<string, string> = {};
  const response = {
    locals: {} as Record<string, unknown>,
    cookie: jest.fn((name: string, value: string) => {
      cookies[name] = value;
    }),
  };
  return { response: response as unknown as Response, cookies };
}

describe('CsrfService', () => {
  it('issues a signed token and sets a binding cookie', () => {
    const service = buildService();
    const { response, cookies } = buildResponse();

    const token = service.issueToken(buildRequest(), response);

    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(cookies[CSRF_COOKIE]).toMatch(/^[A-Za-z0-9_-]{20,128}$/);
  });

  it('accepts a valid token from the body', () => {
    const service = buildService();
    const { response, cookies } = buildResponse();
    const token = service.issueToken(buildRequest(), response);

    const request = buildRequest({
      method: 'POST',
      cookies: { [CSRF_COOKIE]: cookies[CSRF_COOKIE] },
      body: { csrfToken: token },
    });

    expect(service.isRequestValid(request)).toBe(true);
  });

  it('accepts a valid token from the header', () => {
    const service = buildService();
    const { response, cookies } = buildResponse();
    const token = service.issueToken(buildRequest(), response);

    const request = buildRequest({
      method: 'POST',
      cookies: { [CSRF_COOKIE]: cookies[CSRF_COOKIE] },
      headers: { 'x-csrf-token': token },
    });

    expect(service.isRequestValid(request)).toBe(true);
  });

  it('rejects a token supplied only in the query string', () => {
    const service = buildService();
    const { response, cookies } = buildResponse();
    const token = service.issueToken(buildRequest(), response);

    const request = buildRequest({
      method: 'POST',
      cookies: { [CSRF_COOKIE]: cookies[CSRF_COOKIE] },
      query: { csrfToken: token },
    });

    expect(service.isRequestValid(request)).toBe(false);
  });

  it('rejects tampered tokens and malformed values', () => {
    const service = buildService();
    const { response, cookies } = buildResponse();
    const token = service.issueToken(buildRequest(), response);
    const [nonce, signature] = token.split('.');
    const tampered = `${nonce}.${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`;

    for (const candidate of [tampered, 'not-a-token', `${nonce}.`, `.${signature}`]) {
      expect(
        service.isRequestValid(
          buildRequest({
            method: 'POST',
            cookies: { [CSRF_COOKIE]: cookies[CSRF_COOKIE] },
            body: { csrfToken: candidate },
          }),
        ),
      ).toBe(false);
    }
  });

  it('binds the token to the session when one exists', () => {
    const service = buildService();
    const { response } = buildResponse();
    const sessionToken = 'session-token-abcdefghijklmnopqrstuvwxyz';
    const token = service.issueToken(
      buildRequest({ cookies: { [SESSION_COOKIE]: sessionToken } }),
      response,
    );

    expect(
      service.isRequestValid(
        buildRequest({
          method: 'POST',
          cookies: { [SESSION_COOKIE]: sessionToken },
          body: { csrfToken: token },
        }),
      ),
    ).toBe(true);

    expect(
      service.isRequestValid(
        buildRequest({
          method: 'POST',
          cookies: { [SESSION_COOKIE]: 'another-session-token-abcdefghijklmnop' },
          body: { csrfToken: token },
        }),
      ),
    ).toBe(false);
  });

  it('rotating the binding invalidates the previous token', () => {
    const service = buildService();
    const { response, cookies } = buildResponse();
    const token = service.issueToken(buildRequest(), response);

    service.rotateBinding(response);
    const rotatedBinding = cookies[CSRF_COOKIE];

    expect(
      service.isRequestValid(
        buildRequest({
          method: 'POST',
          cookies: { [CSRF_COOKIE]: rotatedBinding },
          body: { csrfToken: token },
        }),
      ),
    ).toBe(false);
  });
});
