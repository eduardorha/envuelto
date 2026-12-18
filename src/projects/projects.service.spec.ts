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
