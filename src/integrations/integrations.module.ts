import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';
import { IntegrationTargetsService } from './integration-targets.service';

@Module({
  imports: [AuthModule, AuditModule],
  controllers: [IntegrationsController],
  providers: [IntegrationsService, IntegrationTargetsService],
  exports: [IntegrationsService],
})
export class IntegrationsModule {}
