import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Render,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { ProjectRole, UserRole } from '../prisma/client';
import { AuthGuard, Roles, RolesGuard } from './auth.guards';
import { AuthAdminService } from './auth.admin.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserRoleDto } from './dto/update-user-role.dto';
import { SessionService } from './session.service';

@Controller('admin/users')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AuthAdminController {
  constructor(
    private readonly adminUsers: AuthAdminService,
    private readonly sessions: SessionService,
    private readonly i18n: I18nService,
  ) {}

  @Get()
  @Render('admin/users/index')
  async index(
    @Req() request: Request,
    @Query('page') page = '1',
    @Query('search') search = '',
  ) {
    const lang = normalizeLanguage(request.lang);
    const parsedPage = Number.parseInt(page, 10);
    const data = await this.adminUsers.listUsers(
      Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1,
      25,
      search,
    );
    const flash = request.sessionId ? await this.sessions.consumeFlash(request.sessionId) : undefined;
    return {
      title: this.i18n.translate(lang, 'admin.users'),
      user: request.user,
      flash,
      roles: [UserRole.EDITOR, UserRole.ADMIN],
      hasPrevious: data.pagination.page > 1,
      hasNext: data.pagination.page < data.pagination.totalPages,
      previousPage: data.pagination.page - 1,
      nextPage: data.pagination.page + 1,
      ...data,
    };
  }

  @Get('new')
  @Render('admin/users/form')
  async newForm(@Req() request: Request) {
    const lang = normalizeLanguage(request.lang);
    return {
      title: this.i18n.translate(lang, 'admin.createUser'),
      user: request.user,
      projects: await this.adminUsers.listProjects(),
      roles: [UserRole.EDITOR, UserRole.ADMIN],
      projectRoles: Object.values(ProjectRole),
      form: { role: UserRole.EDITOR, sendInvitation: true },
    };
  }

  @Post()
  async create(
    @Body() dto: CreateUserDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const lang = normalizeLanguage(request.lang);
    try {
      const result = await this.adminUsers.create(
        dto,
        request.user!.id,
        this.requestBaseUrl(request),
        lang,
      );
      if (request.sessionId) {
        const message = result.invitationUrl
          ? result.emailSent
            ? this.i18n.translate(lang, 'admin.userCreatedInvitedEmail', { email: result.user.email, url: result.invitationUrl })
            : this.i18n.translate(lang, 'admin.userCreatedInviteLink', { email: result.user.email, url: result.invitationUrl })
          : this.i18n.translate(lang, 'admin.userCreatedMessage', { email: result.user.email });
        await this.sessions.setFlash(request.sessionId, message);
      }
      response.redirect(`/admin/users/${result.user.id}`);
    } catch (error: unknown) {
      if (!(error instanceof BadRequestException)) throw error;
      response.status(400).render('admin/users/form', {
        title: this.i18n.translate(lang, 'admin.createUser'),
        user: request.user,
        projects: await this.adminUsers.listProjects(),
        roles: [UserRole.EDITOR, UserRole.ADMIN],
        projectRoles: Object.values(ProjectRole),
        form: dto,
        error: error.message,
        csrfToken: response.locals.csrfToken,
      });
    }
  }

  @Get(':id')
  @Render('admin/users/detail')
  async detail(@Param('id') id: string, @Req() request: Request) {
    const lang = normalizeLanguage(request.lang);
    const targetUser = await this.adminUsers.getUser(id);
    const flash = request.sessionId ? await this.sessions.consumeFlash(request.sessionId) : undefined;
    return {
      title: targetUser.email,
      user: request.user,
      targetUser,
      roles: [UserRole.EDITOR, UserRole.ADMIN],
      flash,
      isSelf: targetUser.id === request.user!.id,
    };
  }

  @Post(':id/role')
  async updateRole(
    @Param('id') id: string,
    @Body() dto: UpdateUserRoleDto,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const lang = normalizeLanguage(request.lang);
    try {
      await this.adminUsers.updateRole(id, dto.role, request.user!.id);
      if (request.sessionId) {
        await this.sessions.setFlash(request.sessionId, this.i18n.translate(lang, 'admin.userRoleUpdated'));
      }
    } catch (error: unknown) {
      if (!(error instanceof BadRequestException)) throw error;
      if (request.sessionId) {
        await this.sessions.setFlash(request.sessionId, error.message, 'error');
      }
    }
    response.redirect(`/admin/users/${id}`);
  }

  @Post(':id/toggle-active')
  async toggleActive(
    @Param('id') id: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const lang = normalizeLanguage(request.lang);
    try {
      const active = await this.adminUsers.toggleActive(id, request.user!.id);
      if (request.sessionId) {
        await this.sessions.setFlash(
          request.sessionId,
          this.i18n.translate(lang, active ? 'admin.userActivated' : 'admin.userDeactivated'),
        );
      }
    } catch (error: unknown) {
      if (!(error instanceof BadRequestException)) throw error;
      if (request.sessionId) {
        await this.sessions.setFlash(request.sessionId, error.message, 'error');
      }
    }
    response.redirect(`/admin/users/${id}`);
  }

  @Post(':id/resend-invitation')
  async resendInvitation(
    @Param('id') id: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const lang = normalizeLanguage(request.lang);
    const result = await this.adminUsers.resendInvitation(
      id,
      request.user!.id,
      this.requestBaseUrl(request),
      lang,
    );
    if (request.sessionId) {
      const key = result.emailSent ? 'admin.invitationResentEmail' : 'admin.invitationResentLink';
      await this.sessions.setFlash(
        request.sessionId,
        this.i18n.translate(lang, key, { url: result.invitationUrl }),
      );
    }
    response.redirect(`/admin/users/${id}`);
  }

  @Post(':id/delete')
  async remove(
    @Param('id') id: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const lang = normalizeLanguage(request.lang);
    try {
      await this.adminUsers.deleteUser(id, request.user!.id);
      if (request.sessionId) {
        await this.sessions.setFlash(request.sessionId, this.i18n.translate(lang, 'admin.userDeleted'));
      }
    } catch (error: unknown) {
      if (!(error instanceof BadRequestException)) throw error;
      if (request.sessionId) {
        await this.sessions.setFlash(request.sessionId, error.message, 'error');
      }
    }
    response.redirect('/admin/users');
  }

  private requestBaseUrl(request: Request): string {
    const host = request.get('host')?.trim() ?? '';
    if (!host || !/^[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(host)) return '';
    return `${request.protocol}://${host}`;
  }
}
