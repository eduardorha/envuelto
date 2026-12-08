import { BadRequestException, Body, Controller, Get, Param, Post, Query, Render, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { IntegrationType, UserRole } from '@prisma/client';
import { AuthGuard, Roles, RolesGuard } from '../auth/auth.guards';
import { SessionService } from '../auth/session.service';
import { DeliveryEmailDto, SaveIntegrationDto } from './dto/integration.dto';
import { IntegrationsService } from './integrations.service';

@Controller('admin/integrations')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class IntegrationsController {
  constructor(
    private readonly integrations: IntegrationsService,
    private readonly sessions: SessionService,
  ) {}

  @Get()
  @Render('admin/integrations')
  async index(@Req() request: Request) {
    const flash = request.sessionId ? await this.sessions.consumeFlash(request.sessionId) : undefined;
    return { title: 'Integraciones', user: request.user, integrations: await this.integrations.list(), flash };
  }

  @Post()
  async save(@Body() dto: SaveIntegrationDto, @Req() request: Request, @Res() response: Response): Promise<void> {
    let config: unknown;
    try { config = JSON.parse(dto.configJson); } catch { throw new BadRequestException('configJson must be valid JSON'); }
    await this.integrations.save(dto.type, dto.name, config);
    await this.sessions.setFlash(request.sessionId!, 'Integración guardada exitosamente');
    response.redirect('/admin/integrations');
  }

  @Post(':type/test')
  async test(@Param('type') type: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    const integrationType = this.parseType(type);
    try {
      const message = await this.integrations.test(integrationType);
      await this.sessions.setFlash(request.sessionId!, message);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Integration test failed';
      await this.sessions.setFlash(request.sessionId!, message.slice(0, 200), 'error');
    }
    response.redirect('/admin/integrations');
  }

  @Get('google-drive/oauth/start')
  async oauthStart(@Req() request: Request, @Res() response: Response): Promise<void> {
    const state = this.integrations.createGoogleOAuthState(request.user!.id);
    response.redirect(await this.integrations.getGoogleOAuthUrl(state));
  }

  @Get('google-drive/oauth/callback')
  async oauthCallback(@Query('code') code: string, @Query('state') state: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    await this.integrations.completeGoogleOAuth(code, state);
    await this.sessions.setFlash(request.sessionId!, 'Google OAuth completado exitosamente');
    response.redirect('/admin/integrations');
  }

  @Post('email/validate')
  async validateEmail(@Body() dto: DeliveryEmailDto, @Req() request: Request, @Res() response: Response): Promise<void> {
    await this.sessions.setFlash(request.sessionId!, `Recipient ${dto.recipient} is valid`);
    response.redirect('/admin/integrations');
  }

  private parseType(value: string): IntegrationType {
    const type = value.toUpperCase() as IntegrationType;
    if (!Object.values(IntegrationType).includes(type)) throw new BadRequestException('Invalid integration type');
    return type;
  }
}
