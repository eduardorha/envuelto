import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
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

function createWorkspaceFixture() {
  const prisma: Record<string, any> = {
    workspace: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'workspace-1',
          name: 'General',
          projects: [
            { id: 'p1', environments: [{ _count: { variables: 2 } }] },
            { id: 'p2', environments: [{ _count: { variables: 3 } }, { _count: { variables: 1 } }] },
          ],
        },
      ]),
      findFirst: jest.fn().mockResolvedValue({
        id: 'workspace-1',
        name: 'General',
        environmentTemplates: [
          { name: 'develop', label: 'Develop', position: 0 },
          { name: 'qa', label: 'QA', position: 3 },
        ],
        projects: [],
      }),
      findUnique: jest.fn().mockResolvedValue({ id: 'workspace-1', name: 'General', slug: 'general' }),
      create: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => ({ id: 'workspace-new', ...data })),
      update: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => ({ id: 'workspace-1', ...data })),
      delete: jest.fn().mockResolvedValue(undefined),
    },
    project: {
      findMany: jest.fn().mockResolvedValue([{ id: 'p1', name: 'BFF', slug: 'bff', environments: [] }]),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  prisma.$transaction = jest.fn(async (callback: (client: typeof prisma) => Promise<unknown>) =>
    callback(prisma),
  );
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  return { service: new WorkspacesService(prisma as never, audit as never), prisma, audit };
}

describe('WorkspacesService core operations', () => {
  it('aggregates project, environment and variable counts in the listing', async () => {
    const { service } = createWorkspaceFixture();

    const [workspace] = await service.listForUser(admin);

    expect(workspace.projectCount).toBe(2);
    expect(workspace.environmentCount).toBe(3);
    expect(workspace.variableCount).toBe(6);
  });

  it('marks the default environment templates and throws for a missing workspace', async () => {
    const { service, prisma } = createWorkspaceFixture();

    const workspace = await service.getForUser(admin, 'workspace-1');
    expect(workspace.environmentTemplates).toEqual([
      expect.objectContaining({ name: 'develop', isDefault: true }),
      expect.objectContaining({ name: 'qa', isDefault: false }),
    ]);

    prisma.workspace.findFirst.mockResolvedValue(null);
    await expect(service.getForUser(admin, 'missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('creates a workspace with the default environment templates', async () => {
    const { service, prisma } = createWorkspaceFixture();

    await service.create({ name: ' Nuevo ', slug: 'Nuevo-Espacio' } as never, admin);

    expect(prisma.workspace.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: 'Nuevo',
        slug: 'nuevo-espacio',
        environmentTemplates: {
          create: expect.arrayContaining([
            expect.objectContaining({ name: 'production', isProtected: true }),
          ]),
        },
      }),
    });
  });

  it('maps slug conflicts on create and update', async () => {
    const { service, prisma } = createWorkspaceFixture();
    prisma.workspace.create.mockRejectedValue({ code: 'P2002' });
    await expect(service.create({ name: 'X', slug: 'x' } as never, admin)).rejects.toBeInstanceOf(ConflictException);

    prisma.workspace.update.mockRejectedValue({ code: 'P2002' });
    await expect(service.update('workspace-1', { name: 'X', slug: 'x' } as never, admin)).rejects.toBeInstanceOf(ConflictException);
  });

  it('deletes a workspace and its projects with an audit trail', async () => {
    const { service, prisma, audit } = createWorkspaceFixture();

    await service.remove('workspace-1', admin);

    expect(prisma.project.deleteMany).toHaveBeenCalledWith({ where: { workspaceId: 'workspace-1' } });
    expect(prisma.workspace.delete).toHaveBeenCalledWith({ where: { id: 'workspace-1' } });
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'WORKSPACE_DELETED' }),
    );
  });
});
