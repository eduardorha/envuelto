import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SsoAdminController } from './sso-admin.controller';
import { SsoConfigModule } from './sso-config.module';
import { SsoController } from './sso.controller';
import { SsoService } from './sso.service';

@Module({
  imports: [AuthModule, SsoConfigModule],
  controllers: [SsoController, SsoAdminController],
  providers: [SsoService],
  exports: [SsoService],
})
export class SsoModule {}
