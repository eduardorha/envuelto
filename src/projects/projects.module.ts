import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { FavoritesModule } from '../favorites/favorites.module';
import { ProjectAccessGuard } from './project-access.guard';
import { ProjectAccessService } from './project-access.service';
import { ProjectPermissionGuard } from './project-permission.guard';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';

@Module({
  imports: [AuthModule, WorkspacesModule, FavoritesModule],
  controllers: [ProjectsController],
  providers: [ProjectsService, ProjectAccessService, ProjectAccessGuard, ProjectPermissionGuard],
  exports: [ProjectsService, ProjectAccessService, ProjectAccessGuard, ProjectPermissionGuard],
})
export class ProjectsModule {}
