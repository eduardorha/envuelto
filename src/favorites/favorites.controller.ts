import {
  Body,
  Controller,
  Post,
  UseGuards,
  Req,
  Param,
  HttpCode,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthGuard } from '../auth/auth.guards';
import { FavoritesService } from './favorites.service';

@Controller('favorites')
@UseGuards(AuthGuard)
export class FavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  @Post('projects/:projectId')
  @HttpCode(200)
  async toggleProject(
    @Req() request: Request,
    @Param('projectId') projectId: string,
  ) {
    return this.favorites.toggleProject(request.user!.id, projectId);
  }

  @Post('workspaces/:workspaceId')
  @HttpCode(200)
  async toggleWorkspace(
    @Req() request: Request,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.favorites.toggleWorkspace(request.user!.id, workspaceId);
  }
}
