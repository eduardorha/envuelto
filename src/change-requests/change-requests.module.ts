import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { ProjectsModule } from '../projects/projects.module';
import { VersionsModule } from '../versions/versions.module';
import { ChangeRequestCleanupService } from './change-request-cleanup.service';
import { ChangeRequestService } from './change-request.service';
import { ChangeRequestsController } from './change-requests.controller';
import { EnvironmentPolicyService } from './environment-policy.service';

@Module({
  imports: [AuthModule, CatalogModule, ProjectsModule, VersionsModule, IntegrationsModule],
  controllers: [ChangeRequestsController],
  providers: [ChangeRequestService, EnvironmentPolicyService, ChangeRequestCleanupService],
  exports: [ChangeRequestService, EnvironmentPolicyService],
})
export class ChangeRequestsModule {}
