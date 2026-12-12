import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateMicroserviceDto, UpdateMicroserviceDto } from './dto/microservice.dto';

@Injectable()
export class MicroservicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(projectId: string, environment?: string) {
    const environmentName = this.parseEnvironment(environment);
    return this.prisma.microservice.findMany({
      where: {
        projectId,
        ...(environmentName ? { environment: { name: environmentName } } : {}),
      },
      include: { environment: { select: { id: true, name: true, label: true } } },
      orderBy: [{ environment: { position: 'asc' } }, { name: 'asc' }],
    });
  }

  async getProject(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: { environments: { orderBy: [{ position: 'asc' }, { name: 'asc' }] } },
    });
    if (!project) throw new NotFoundException('Project not found');
    return project;
  }

  async get(projectId: string, microserviceId: string) {
    const microservice = await this.prisma.microservice.findFirst({
      where: { id: microserviceId, projectId },
      include: { project: true, environment: true },
    });
    if (!microservice) throw new NotFoundException('Microservice not found');
    return microservice;
  }

  async create(projectId: string, actorUserId: string, dto: CreateMicroserviceDto) {
    const normalized = this.normalize(dto.name, dto.slug, dto.baseUrl);
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const environment = await transaction.environment.findFirst({
          where: { id: dto.environmentId, projectId },
        });
        if (!environment) throw new NotFoundException('Environment does not belong to project');

        const microservice = await transaction.microservice.create({
          data: {
            projectId,
            environmentId: dto.environmentId,
            name: normalized.name,
            slug: normalized.slug,
            baseUrl: normalized.baseUrl,
            port: dto.port,
          },
          include: { environment: true },
        });
        await this.audit.record(transaction, {
          actorUserId,
          projectId,
          environmentId: dto.environmentId,
          action: 'CREATE',
          resourceType: 'Microservice',
          resourceId: microservice.id,
          metadata: { fields: ['name', 'slug', 'baseUrl', 'port', 'environmentId'] },
        });
        return microservice;
      });
    } catch (error: unknown) {
      if (this.isUniqueError(error)) throw new ConflictException('Microservice name already exists in this environment');
      throw error;
    }
  }

  async update(projectId: string, microserviceId: string, actorUserId: string, dto: UpdateMicroserviceDto) {
    const current = await this.get(projectId, microserviceId);
    const normalized = this.normalize(
      dto.name ?? current.name,
      dto.slug ?? current.slug,
      dto.baseUrl ?? current.baseUrl,
    );
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const microservice = await transaction.microservice.update({
          where: { id: microserviceId },
          data: {
            name: normalized.name,
            slug: normalized.slug,
            baseUrl: normalized.baseUrl,
            ...(dto.port === undefined ? {} : { port: dto.port }),
          },
          include: { environment: true },
        });
        const changedFields = Object.entries({ name: dto.name, slug: dto.slug, baseUrl: dto.baseUrl, port: dto.port })
          .filter(([, value]) => value !== undefined)
          .map(([key]) => key);
        await this.audit.record(transaction, {
          actorUserId,
          projectId,
          environmentId: microservice.environmentId,
          action: 'UPDATE',
          resourceType: 'Microservice',
          resourceId: microservice.id,
          metadata: { changedFields },
        });
        return microservice;
      });
    } catch (error: unknown) {
      if (this.isUniqueError(error)) throw new ConflictException('Microservice name already exists in this environment');
      throw error;
    }
  }

  async deactivate(projectId: string, microserviceId: string, actorUserId: string): Promise<void> {
    const current = await this.get(projectId, microserviceId);
    await this.prisma.$transaction(async (transaction) => {
      await transaction.microservice.update({ where: { id: microserviceId }, data: { isActive: false } });
      await this.audit.record(transaction, {
        actorUserId,
        projectId,
        environmentId: current.environmentId,
        action: 'DEACTIVATE',
        resourceType: 'Microservice',
        resourceId: microserviceId,
        metadata: { fields: ['isActive'] },
      });
    });
  }

  private normalize(name: string, requestedSlug: string | undefined, baseUrl: string) {
    const trimmedName = name.trim();
    const slug = this.slugify(requestedSlug ?? trimmedName);
    const url = new URL(baseUrl.trim());
    if (!['http:', 'https:'].includes(url.protocol)) throw new ConflictException('Only http and https URLs are allowed');
    if (url.username || url.password) throw new ConflictException('Base URL cannot contain credentials');
    if (url.port) throw new ConflictException('Store the port in the port field, not in baseUrl');
    if (url.search || url.hash) throw new ConflictException('Base URL cannot contain query parameters or fragments');
    return { name: trimmedName, slug, baseUrl: url.toString().replace(/\/$/, '') };
  }

  /**
   * Normaliza un slug con un recorrido lineal (sin regex) para evitar
   * retroceso polinómico sobre datos controlados por el usuario.
   */
  private slugify(value: string): string {
    const input = value.trim().toLowerCase().slice(0, 200);
    let slug = '';
    let pendingDash = false;
    for (let i = 0; i < input.length; i += 1) {
      const code = input.charCodeAt(i);
      const isAlnum = (code >= 48 && code <= 57) || (code >= 97 && code <= 122);
      if (isAlnum) {
        if (pendingDash && slug.length > 0) slug += '-';
        pendingDash = false;
        slug += input[i];
      } else {
        pendingDash = true;
      }
    }
    return slug;
  }

  private parseEnvironment(value?: string): string | undefined {
    if (!value) return undefined;
    const normalized = value.trim().toLowerCase();
    return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalized) ? normalized : undefined;
  }

  private isUniqueError(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
  }
}
