import 'reflect-metadata';
import { UserRole } from '../prisma/client';
import { ROLES_KEY } from '../auth/auth.guards';
import { DuplicateVariablesController } from './duplicate-variables.controller';

describe('DuplicateVariablesController', () => {
  it('is restricted to ADMIN and exports paginated rows without secrets', async () => {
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
    const controller = new DuplicateVariablesController({ list, parseEnvironment: jest.fn().mockReturnValue('STAGING') } as never, audit as never, {} as never);
    const chunks: string[] = [];
    const response = {
      status: jest.fn().mockReturnThis(),
      setHeader: jest.fn(),
      write: jest.fn((chunk: string) => { chunks.push(chunk); return true; }),
      end: jest.fn(),
    };

    await controller.csv({ user: { id: 'admin-1' } } as never, 'STAGING', '', '', response as never);

    const csv = chunks.join('');
    expect(Reflect.getMetadata(ROLES_KEY, DuplicateVariablesController)).toEqual([UserRole.ADMIN]);
    expect(list).toHaveBeenNthCalledWith(1, 'STAGING', '', 1, 100, '');
    expect(list).toHaveBeenNthCalledWith(2, 'STAGING', '', 2, 100, '');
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
});
