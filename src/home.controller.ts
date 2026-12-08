import { Controller, Get, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { PrismaService } from './prisma/prisma.service';

@Controller()
export class HomeController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  index(@Req() request: Request, @Res() response: Response): void {
    response.redirect(request.user ? '/workspaces' : '/login');
  }

  @Get('health')
  async health(@Res() response: Response): Promise<void> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      response.status(200).json({ status: 'ok', database: 'sqlite' });
    } catch {
      response.status(503).json({ status: 'error', database: 'unavailable' });
    }
  }
}
