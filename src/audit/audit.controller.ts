import {
  Controller,
  Get,
  Query,
  Render,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthEventType, UserRole } from '../prisma/client';
import type { Request, Response } from 'express';
import { AuthGuard, Roles, RolesGuard } from '../auth/auth.guards';
import { I18nService, normalizeLanguage } from '../i18n/i18n.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService, type AuthEventFilters } from './audit.service';
import { toCsv } from './csv';

const PAGE_SIZE = 50;
const MAX_EXPORT_ROWS = 10_000;

const TYPE_LABEL_KEYS: Record<AuthEventType, string> = {
  LOGIN_SUCCEEDED: 'audit.types.LOGIN_SUCCEEDED',
  LOGIN_FAILED: 'audit.types.LOGIN_FAILED',
  LOGOUT: 'audit.types.LOGOUT',
  SESSION_REVOKED: 'audit.types.SESSION_REVOKED',
  MFA_CHALLENGE: 'audit.types.MFA_CHALLENGE',
  MFA_FAILED: 'audit.types.MFA_FAILED',
  MFA_ENABLED: 'audit.types.MFA_ENABLED',
  MFA_DISABLED: 'audit.types.MFA_DISABLED',
  MFA_RECOVERY_REGENERATED: 'audit.types.MFA_RECOVERY_REGENERATED',
};

@Controller('admin/audit')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AuditController {
  private readonly retentionDays: number;

  constructor(
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    private readonly i18n: I18nService,
    configService: ConfigService,
  ) {
    this.retentionDays = configService.getOrThrow<number>('app.authEventRetentionDays');
  }

  @Get()
  @Render('admin/audit')
  async index(
    @Req() request: Request,
    @Query() query: Record<string, string | string[] | undefined>,
  ): Promise<Record<string, unknown>> {
    const filters = this.parseFilters(query);
    const page = this.parsePage(query.page);
    const result = await this.audit.listAuthEvents(filters, page, PAGE_SIZE);
    const lang = normalizeLanguage(request.lang);

    return {
      title: this.i18n.translate(lang, 'audit.pageTitle'),
      user: request.user,
      result: {
        ...result,
        items: result.items.map((event) => ({
          ...event,
          typeLabel: this.i18n.translate(lang, TYPE_LABEL_KEYS[event.type]),
          badgeClass: this.badgeClass(event.type),
        })),
      },
      retentionDays: this.retentionDays,
      filters: this.rawFilters(query),
      baseQuery: this.baseQuery(query),
      types: Object.values(AuthEventType).map((value) => ({
        value,
        label: this.i18n.translate(lang, TYPE_LABEL_KEYS[value]),
      })),
    };
  }

  @Get('verify-chain')
  async verifyChain(@Query('projectId') projectId?: string) {
    return this.audit.verifyAuditChain(projectId ?? undefined);
  }

  @Get('export.csv')
  async export(
    @Req() request: Request,
    @Res() response: Response,
    @Query() query: Record<string, string | string[] | undefined>,
  ): Promise<void> {
    const filters = this.parseFilters(query);
    const events = await this.audit.exportAuthEvents(filters, MAX_EXPORT_ROWS);

    await this.audit.record(this.prisma, {
      actorUserId: request.user!.id,
      action: 'AUTH_EVENTS_EXPORTED',
      resourceType: 'AuthEvent',
      resourceId: 'export',
      metadata: {
        count: events.length,
        ...(filters.type ? { type: filters.type } : {}),
        ...(filters.email ? { email: filters.email } : {}),
        ...(filters.ipAddress ? { ipAddress: filters.ipAddress } : {}),
        ...(filters.from ? { from: filters.from.toISOString() } : {}),
        ...(filters.to ? { to: filters.to.toISOString() } : {}),
      },
    });

    const rows: Array<Array<unknown>> = [
      [
        'created_at',
        'type',
        'result',
        'email',
        'user_id',
        'ip_address',
        'user_agent',
        'request_id',
        'reason',
      ],
      ...events.map((event) => [
        event.createdAt.toISOString(),
        event.type,
        event.result,
        event.email,
        event.userId,
        event.ipAddress,
        event.userAgent,
        event.requestId,
        event.reason,
      ]),
    ];

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const csv = `\uFEFF${toCsv(rows)}`;

    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Pragma', 'no-cache');
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="auth-events-${stamp}.csv"`,
    );
    response.send(csv);
  }

  private parseFilters(query: Record<string, string | string[] | undefined>): AuthEventFilters {
    const type = this.first(query.type);
    const email = this.first(query.email)?.trim();
    const ipAddress = this.first(query.ipAddress)?.trim();

    return {
      type: type && type in TYPE_LABEL_KEYS ? (type as AuthEventType) : undefined,
      email: email || undefined,
      ipAddress: ipAddress || undefined,
      from: this.parseDate(this.first(query.from), false),
      to: this.parseDate(this.first(query.to), true),
    };
  }

  private parseDate(value: string | undefined, endOfDay: boolean): Date | undefined {
    if (!value) return undefined;

    const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? `${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`
      : value;
    const date = new Date(normalized);
    return Number.isNaN(date.getTime()) ? undefined : date;
  }

  private parsePage(value: string | string[] | undefined): number {
    const page = Number(this.first(value) ?? '1');
    return Number.isInteger(page) && page > 0 ? page : 1;
  }

  private baseQuery(query: Record<string, string | string[] | undefined>): string {
    const params = new URLSearchParams();
    for (const key of ['type', 'email', 'ipAddress', 'from', 'to']) {
      const value = this.first(query[key])?.trim();
      if (value) params.set(key, value);
    }
    return params.toString();
  }

  private rawFilters(query: Record<string, string | string[] | undefined>) {
    return {
      type: this.first(query.type) ?? '',
      email: this.first(query.email) ?? '',
      ipAddress: this.first(query.ipAddress) ?? '',
      from: this.dateInput(this.first(query.from)),
      to: this.dateInput(this.first(query.to)),
    };
  }

  private dateInput(value: string | undefined): string {
    return value ? value.slice(0, 10) : '';
  }

  private first(value: string | string[] | undefined): string | undefined {
    return Array.isArray(value) ? value[0] : value;
  }

  private badgeClass(type: AuthEventType): string {
    switch (type) {
      case AuthEventType.LOGIN_SUCCEEDED:
      case AuthEventType.MFA_ENABLED:
        return 'badge badge-ok';
      case AuthEventType.LOGIN_FAILED:
      case AuthEventType.MFA_FAILED:
        return 'badge badge-missing';
      case AuthEventType.LOGOUT:
      case AuthEventType.MFA_DISABLED:
        return 'badge badge-unchanged';
      default:
        return 'badge';
    }
  }
}
