import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { EnvironmentsModule } from '../environments/environments.module';
import { ProjectsModule } from '../projects/projects.module';
import { ProjectAccessGuard } from '../projects/project-access.guard';
import { VersionsController } from './versions.controller';
import { VersionsService } from './versions.service';

@Module({
  imports: [AuditModule, AuthModule, ProjectsModule, EnvironmentsModule],
  controllers: [VersionsController],
  providers: [VersionsService, ProjectAccessGuard],
  exports: [VersionsService],
})
export class VersionsModule {}
