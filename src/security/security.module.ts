import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { CsrfMiddleware } from './csrf.middleware';
import { CryptoService } from './crypto.service';

@Global()
@Module({
  providers: [CryptoService, CsrfMiddleware],
  exports: [CryptoService, CsrfMiddleware],
})
export class SecurityModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CsrfMiddleware).forRoutes('*');
  }
}
