import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { I18nController } from './i18n.controller';
import { I18nService } from './i18n.service';
import { LanguageMiddleware } from './language.middleware';

@Global()
@Module({
  controllers: [I18nController],
  providers: [I18nService, LanguageMiddleware],
  exports: [I18nService],
})
export class I18nModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(LanguageMiddleware).forRoutes('*');
  }
}
