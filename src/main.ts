import { ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { NestExpressApplication } from '@nestjs/platform-express';
import { NestFactory } from '@nestjs/core';
import { join } from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { engine } from 'express-handlebars';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { ConfigService } from '@nestjs/config';
import { isBackupRestoreActive } from './backups/backup-state';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);

  app.use(helmet());
  app.use(rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 200,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  }));

  app.use((request: Request, response: Response, next: NextFunction) => {
    if (isBackupRestoreActive() && request.path !== '/health') {
      response.status(503).type('text/plain').send('Restauración de respaldo en curso. Inténtalo de nuevo en unos segundos.');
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
      datetime: (value: unknown) => {
        if (!value) return '';
        const date = new Date(String(value));
        if (Number.isNaN(date.getTime())) return String(value);
        return new Intl.DateTimeFormat('es', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'UTC',
        }).format(date);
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
