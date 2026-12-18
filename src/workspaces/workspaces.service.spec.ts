import { ConflictException, ForbiddenException } from '@nestjs/common';
import { UserRole } from '../prisma/client';
import { WorkspacesService } from './workspaces.service';

const admin = { id: 'admin-1', email: 'admin@example.com', role: UserRole.ADMIN, isActive: true };
const editor = { id: 'editor-1', email: 'editor@example.com', role: UserRole.EDITOR, isActive: true };

function createFixture(options: { existingNames?: string[]; duplicate?: boolean } = {}) {
  const existing = new Set(options.existingNames ?? ['develop']);
  const transaction = {
    workspaceEnvironment: {
      create: options.duplicate
        ? jest.fn().mockRejectedValue({ code: 'P2002' })
        : jest.fn().mockResolvedValue({ id: 'we-1', workspaceId: 'workspace-1', name: 'qa', label: 'QA', position: 3 }),
    },
    project: {
      findMany: jest.fn().mockResolvedValue([{ id: 'project-1' }, { id: 'project-2' }]),
    },
    environment: {
      findUnique: jest.fn().mockImplementation(({ where }: { where: { projectId_name: { projectId: string } } }) =>
        Promise.resolve(existing.has(where.projectId_name.projectId) ? { id: `env-${where.projectId_name.projectId}` } : null),
      ),
      create: jest.fn().mockResolvedValue(undefined),
    },
  };
  const prisma = {
    workspace: { findUnique: jest.fn().mockResolvedValue({ id: 'workspace-1' }) },
    workspaceEnvironment: {
      aggregate: jest.fn().mockResolvedValue({ _max: { position: 2 } }),
    },
    $transaction: jest.fn(async (callback: (client: typeof transaction) => Promise<unknown>) => callback(transaction)),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new WorkspacesService(prisma as never, audit as never);
  return { service, prisma, transaction, audit };
}

describe('WorkspacesService workspace environments', () => {
  it('creates the template and fans it out to projects that do not have it', async () => {
    const fixture = createFixture({ existingNames: ['project-2'] });

    const result = await fixture.service.createEnvironment(
      'workspace-1',
      { name: 'qa', label: 'QA' },
      admin,
    );

    expect(result).toEqual({
      template: { id: 'we-1', workspaceId: 'workspace-1', name: 'qa', label: 'QA', position: 3 },
      projectCount: 2,
      createdCount: 1,
    });
    expect(fixture.transaction.workspaceEnvironment.create).toHaveBeenCalledWith({
      data: { workspaceId: 'workspace-1', name: 'qa', label: 'QA', position: 3, isProtected: false },
    });
    expect(fixture.transaction.environment.create).toHaveBeenCalledTimes(1);
    expect(fixture.transaction.environment.create).toHaveBeenCalledWith({
      data: { projectId: 'project-1', name: 'qa', label: 'QA', position: 3, isProtected: false },
    });
    expect(fixture.audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'WORKSPACE_ENVIRONMENT_CREATED' }),
    );
  });

  it('normalizes the name and humanizes the label when omitted', async () => {
    const fixture = createFixture({ existingNames: ['project-1', 'project-2'] });

    await fixture.service.createEnvironment('workspace-1', { name: 'Pre Production' }, admin);

    expect(fixture.transaction.workspaceEnvironment.create).toHaveBeenCalledWith({
      data: { workspaceId: 'workspace-1', name: 'pre-production', label: 'Pre Production', position: 3, isProtected: false },
    });
  });

  it('only allows administrators to create workspace environments', async () => {
    const fixture = createFixture();

    await expect(
      fixture.service.createEnvironment('workspace-1', { name: 'qa' }, editor),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(fixture.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a duplicated environment name in the workspace', async () => {
    const fixture = createFixture({ duplicate: true });

    await expect(
      fixture.service.createEnvironment('workspace-1', { name: 'qa' }, admin),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
