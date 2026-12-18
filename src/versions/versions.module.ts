import { Module, forwardRef } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { ChangeRequestsModule } from '../change-requests/change-requests.module';
import { EnvironmentsModule } from '../environments/environments.module';
import { ProjectsModule } from '../projects/projects.module';
import { ProjectAccessGuard } from '../projects/project-access.guard';
import { VersionsController } from './versions.controller';
import { VersionsService } from './versions.service';

@Module({
  imports: [AuditModule, AuthModule, ProjectsModule, EnvironmentsModule, forwardRef(() => ChangeRequestsModule)],
  controllers: [VersionsController],
  providers: [VersionsService, ProjectAccessGuard],
  exports: [VersionsService],
})
export class VersionsModule {}
