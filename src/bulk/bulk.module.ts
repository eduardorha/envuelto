import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { ChangeRequestsModule } from '../change-requests/change-requests.module';
import { EnvFileModule } from '../env-file/env-file.module';
import { ProjectsModule } from '../projects/projects.module';
import { BulkController } from './bulk.controller';
import { BulkOperationsService } from './bulk.service';

@Module({
  imports: [AuthModule, CatalogModule, ChangeRequestsModule, EnvFileModule, ProjectsModule],
  controllers: [BulkController],
  providers: [BulkOperationsService],
  exports: [BulkOperationsService],
})
export class BulkModule {}
