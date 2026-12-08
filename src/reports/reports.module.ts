import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DuplicateVariablesController } from './duplicate-variables.controller';
import { DuplicateVariablesService } from './duplicate-variables.service';

@Module({
  imports: [AuthModule],
  controllers: [DuplicateVariablesController],
  providers: [DuplicateVariablesService],
})
export class ReportsModule {}
