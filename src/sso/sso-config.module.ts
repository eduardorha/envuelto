import { Module } from '@nestjs/common';
import { SsoConfigService } from './sso-config.service';

@Module({
  providers: [SsoConfigService],
  exports: [SsoConfigService],
})
export class SsoConfigModule {}
