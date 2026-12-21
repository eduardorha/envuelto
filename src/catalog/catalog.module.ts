import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { ChangeRequestsModule } from '../change-requests/change-requests.module';
import { EnvironmentsModule } from '../environments/environments.module';
import { ProjectsModule } from '../projects/projects.module';
import { VersionsModule } from '../versions/versions.module';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { CatalogValidationService } from './catalog-validation.service';

@Module({
  imports: [
    AuditModule,
    AuthModule,
    ProjectsModule,
    EnvironmentsModule,
    VersionsModule,
    ChangeRequestsModule,
  ],
  controllers: [CatalogController],
  providers: [CatalogService, CatalogValidationService],
  exports: [CatalogService, CatalogValidationService],
})
export class CatalogModule {}
