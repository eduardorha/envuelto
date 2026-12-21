import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { CanonicalValuesModule } from '../catalog/canonical-values.module';
import { CatalogModule } from '../catalog/catalog.module';
import { ChangeRequestsModule } from '../change-requests/change-requests.module';
import { ProjectsModule } from '../projects/projects.module';
import { VersionsModule } from '../versions/versions.module';
import { VariablesController } from './variables.controller';
import { VariablesComparisonController } from './variables-comparison.controller';
import { VariablesService } from './variables.service';

@Module({
  imports: [AuthModule, AuditModule, CanonicalValuesModule, CatalogModule, ChangeRequestsModule, ProjectsModule, VersionsModule],
  controllers: [VariablesController, VariablesComparisonController],
  providers: [VariablesService],
})
export class VariablesModule {}
