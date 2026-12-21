import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DEFAULT_ENVIRONMENTS } from '../environments/environment-defaults';
import { ProjectsService } from './projects.service';

function createFixture(templates: Array<{ name: string; label: string; position: number; isProtected?: boolean }>) {
  const transaction = {
    project: {
      create: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
        id: 'project-1',
        ...data,
        workspace: { id: 'workspace-1' },
        environments: [],
      })),
      update: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
        id: 'project-1',
        ...data,
        workspace: { id: data.workspaceId },
      })),
    },
    environment: {
      findMany: jest.fn().mockResolvedValue([]),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
  };
  const prisma = {
    workspace: {
      findUnique: jest.fn().mockResolvedValue({ id: 'workspace-1', environmentTemplates: templates }),
    },
    project: {
      findUnique: jest.fn().mockResolvedValue({ id: 'project-1', workspaceId: 'workspace-old' }),
    },
    $transaction: jest.fn(async (callback: (client: typeof transaction) => Promise<unknown>) => callback(transaction)),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new ProjectsService(prisma as never, audit as never);
  return { service, prisma, transaction, audit };
}

describe('ProjectsService workspace environments', () => {
  it('creates a project with the workspace environment templates', async () => {
    const templates = [
      { name: 'develop', label: 'Develop', position: 0, isProtected: false },
      { name: 'qa', label: 'QA', position: 3, isProtected: false },
    ];
    const fixture = createFixture(templates);

    await fixture.service.create(
      { workspaceId: 'workspace-1', name: 'BFF', slug: 'bff' },
      'owner-1',
    );

    expect(fixture.transaction.project.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          environments: {
            create: [
              { name: 'develop', label: 'Develop', position: 0, isProtected: false },
              { name: 'qa', label: 'QA', position: 3, isProtected: false },
            ],
          },
        }),
      }),
    );
  });

  it('falls back to the default environments when the workspace has no templates', async () => {
    const fixture = createFixture([]);

    await fixture.service.create(
      { workspaceId: 'workspace-1', name: 'BFF', slug: 'bff' },
      'owner-1',
    );

    expect(fixture.transaction.project.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          environments: {
            create: DEFAULT_ENVIRONMENTS.map(({ name, label, position, isProtected }) => ({ name, label, position, isProtected })),
          },
        }),
      }),
    );
  });

  it('applies missing workspace templates when a project moves to another workspace', async () => {
    const fixture = createFixture([
      { name: 'develop', label: 'Develop', position: 0, isProtected: false },
      { name: 'qa', label: 'QA', position: 3, isProtected: false },
    ]);
    fixture.transaction.environment.findMany.mockResolvedValue([{ name: 'develop' }]);

    await fixture.service.update(
      'project-1',
      { workspaceId: 'workspace-1', name: 'BFF', slug: 'bff' },
      { id: 'admin-1', email: 'admin@example.com', role: 'ADMIN', isActive: true },
    );

    expect(fixture.transaction.environment.createMany).toHaveBeenCalledWith({
      data: [{ projectId: 'project-1', name: 'qa', label: 'QA', position: 3, isProtected: false }],
    });
    expect(fixture.audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'PROJECT_UPDATED' }),
    );
  });
});

function createMemberFixture() {
  const prisma: Record<string, any> = {
    project: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'project-1',
        members: [{ userId: 'user-2', role: 'VIEWER', user: { email: 'viewer@example.com' } }],
      }),
    },
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'user-2', email: 'viewer@example.com' }) },
    projectMember: {
      create: jest.fn().mockResolvedValue(undefined),
      findUnique: jest.fn(),
      count: jest.fn().mockResolvedValue(1),
      update: jest.fn().mockResolvedValue(undefined),
      delete: jest.fn().mockResolvedValue(undefined),
    },
  };
  prisma.$transaction = jest.fn(async (callback: (client: typeof prisma) => Promise<unknown>) =>
    callback(prisma),
  );
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  return { service: new ProjectsService(prisma as never, audit as never), prisma, audit };
}

const actor = { id: 'admin-1', email: 'admin@example.com', role: 'ADMIN' as const, isActive: true };

describe('ProjectsService member management', () => {
  it('lists members and throws for a missing project', async () => {
    const { service, prisma } = createMemberFixture();

    await expect(service.listMembers('project-1')).resolves.toEqual(expect.any(Array));

    prisma.project.findUnique.mockResolvedValue(null);
    await expect(service.listMembers('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('adds a member as VIEWER with a normalized email', async () => {
    const { service, prisma } = createMemberFixture();

    await service.addMember('project-1', ' Viewer@Example.com ');

    expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { email: 'viewer@example.com' } });
    expect(prisma.projectMember.create).toHaveBeenCalledWith({
      data: { projectId: 'project-1', userId: 'user-2', role: 'VIEWER' },
    });
  });

  it('rejects adding an unknown user and maps duplicates to conflict', async () => {
    const { service, prisma } = createMemberFixture();
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(service.addMember('project-1', 'ghost@example.com')).rejects.toBeInstanceOf(NotFoundException);

    prisma.user.findUnique.mockResolvedValue({ id: 'user-2' });
    prisma.projectMember.create.mockRejectedValue({ code: 'P2002' });
    await expect(service.addMember('project-1', 'viewer@example.com')).rejects.toBeInstanceOf(ConflictException);
  });

  it('updates a member role and audits the change', async () => {
    const { service, prisma, audit } = createMemberFixture();
    prisma.projectMember.findUnique.mockResolvedValue({ role: 'VIEWER' });

    await service.updateMemberRole('project-1', 'user-2', 'EDITOR' as never, actor);

    expect(prisma.projectMember.update).toHaveBeenCalledWith({
      where: { projectId_userId: { projectId: 'project-1', userId: 'user-2' } },
      data: { role: 'EDITOR' },
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'MEMBER_ROLE_UPDATED', metadata: expect.objectContaining({ previousRole: 'VIEWER', role: 'EDITOR' }) }),
    );
  });

  it('skips the update when the role is unchanged', async () => {
    const { service, prisma } = createMemberFixture();
    prisma.projectMember.findUnique.mockResolvedValue({ role: 'EDITOR' });

    await service.updateMemberRole('project-1', 'user-2', 'EDITOR' as never, actor);

    expect(prisma.projectMember.update).not.toHaveBeenCalled();
  });

  it('prevents demoting or removing the last PROJECT_ADMIN', async () => {
    const { service, prisma } = createMemberFixture();
    prisma.projectMember.findUnique.mockResolvedValue({ role: 'PROJECT_ADMIN', user: { email: 'a@example.com' } });
    prisma.projectMember.count.mockResolvedValue(0);

    await expect(service.updateMemberRole('project-1', 'user-2', 'VIEWER' as never, actor)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.removeMember('project-1', 'user-2', actor)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.projectMember.delete).not.toHaveBeenCalled();
  });

  it('removes a member and audits it', async () => {
    const { service, prisma, audit } = createMemberFixture();
    prisma.projectMember.findUnique.mockResolvedValue({ role: 'VIEWER', user: { email: 'viewer@example.com' } });

    await service.removeMember('project-1', 'user-2', actor);

    expect(prisma.projectMember.delete).toHaveBeenCalledWith({
      where: { projectId_userId: { projectId: 'project-1', userId: 'user-2' } },
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'MEMBER_REMOVED' }),
    );
  });

  it('throws when the member does not exist', async () => {
    const { service, prisma } = createMemberFixture();
    prisma.projectMember.findUnique.mockResolvedValue(null);

    await expect(service.removeMember('project-1', 'missing', actor)).rejects.toBeInstanceOf(NotFoundException);
  });
});
