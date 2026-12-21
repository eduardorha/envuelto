import { BadRequestException, ConflictException } from '@nestjs/common';
import { EnvironmentsService } from './environments.service';

const actor = { id: 'user-1', email: 'admin@example.com', role: 'ADMIN' as const, isActive: true };

function createFixture() {
  const prisma: Record<string, any> = {
    project: { findUnique: jest.fn().mockResolvedValue({ id: 'project-1' }) },
    environment: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => ({ id: 'env-new', ...data })),
      update: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => ({ id: 'env-1', ...data })),
      count: jest.fn().mockResolvedValue(3),
      delete: jest.fn().mockResolvedValue(undefined),
    },
    environmentVariable: { count: jest.fn().mockResolvedValue(0) },
  };
  prisma.$transaction = jest.fn(async (callback: (client: typeof prisma) => Promise<unknown>) => callback(prisma));
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  return { service: new EnvironmentsService(prisma as never, audit as never), prisma, audit };
}

describe('EnvironmentsService', () => {
  it('marks production-like environments as protected by default', async () => {
    const { service, prisma } = createFixture();
    prisma.environment.findFirst.mockResolvedValue({ position: 2 });

    await service.create('project-1', { name: 'production' } as never, actor);

    expect(prisma.environment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ name: 'production', label: 'Production', isProtected: true }),
    });
  });

  it('honors an explicit protection flag', async () => {
    const { service, prisma } = createFixture();
    prisma.environment.findFirst.mockResolvedValue(null);

    await service.create('project-1', { name: 'qa', isProtected: true } as never, actor);

    expect(prisma.environment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ name: 'qa', isProtected: true, position: 0 }),
    });
  });

  it('maps unique violations to a conflict', async () => {
    const { service, prisma } = createFixture();
    prisma.environment.findFirst.mockResolvedValue(null);
    prisma.environment.create.mockRejectedValue({ code: 'P2002' });

    await expect(service.create('project-1', { name: 'qa' } as never, actor)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('updates only the provided fields and audits protection changes', async () => {
    const { service, prisma, audit } = createFixture();
    prisma.environment.findFirst.mockResolvedValue({
      id: 'env-1',
      name: 'production',
      label: 'Production',
      position: 2,
      isProtected: false,
    });

    await service.update('project-1', 'env-1', { isProtected: true } as never, actor);

    expect(prisma.environment.update).toHaveBeenCalledWith({
      where: { id: 'env-1' },
      data: { isProtected: true },
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'ENVIRONMENT_UPDATED',
        metadata: expect.objectContaining({ previousProtected: false, isProtected: true }),
      }),
    );
  });

  it('does nothing when there is nothing to update', async () => {
    const { service, prisma } = createFixture();
    const current = { id: 'env-1', name: 'qa', label: 'QA', position: 0, isProtected: false };
    prisma.environment.findFirst.mockResolvedValue(current);

    await expect(service.update('project-1', 'env-1', {} as never, actor)).resolves.toBe(current);
    expect(prisma.environment.update).not.toHaveBeenCalled();
  });

  it('refuses to delete the last environment of a project', async () => {
    const { service, prisma } = createFixture();
    prisma.environment.findFirst.mockResolvedValue({ id: 'env-1' });
    prisma.environment.count.mockResolvedValue(1);

    await expect(service.remove('project-1', 'env-1', actor)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.environment.delete).not.toHaveBeenCalled();
  });

  it('refuses to delete an environment that still has variables', async () => {
    const { service, prisma } = createFixture();
    prisma.environment.findFirst.mockResolvedValue({ id: 'env-1' });
    prisma.environmentVariable.count.mockResolvedValue(2);

    await expect(service.remove('project-1', 'env-1', actor)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.environment.delete).not.toHaveBeenCalled();
  });

  it('deletes an empty environment and audits it', async () => {
    const { service, prisma, audit } = createFixture();
    prisma.environment.findFirst.mockResolvedValue({ id: 'env-1', name: 'qa', label: 'QA' });

    await service.remove('project-1', 'env-1', actor);

    expect(prisma.environment.delete).toHaveBeenCalledWith({ where: { id: 'env-1' } });
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'ENVIRONMENT_DELETED' }),
    );
  });
});
