import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthEventService } from './auth-event.service';
import { MfaService } from './mfa.service';
import { MfaEnforcementMiddleware } from './mfa-enforcement.middleware';
import { SessionMiddleware } from './session.middleware';
import { SessionService } from './session.service';
import { AuthGuard, RolesGuard } from './auth.guards';
import { SsoConfigModule } from '../sso/sso-config.module';

@Module({
  imports: [SsoConfigModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthEventService,
    MfaService,
    MfaEnforcementMiddleware,
    SessionService,
    SessionMiddleware,
    AuthGuard,
    RolesGuard,
  ],
  exports: [AuthService, AuthEventService, MfaService, SessionService, AuthGuard, RolesGuard],
})
export class AuthModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(SessionMiddleware, MfaEnforcementMiddleware).forRoutes('*');
  }
}
