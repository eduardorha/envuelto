import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';
import { AuthEventRetentionService } from './auth-event-retention.service';

@Global()
@Module({
  imports: [AuthModule],
  controllers: [AuditController],
  providers: [AuditService, AuthEventRetentionService],
  exports: [AuditService],
})
export class AuditModule {}
