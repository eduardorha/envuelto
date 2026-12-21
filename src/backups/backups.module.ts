import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { BackupsController } from './backups.controller';
import { BackupsService } from './backups.service';
import { BackupInspector } from './backup-inspector';

@Module({
  imports: [AuthModule, AuditModule],
  controllers: [BackupsController],
  providers: [BackupsService, BackupInspector],
  exports: [BackupsService],
})
export class BackupsModule {}
