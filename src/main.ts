import { ValidationPipe } from '@nestjs/common';
import compression from 'compression';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { NestExpressApplication } from '@nestjs/platform-express';
import { NestFactory } from '@nestjs/core';
import { join } from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { engine } from 'express-handlebars';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { requestContextMiddleware } from './common/request-context';
import { ConfigService } from '@nestjs/config';
import type { TrustProxySetting } from './config/configuration';
import { isBackupRestoreActive } from './backups/backup-state';
import { I18nService, LANGUAGE_COOKIE_NAME, normalizeLanguage } from './i18n/i18n.service';
import { parseCookieHeader } from './common/cookies';

function requestLanguage(request: Request): ReturnType<typeof normalizeLanguage> {
  const cookies = parseCookieHeader(request.headers.cookie);
  return normalizeLanguage(cookies[LANGUAGE_COOKIE_NAME]);
}

// Intl.DateTimeFormat es costoso de construir; se reutiliza uno por idioma.
const dateFormatters = new Map<string, Intl.DateTimeFormat>();
function dateFormatter(lang: string): Intl.DateTimeFormat {
  let formatter = dateFormatters.get(lang);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(lang, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC',
    });
    dateFormatters.set(lang, formatter);
  }
  return formatter;
}

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);
  const i18n = app.get(I18nService);

  app.set('trust proxy', config.getOrThrow<TrustProxySetting>('app.trustProxy'));
  app.use(compression());
  app.use(requestContextMiddleware);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:'],
        fontSrc: ["'self'"],
        scriptSrc: ["'self'"],
        connectSrc: ["'self'"],
        frameSrc: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: [],
      },
    },
    crossOriginEmbedderPolicy: true,
    crossOriginOpenerPolicy: true,
    crossOriginResourcePolicy: { policy: 'same-origin' },
    originAgentCluster: true,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }));
  app.use(rateLimit({
    windowMs: config.getOrThrow<number>('app.globalRateLimitWindowMs'),
    limit: config.getOrThrow<number>('app.globalRateLimitMax'),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  }));

  const loginRateLimiter = rateLimit({
    windowMs: config.getOrThrow<number>('app.loginRateLimitWindowMs'),
    limit: config.getOrThrow<number>('app.loginRateLimitMax'),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    handler: (request: Request, response: Response, _next: NextFunction, options: { windowMs: number }) => {
      const retryAfter = Math.max(1, Math.ceil(options.windowMs / 1000));
      response.setHeader('Retry-After', String(retryAfter));
      const lang = requestLanguage(request);
      response.status(429).render('auth/login', {
        title: i18n.translate(lang, 'auth.loginPage'),
        error: i18n.translate(lang, 'auth.errors.rateLimit'),
      });
    },
  });

  app.use((request: Request, response: Response, next: NextFunction) => {
    if (
      request.method !== 'POST' ||
      (request.path !== '/login' && request.path !== '/login/mfa')
    ) {
      next();
      return;
    }
    loginRateLimiter(request, response, next);
  });

  const sensitiveRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (request: Request, response: Response, _next: NextFunction, options: { windowMs: number }) => {
      const retryAfter = Math.max(1, Math.ceil(options.windowMs / 1000));
      response.setHeader('Retry-After', String(retryAfter));
      const lang = requestLanguage(request);
      response.status(429).render('error', {
        status: 429,
        message: i18n.translate(lang, 'common.rateLimitExceeded'),
      });
    },
  });

  app.use((request: Request, response: Response, next: NextFunction) => {
    const path = request.path;
    if (
      path.startsWith('/admin/backups') ||
      path.startsWith('/projects/') && path.includes('/environments/') && path.includes('/import') ||
      path.startsWith('/projects/') && path.includes('/change-requests')
    ) {
      sensitiveRateLimiter(request, response, next);
    } else {
      next();
    }
  });

  app.use((request: Request, response: Response, next: NextFunction) => {
    if (request.path !== '/health' && !/\.[a-z0-9]+$/i.test(request.path)) {
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  app.use((request: Request, response: Response, next: NextFunction) => {
    if (isBackupRestoreActive() && request.path !== '/health') {
      response.status(503).type('text/plain').send(i18n.translate(requestLanguage(request), 'common.maintenance'));
      return;
    }
    next();
  });

  app.useStaticAssets(join(process.cwd(), 'public'));
  app.setBaseViewsDir(join(process.cwd(), 'views'));

  app.engine('hbs', engine({
    extname: '.hbs',
    layoutsDir: join(process.cwd(), 'views', 'layouts'),
    partialsDir: join(process.cwd(), 'views', 'partials'),
    defaultLayout: 'main',
    helpers: {
      eq: (left: unknown, right: unknown) => left === right,
      gt: (left: unknown, right: unknown) => Number(left) > Number(right),
      lt: (left: unknown, right: unknown) => Number(left) < Number(right),
      inc: (value: unknown) => Number(value) + 1,
      dec: (value: unknown) => Number(value) - 1,
      array: (...args: unknown[]) => args.slice(0, -1),
      urlencode: (value: unknown) => encodeURIComponent(String(value ?? '')),
      initial: (value: unknown) => String(value ?? '?').trim().charAt(0).toUpperCase() || '?',
      datetime: (value: unknown, options: { data?: { root?: { lang?: string } } }) => {
        if (!value) return '';
        const date = new Date(String(value));
        if (Number.isNaN(date.getTime())) return String(value);
        const lang = normalizeLanguage(options?.data?.root?.lang);
        return dateFormatter(lang).format(date);
      },
      t: function (this: Record<string, unknown>, key: string, options?: { data?: { root?: Record<string, unknown> }; hash?: Record<string, unknown> }) {
        const root = options?.data?.root;
        const lang = normalizeLanguage(root?.lang ?? this?.lang);
        const params: Record<string, unknown> = {
          ...(root ?? {}),
          ...(typeof this === 'object' && this !== null ? this : {}),
          ...(options?.hash ?? {}),
        };
        return i18n.translate(lang, key, params);
      },
      role: function (this: Record<string, unknown>, value: unknown, options?: { data?: { root?: Record<string, unknown> } }) {
        const root = options?.data?.root;
        const lang = normalizeLanguage(root?.lang ?? this?.lang);
        const name = String(value ?? '');
        const key = `roles.${name}`;
        const label = i18n.translate(lang, key);
        return label === key ? name : label;
      },
    },
  }));
  app.setViewEngine('hbs');
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  const port = config.getOrThrow<number>('app.port');
  await app.listen(port, '0.0.0.0');
}

void bootstrap();
