import { ConflictException, NotFoundException } from '@nestjs/common';
import { MicroservicesService } from './microservices.service';

function createFixture() {
  const prisma: Record<string, any> = {
    project: { findUnique: jest.fn().mockResolvedValue({ id: 'project-1', environments: [] }) },
    environment: { findFirst: jest.fn().mockResolvedValue({ id: 'env-1', projectId: 'project-1' }) },
    microservice: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
      create: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
        id: 'ms-1',
        ...data,
        environment: { id: 'env-1' },
      })),
      update: jest.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
        id: 'ms-1',
        environmentId: 'env-1',
        ...data,
      })),
    },
  };
  prisma.$transaction = jest.fn(async (callback: (client: typeof prisma) => Promise<unknown>) =>
    callback(prisma),
  );
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  return { service: new MicroservicesService(prisma as never, audit as never), prisma, audit };
}

const baseDto = {
  environmentId: 'env-1',
  name: '  Orders API ',
  baseUrl: 'https://orders.example.com/api/',
  port: 8080,
};

describe('MicroservicesService', () => {
  it('lists microservices of a project and filters by a valid environment', async () => {
    const { service, prisma } = createFixture();

    await service.list('project-1', 'Staging');

    expect(prisma.microservice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { projectId: 'project-1', environment: { name: 'staging' } },
      }),
    );
  });

  it('ignores an invalid environment filter', async () => {
    const { service, prisma } = createFixture();

    await service.list('project-1', '../etc/passwd');

    expect(prisma.microservice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { projectId: 'project-1' } }),
    );
  });

  it('throws when the project does not exist', async () => {
    const { service, prisma } = createFixture();
    prisma.project.findUnique.mockResolvedValue(null);

    await expect(service.getProject('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('throws when the microservice does not exist', async () => {
    const { service, prisma } = createFixture();
    prisma.microservice.findFirst.mockResolvedValue(null);

    await expect(service.get('project-1', 'missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('creates a normalized microservice and audits it', async () => {
    const { service, prisma, audit } = createFixture();

    const created = await service.create('project-1', 'user-1', baseDto as never);

    expect(prisma.microservice.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: 'Orders API',
        slug: 'orders-api',
        baseUrl: 'https://orders.example.com/api',
        port: 8080,
      }),
      include: { environment: true },
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'CREATE', resourceType: 'Microservice' }),
    );
    expect(created).toEqual(expect.objectContaining({ id: 'ms-1' }));
  });

  it('rejects an environment that does not belong to the project', async () => {
    const { service, prisma } = createFixture();
    prisma.environment.findFirst.mockResolvedValue(null);

    await expect(service.create('project-1', 'user-1', baseDto as never)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('maps unique violations to a conflict', async () => {
    const { service, prisma } = createFixture();
    prisma.microservice.create.mockRejectedValue({ code: 'P2002' });

    await expect(service.create('project-1', 'user-1', baseDto as never)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it.each([
    ['ftp://example.com', 'http y https'],
    ['https://user:pass@example.com', 'credenciales'],
    ['https://example.com:8443', 'puerto'],
    ['https://example.com/api?x=1', 'parámetros'],
  ])('rejects an invalid base URL %s', async (baseUrl, _reason) => {
    const { service } = createFixture();

    await expect(
      service.create('project-1', 'user-1', { ...baseDto, baseUrl } as never),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('keeps current values for unspecified fields on update and audits changed fields', async () => {
    const { service, prisma, audit } = createFixture();
    prisma.microservice.findFirst.mockResolvedValue({
      id: 'ms-1',
      name: 'Orders API',
      slug: 'orders-api',
      baseUrl: 'https://orders.example.com',
      environmentId: 'env-1',
    });

    await service.update('project-1', 'ms-1', 'user-1', { port: 9090 } as never);

    expect(prisma.microservice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ms-1' },
        data: expect.objectContaining({ name: 'Orders API', port: 9090 }),
      }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'UPDATE', metadata: { changedFields: ['port'] } }),
    );
  });

  it('deactivates a microservice and audits it', async () => {
    const { service, prisma, audit } = createFixture();
    prisma.microservice.findFirst.mockResolvedValue({ id: 'ms-1', environmentId: 'env-1' });

    await service.deactivate('project-1', 'ms-1', 'user-1');

    expect(prisma.microservice.update).toHaveBeenCalledWith({
      where: { id: 'ms-1' },
      data: { isActive: false },
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'DEACTIVATE', resourceId: 'ms-1' }),
    );
  });
});
