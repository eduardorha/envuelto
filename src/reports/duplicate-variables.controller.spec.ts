import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { UserRole } from '../prisma/client';
import { ROLES_KEY } from '../auth/auth.guards';
import { AuditService } from '../audit/audit.service';
import { I18nService } from '../i18n/i18n.service';
import { PrismaService } from '../prisma/prisma.service';
import { DuplicateVariablesController } from './duplicate-variables.controller';
import { DuplicateVariablesService } from './duplicate-variables.service';

describe('DuplicateVariablesController', () => {
  it('allows ADMIN and EDITOR and exports paginated rows without secrets', async () => {
    const list = jest.fn()
      .mockResolvedValueOnce({
        environment: 'STAGING', search: '', page: 1, pageSize: 100, totalGroups: 2, totalPages: 2,
        groups: [{
          groupNumber: 1, projectCount: 2, variableCount: 2,
          entries: [{ projectId: 'p1', projectName: '=FORMULA', projectSlug: 'formula', environment: 'STAGING', key: 'API,"URL"' }],
        }],
      })
      .mockResolvedValueOnce({
        environment: 'STAGING', search: '', page: 2, pageSize: 100, totalGroups: 2, totalPages: 2,
        groups: [{
          groupNumber: 2, projectCount: 2, variableCount: 2,
          entries: [{ projectId: 'p2', projectName: 'Wallet', projectSlug: 'wallet', environment: 'STAGING', key: 'BACKEND_URL' }],
        }],
      });
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const i18n = { translate: (_lang: string, key: string) => key };
    const controller = new DuplicateVariablesController({ list, parseEnvironment: jest.fn().mockReturnValue('STAGING') } as unknown as DuplicateVariablesService, audit as unknown as AuditService, {} as unknown as PrismaService, i18n as unknown as I18nService);
    const chunks: string[] = [];
    const response = {
      status: jest.fn().mockReturnThis(),
      setHeader: jest.fn(),
      write: jest.fn((chunk: string) => { chunks.push(chunk); return true; }),
      end: jest.fn(),
    };

    await controller.csv({ user: { id: 'admin-1' } } as unknown as Request, 'STAGING', '', '', response as unknown as Response);

    const csv = chunks.join('');
    expect(Reflect.getMetadata(ROLES_KEY, DuplicateVariablesController)).toEqual([UserRole.ADMIN, UserRole.EDITOR]);
    expect(list).toHaveBeenNthCalledWith(1, 'STAGING', '', 1, 100, '', false);
    expect(list).toHaveBeenNthCalledWith(2, 'STAGING', '', 2, 100, '', false);
    expect(csv).toContain('"\'=FORMULA"');
    expect(csv).toContain('"API,""URL"""');
    expect(csv).toContain('"Wallet"');
    expect(csv).not.toContain('hmac-secret');
    expect(csv).not.toContain('super-secret');
    expect(response.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
    expect(response.setHeader).toHaveBeenCalledWith('Content-Disposition', 'attachment; filename="duplicate-variables-staging.csv"');
    expect(audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'REPORT_EXPORTED' }));
    expect(response.end).toHaveBeenCalled();
  });

  it('blocks EDITOR from viewing or exporting production reports', async () => {
    const i18n = { translate: (_lang: string, key: string) => key };
    const prisma = {
      workspace: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue({ id: 'workspace-1' }),
      },
      environment: {
        findMany: jest.fn().mockImplementation(({ where }: { where?: { isProtected?: boolean; project?: unknown } }) =>
          Promise.resolve(where?.isProtected === false
            ? [{ name: 'develop' }]
            : [{ name: 'develop' }, { name: 'production' }]),
        ),
      },
    };
    const controller = new DuplicateVariablesController(
      { parseEnvironment: jest.fn((value: string) => value.trim().toLowerCase()) } as unknown as DuplicateVariablesService,
      {} as unknown as AuditService,
      prisma as unknown as PrismaService,
      i18n as unknown as I18nService,
    );

    await expect(
      controller.index({ user: { id: 'ed-1', role: UserRole.EDITOR } } as unknown as Request, 'production', '', '', '1'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      controller.csv({ user: { id: 'ed-1', role: UserRole.EDITOR } } as unknown as Request, 'production', '', '', {} as unknown as Response),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
