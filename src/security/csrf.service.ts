import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CookieOptions, Request, Response } from 'express';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const BINDING_PATTERN = /^[A-Za-z0-9_-]{20,128}$/;
const NONCE_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,64}$/;

/**
 * Token CSRF firmado con HMAC y ligado a la sesión.
 *
 * El valor enviado en el formulario es `nonce.firma`. La firma cubre el nonce y
 * el binding actual: el token de sesión si existe o, antes del login, el valor
 * aleatorio de la cookie CSRF. Así un token emitido para otra sesión no sirve y
 * el token no aparece en la URL.
 */
@Injectable()
export class CsrfService {
  private readonly cookieName: string;
  private readonly sessionCookieName: string;
  private readonly secureCookie: boolean;
  private readonly signingKey: Buffer;

  constructor(configService: ConfigService) {
    const read = (key: string): string => {
      const service = configService as unknown as { get?: (path: string) => unknown };
      if (typeof service.get === 'function') {
        const value = service.get(key);
        if (typeof value === 'string') return value;
      }
      try {
        const value = configService.getOrThrow<string>(key);
        return typeof value === 'string' ? value : '';
      } catch {
        return '';
      }
    };
    const masterKey = read('app.masterEncryptionKey');
    const fingerprintKey = read('app.fingerprintKey');
    const csrfSecret = read('app.csrfSecret');
    const secret = csrfSecret || fingerprintKey || masterKey;
    if (!/^[0-9a-fA-F]{64}$/.test(secret)) {
      throw new Error('CSRF_SECRET or FINGERPRINT_KEY or MASTER_ENCRYPTION_KEY must be 64 hexadecimal characters');
    }
    this.signingKey = createHmac('sha256', Buffer.from(secret, 'hex'))
      .update('envuelto:csrf:v1')
      .digest();
    this.cookieName = configService.getOrThrow<string>('app.csrfCookieName');
    this.sessionCookieName = configService.getOrThrow<string>('app.sessionCookieName');
    this.secureCookie = configService.getOrThrow<boolean>('app.cookieSecure');
  }

  issueToken(request: Request, response: Response): string {
    const csrfBinding = this.ensureBindingCookie(request, response);
    const sessionBinding = this.parseCookies(request.headers.cookie ?? '')[this.sessionCookieName];
    return this.createToken(sessionBinding || csrfBinding);
  }

  isRequestValid(request: Request): boolean {
    const binding = this.bindingFor(request);
    const token = this.tokenFromRequest(request);
    return Boolean(binding && token && this.verify(token, binding));
  }

  /** Se usa tras login/logout para que el token anterior deje de ser válido. */
  rotateBinding(response: Response): void {
    response.cookie(this.cookieName, randomBytes(32).toString('base64url'), this.cookieOptions());
  }

  private createToken(binding: string): string {
    const nonce = randomBytes(24).toString('base64url');
    return `${nonce}.${this.sign(nonce, binding)}`;
  }

  private verify(token: string, binding: string): boolean {
    const parts = token.split('.');
    if (parts.length !== 2) return false;

    const [nonce, signature] = parts;
    if (!NONCE_PATTERN.test(nonce) || !TOKEN_PATTERN.test(signature)) return false;

    const provided = Buffer.from(signature);
    const expected = Buffer.from(this.sign(nonce, binding));
    return provided.length === expected.length && timingSafeEqual(provided, expected);
  }

  private sign(nonce: string, binding: string): string {
    return createHmac('sha256', this.signingKey)
      .update(`${nonce}.${binding}`, 'utf8')
      .digest('base64url');
  }

  private tokenFromRequest(request: Request): string | undefined {
    const header = request.get('x-csrf-token');
    const body = request.body?.csrfToken;
    const value = header ?? body;
    return typeof value === 'string' && value ? value : undefined;
  }

  private ensureBindingCookie(request: Request, response: Response): string {
    const existing = this.parseCookies(request.headers.cookie ?? '')[this.cookieName];
    if (existing && BINDING_PATTERN.test(existing)) return existing;

    const binding = randomBytes(32).toString('base64url');
    response.cookie(this.cookieName, binding, this.cookieOptions());
    return binding;
  }

  private bindingFor(request: Request): string {
    const cookies = this.parseCookies(request.headers.cookie ?? '');
    return cookies[this.sessionCookieName] || cookies[this.cookieName] || '';
  }

  private cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.secureCookie,
      path: '/',
    };
  }

  private parseCookies(header: string): Record<string, string> {
    return header.split(';').reduce<Record<string, string>>((cookies, part) => {
      const separator = part.indexOf('=');
      if (separator < 0) return cookies;
      const key = part.slice(0, separator).trim();
      const value = part.slice(separator + 1).trim();
      if (key) {
        try {
          cookies[key] = decodeURIComponent(value);
        } catch {
          cookies[key] = value;
        }
      }
      return cookies;
    }, {});
  }
}
