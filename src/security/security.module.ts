import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { CsrfMultipartInterceptor } from './csrf-multipart.interceptor';
import { CsrfMiddleware } from './csrf.middleware';
import { CsrfService } from './csrf.service';
import { CryptoService } from './crypto.service';

@Global()
@Module({
  providers: [CryptoService, CsrfService, CsrfMiddleware, CsrfMultipartInterceptor],
  exports: [CryptoService, CsrfService, CsrfMiddleware, CsrfMultipartInterceptor],
})
export class SecurityModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CsrfMiddleware).forRoutes('*');
  }
}
