import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CanonicalValuesModule } from '../catalog/canonical-values.module';
import { EnvironmentsModule } from '../environments/environments.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { ProjectsModule } from '../projects/projects.module';
import { VersionsModule } from '../versions/versions.module';
import { ChangeRequestApplyService } from './change-request-apply.service';
import { ChangeRequestCleanupService } from './change-request-cleanup.service';
import { ChangeRequestService } from './change-request.service';
import { ChangeRequestsController } from './change-requests.controller';
import { EnvironmentPolicyService } from './environment-policy.service';
import { VersionRestoreController } from './version-restore.controller';

@Module({
  imports: [
    AuthModule,
    CanonicalValuesModule,
    EnvironmentsModule,
    ProjectsModule,
    VersionsModule,
    IntegrationsModule,
  ],
  controllers: [ChangeRequestsController, VersionRestoreController],
  providers: [ChangeRequestService, ChangeRequestApplyService, EnvironmentPolicyService, ChangeRequestCleanupService],
  exports: [ChangeRequestService, EnvironmentPolicyService],
})
export class ChangeRequestsModule {}
