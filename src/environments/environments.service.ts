import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { humanizeEnvironmentName, normalizeEnvironmentName } from './environment-defaults';
import { CreateEnvironmentDto, resolveNewEnvironmentProtection, UpdateEnvironmentDto } from './dto/environment.dto';

@Injectable()
export class EnvironmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getProject(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, name: true, slug: true, workspace: { select: { id: true, name: true, slug: true } } },
    });
    if (!project) throw new NotFoundException('Project not found');
    return project;
  }

  async getContext(projectId: string, activeEnvironmentId?: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        workspace: { select: { id: true, name: true, slug: true } },
      },
    });
    if (!project) throw new NotFoundException('Project not found');
    const environments = await this.prisma.environment.findMany({
      where: { projectId },
      select: {
        id: true,
        name: true,
        label: true,
        position: true,
        isProtected: true,
        _count: { select: { variables: true, microservices: true } },
      },
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
    });
    const active = activeEnvironmentId
      ? environments.find((environment) => environment.id === activeEnvironmentId)
      : undefined;
    return { project, environments, active };
  }

  async list(projectId: string) {
    await this.assertProject(projectId);
    return this.prisma.environment.findMany({
      where: { projectId },
      include: { _count: { select: { variables: true, microservices: true } } },
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
    });
  }

  async get(projectId: string, environmentId: string) {
    const environment = await this.prisma.environment.findFirst({
      where: { id: environmentId, projectId },
    });
    if (!environment) throw new NotFoundException('Environment not found');
    return environment;
  }

  async create(projectId: string, dto: CreateEnvironmentDto, actor: Express.User) {
    await this.assertProject(projectId);
    const name = normalizeEnvironmentName(dto.name);
    if (!name) throw new BadRequestException('Environment name is required');
    const label = dto.label?.trim() || humanizeEnvironmentName(name);
    const position = dto.position ?? (await this.nextPosition(projectId));
    const isProtected = resolveNewEnvironmentProtection(name, label, dto.isProtected);

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const environment = await transaction.environment.create({
          data: { projectId, name, label, position, isProtected },
        });
        await this.audit.record(transaction, {
          actorUserId: actor.id,
          projectId,
          action: 'ENVIRONMENT_CREATED',
          resourceType: 'Environment',
          resourceId: environment.id,
          metadata: { name, label, position, isProtected },
        });
        return environment;
      });
    } catch (error: unknown) {
      if (this.isUniqueError(error)) {
        throw new ConflictException('Ya existe un ambiente con ese identificador en el proyecto');
      }
      throw error;
    }
  }

  async update(projectId: string, environmentId: string, dto: UpdateEnvironmentDto, actor: Express.User) {
    const current = await this.get(projectId, environmentId);
    const label = dto.label === undefined ? undefined : dto.label.trim() || humanizeEnvironmentName(current.name);
    if (label === undefined && dto.position === undefined && dto.isProtected === undefined) return current;

    return this.prisma.$transaction(async (transaction) => {
      const environment = await transaction.environment.update({
        where: { id: environmentId },
        data: {
          ...(label === undefined ? {} : { label }),
          ...(dto.position === undefined ? {} : { position: dto.position }),
          ...(dto.isProtected === undefined ? {} : { isProtected: dto.isProtected }),
        },
      });
      await this.audit.record(transaction, {
        actorUserId: actor.id,
        projectId,
        environmentId,
        action: 'ENVIRONMENT_UPDATED',
        resourceType: 'Environment',
        resourceId: environmentId,
        metadata: {
          name: current.name,
          previousLabel: current.label,
          label: environment.label,
          previousPosition: current.position,
          position: environment.position,
          previousProtected: current.isProtected,
          isProtected: environment.isProtected,
        },
      });
      return environment;
    });
  }

  async remove(projectId: string, environmentId: string, actor: Express.User): Promise<void> {
    const environment = await this.get(projectId, environmentId);
    const [environmentCount, variableCount] = await Promise.all([
      this.prisma.environment.count({ where: { projectId } }),
      this.prisma.environmentVariable.count({ where: { environmentId } }),
    ]);
    if (environmentCount <= 1) {
      throw new BadRequestException('El proyecto debe conservar al menos un ambiente');
    }
    if (variableCount > 0) {
      throw new BadRequestException('No se puede eliminar un ambiente que todavía tiene variables');
    }

    await this.prisma.$transaction(async (transaction) => {
      await transaction.environment.delete({ where: { id: environmentId } });
      await this.audit.record(transaction, {
        actorUserId: actor.id,
        projectId,
        action: 'ENVIRONMENT_DELETED',
        resourceType: 'Environment',
        resourceId: environmentId,
        metadata: { name: environment.name, label: environment.label },
      });
    });
  }

  private async assertProject(projectId: string): Promise<void> {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
    if (!project) throw new NotFoundException('Project not found');
  }

  private async nextPosition(projectId: string): Promise<number> {
    const last = await this.prisma.environment.findFirst({
      where: { projectId },
      orderBy: { position: 'desc' },
      select: { position: true },
    });
    return (last?.position ?? -1) + 1;
  }

  private isUniqueError(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
  }
}
