import { Body, Controller, Get, Post, Query, Render, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';

@Controller()
export class AuthController {
  private readonly cookieName: string;
  private readonly secureCookie: boolean;

  constructor(
    private readonly auth: AuthService,
    configService: ConfigService,
  ) {
    this.cookieName = configService.getOrThrow<string>('app.sessionCookieName');
    this.secureCookie = configService.getOrThrow<boolean>('app.cookieSecure');
  }

  @Get('login')
  @Render('auth/login')
  loginPage(@Req() request: Request, @Query('restored') restored?: string): Record<string, unknown> {
    return { user: request.user, title: 'Iniciar sesión', restored: restored === '1' };
  }

  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Res() response: Response,
  ): Promise<void> {
    const user = await this.auth.validateCredentials(dto.email, dto.password);
    if (!user) {
      response.status(401).render('auth/login', {
        title: 'Iniciar sesión',
        error: 'Correo o contraseña inválidos.',
        email: dto.email,
      });
      return;
    }

    const session = await this.auth.createSession(user.id);
    response.cookie(this.cookieName, session.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.secureCookie,
      expires: session.expiresAt,
      path: '/',
    });
    response.redirect('/workspaces');
  }

  @Post('logout')
  async logout(@Req() request: Request, @Res() response: Response): Promise<void> {
    const token = this.readCookie(request.headers.cookie ?? '', this.cookieName);
    if (token) await this.auth.revokeSession(token);
    response.clearCookie(this.cookieName, { httpOnly: true, sameSite: 'lax', secure: this.secureCookie, path: '/' });
    response.redirect('/login');
  }

  private readCookie(header: string, name: string): string | undefined {
    const item = header.split(';').find((part) => part.trim().startsWith(`${name}=`));
    return item ? decodeURIComponent(item.trim().slice(name.length + 1)) : undefined;
  }
}
