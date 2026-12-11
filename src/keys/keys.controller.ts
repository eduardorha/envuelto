import { Controller, Get, Render, Req, UseGuards } from '@nestjs/common';
import { UserRole } from '../prisma/client';
import type { Request } from 'express';
import { AuthGuard, Roles, RolesGuard } from '../auth/auth.guards';
import { KeysService } from './keys.service';

@Controller('admin/keys')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class KeysController {
  constructor(private readonly keys: KeysService) {}

  @Get()
  @Render('admin/keys')
  async index(@Req() request: Request): Promise<Record<string, unknown>> {
    return {
      title: 'Claves de cifrado',
      user: request.user,
      status: await this.keys.getStatus(),
    };
  }
}
