import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { SessionMiddleware } from './session.middleware';
import { SessionService } from './session.service';
import { AuthGuard, RolesGuard } from './auth.guards';

@Module({
  controllers: [AuthController],
  providers: [AuthService, SessionService, SessionMiddleware, AuthGuard, RolesGuard],
  exports: [AuthService, SessionService, AuthGuard, RolesGuard],
})
export class AuthModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(SessionMiddleware).forRoutes('*');
  }
}
