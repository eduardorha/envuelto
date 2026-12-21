import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';
import { AuthEventRetentionService } from './auth-event-retention.service';
import { DataRetentionService } from './data-retention.service';

@Global()
@Module({
  imports: [AuthModule],
  controllers: [AuditController],
  providers: [AuditService, AuthEventRetentionService, DataRetentionService],
  exports: [AuditService],
})
export class AuditModule {}
