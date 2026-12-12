import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import appConfig, { validateConfiguration } from './config/configuration';
import { PrismaModule } from './prisma/prisma.module';
import { SecurityModule } from './security/security.module';
import { AuthModule } from './auth/auth.module';
import { BackupsModule } from './backups/backups.module';
import { CatalogModule } from './catalog/catalog.module';
import { ProjectsModule } from './projects/projects.module';
import { WorkspacesModule } from './workspaces/workspaces.module';
import { EnvironmentsModule } from './environments/environments.module';
import { VariablesModule } from './variables/variables.module';
import { ChangeRequestsModule } from './change-requests/change-requests.module';
import { TagsModule } from './tags/tags.module';
import { BulkModule } from './bulk/bulk.module';
import { AuditModule } from './audit/audit.module';
import { VersionsModule } from './versions/versions.module';
import { EnvFileModule } from './env-file/env-file.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { MicroservicesModule } from './microservices/microservices.module';
import { ReportsModule } from './reports/reports.module';
import { ProfileModule } from './profile/profile.module';
import { SsoModule } from './sso/sso.module';
import { KeysModule } from './keys/keys.module';
import { HomeController } from './home.controller';
import { DashboardModule } from './dashboard/dashboard.module';
import { FavoritesModule } from './favorites/favorites.module';
import { I18nModule } from './i18n/i18n.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig],
      validate: validateConfiguration,
    }),
    PrismaModule,
    SecurityModule,
    AuthModule,
    BackupsModule,
    CatalogModule,
    ProjectsModule,
    WorkspacesModule,
    EnvironmentsModule,
    AuditModule,
    VersionsModule,
    EnvFileModule,
    IntegrationsModule,
    VariablesModule,
    ChangeRequestsModule,
    TagsModule,
    BulkModule,
    MicroservicesModule,
    ReportsModule,
    ProfileModule,
    SsoModule,
    KeysModule,
    DashboardModule,
    FavoritesModule,
    I18nModule,
  ],
  controllers: [HomeController],
})
export class AppModule {}
