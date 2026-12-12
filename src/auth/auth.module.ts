import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AuthAdminController } from './auth.admin.controller';
import { AuthAdminService } from './auth.admin.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthEventService } from './auth-event.service';
import { InvitationController } from './invitation.controller';
import { MfaService } from './mfa.service';
import { MfaEnforcementMiddleware } from './mfa-enforcement.middleware';
import { SessionMiddleware } from './session.middleware';
import { SessionService } from './session.service';
import { AuthGuard, EditorGuard, RolesGuard } from './auth.guards';
import { SsoConfigModule } from '../sso/sso-config.module';

@Module({
  imports: [SsoConfigModule],
  controllers: [AuthController, AuthAdminController, InvitationController],
  providers: [
    AuthService,
    AuthAdminService,
    AuthEventService,
    MfaService,
    MfaEnforcementMiddleware,
    SessionService,
    SessionMiddleware,
    AuthGuard,
    EditorGuard,
    RolesGuard,
  ],
  exports: [AuthService, AuthAdminService, AuthEventService, MfaService, SessionService, AuthGuard, EditorGuard, RolesGuard],
})
export class AuthModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(SessionMiddleware, MfaEnforcementMiddleware).forRoutes('*');
  }
}
