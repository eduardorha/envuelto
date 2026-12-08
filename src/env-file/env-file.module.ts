import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { ChangeRequestsModule } from '../change-requests/change-requests.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { ProjectsModule } from '../projects/projects.module';
import { VersionsModule } from '../versions/versions.module';
import { EnvFileService } from './env-file.service';
import { EnvImportCleanupService } from './env-import-cleanup.service';
import { EnvImportsService } from './env-imports.service';
import { EnvFilesController } from './env-files.controller';

@Module({
  imports: [AuthModule, AuditModule, CatalogModule, ChangeRequestsModule, IntegrationsModule, ProjectsModule, VersionsModule],
  controllers: [EnvFilesController],
  providers: [EnvFileService, EnvImportsService, EnvImportCleanupService],
  exports: [EnvFileService, EnvImportsService],
})
export class EnvFileModule {}
