import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { UserRole } from '../prisma/client';
import { AuditService } from '../audit/audit.service';
import { DEFAULT_ENVIRONMENTS, humanizeEnvironmentName, normalizeEnvironmentName } from '../environments/environment-defaults';
import { resolveNewEnvironmentProtection, type CreateEnvironmentDto } from '../environments/dto/environment.dto';
import { PrismaService } from '../prisma/prisma.service';
import { CreateWorkspaceDto, UpdateWorkspaceDto } from './dto/workspace.dto';

@Injectable()
export class WorkspacesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listForUser(_user: Express.User) {
    const workspaces = await this.prisma.workspace.findMany({
      include: {
        projects: {
          include: {
            environments: {
              include: { _count: { select: { variables: true } } },
              orderBy: [{ position: 'asc' }, { name: 'asc' }],
            },
          },
        },
      },
      orderBy: { name: 'asc' },
    });
    return workspaces.map((workspace) => ({
      ...workspace,
      projectCount: workspace.projects.length,
      environmentCount: workspace.projects.reduce((total, project) => total + project.environments.length, 0),
      variableCount: workspace.projects.reduce(
        (total, project) => total + project.environments.reduce((sum, environment) => sum + environment._count.variables, 0),
        0,
      ),
    }));
  }

  async getForUser(_user: Express.User, workspaceId: string) {
    const workspace = await this.prisma.workspace.findFirst({
      where: { id: workspaceId },
      include: {
        environmentTemplates: { orderBy: [{ position: 'asc' }, { name: 'asc' }] },
        projects: {
          include: {
            environments: {
              include: { _count: { select: { variables: true } } },
              orderBy: [{ position: 'asc' }, { name: 'asc' }],
            },
          },
          orderBy: { name: 'asc' },
        },
      },
    });
    if (!workspace) throw new NotFoundException('Workspace not found');
    return {
      ...workspace,
      environmentTemplates: workspace.environmentTemplates.map((environment) => ({
        ...environment,
        isDefault: DEFAULT_ENVIRONMENTS.some((item) => item.name === environment.name),
      })),
    };
  }

  async create(dto: CreateWorkspaceDto, actor: Express.User) {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const workspace = await transaction.workspace.create({
          data: {
            name: dto.name.trim(),
            slug: dto.slug.trim().toLowerCase(),
            description: dto.description?.trim() || null,
            environmentTemplates: {
              create: DEFAULT_ENVIRONMENTS.map(({ name, label, position, isProtected }) => ({ name, label, position, isProtected })),
            },
          },
        });
        await this.audit.record(transaction, {
          actorUserId: actor.id,
          action: 'WORKSPACE_CREATED',
          resourceType: 'Workspace',
          resourceId: workspace.id,
          metadata: { name: workspace.name, slug: workspace.slug },
        });
        return workspace;
      });
    } catch (error: unknown) {
      if (this.isUniqueError(error)) throw new ConflictException('Workspace slug already exists');
      throw error;
    }
  }

  async createEnvironment(workspaceId: string, dto: CreateEnvironmentDto, actor: Express.User) {
    if (actor.role !== UserRole.ADMIN) {
      throw new ForbiddenException('Only administrators can create workspace environments');
    }

    const workspace = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } });
    if (!workspace) throw new NotFoundException('Workspace not found');

    const name = normalizeEnvironmentName(dto.name);
    if (!name) throw new BadRequestException('Environment name is required');
    const label = dto.label?.trim() || humanizeEnvironmentName(name);
    const isProtected = resolveNewEnvironmentProtection(name, label, dto.isProtected);
    const max = await this.prisma.workspaceEnvironment.aggregate({
      where: { workspaceId },
      _max: { position: true },
    });
    const position = dto.position ?? (max._max.position ?? -1) + 1;

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const template = await transaction.workspaceEnvironment.create({
          data: { workspaceId, name, label, position, isProtected },
        });

        const projects = await transaction.project.findMany({
          where: { workspaceId },
          select: { id: true },
        });
        let createdCount = 0;
        for (const project of projects) {
          const existing = await transaction.environment.findUnique({
            where: { projectId_name: { projectId: project.id, name } },
            select: { id: true },
          });
          if (existing) continue;
          await transaction.environment.create({
            data: { projectId: project.id, name, label, position, isProtected },
          });
          createdCount += 1;
        }

        await this.audit.record(transaction, {
          actorUserId: actor.id,
          action: 'WORKSPACE_ENVIRONMENT_CREATED',
          resourceType: 'WorkspaceEnvironment',
          resourceId: template.id,
          metadata: {
            workspaceId,
            name,
            label,
            projectCount: projects.length,
            createdCount,
          },
        });

        return { template, projectCount: projects.length, createdCount };
      });
    } catch (error: unknown) {
      if (this.isUniqueError(error)) {
        throw new ConflictException('Environment already exists in this workspace');
      }
      throw error;
    }
  }

  async update(workspaceId: string, dto: UpdateWorkspaceDto, actor: Express.User) {
    const current = await this.getById(workspaceId);
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const workspace = await transaction.workspace.update({
          where: { id: workspaceId },
          data: {
            name: dto.name.trim(),
            slug: dto.slug.trim().toLowerCase(),
            description: dto.description?.trim() || null,
          },
        });
        await this.audit.record(transaction, {
          actorUserId: actor.id,
          action: 'WORKSPACE_UPDATED',
          resourceType: 'Workspace',
          resourceId: workspaceId,
          metadata: {
            previousName: current.name,
            previousSlug: current.slug,
            name: workspace.name,
            slug: workspace.slug,
          },
        });
        return workspace;
      });
    } catch (error: unknown) {
      if (this.isUniqueError(error)) throw new ConflictException('Workspace slug already exists');
      throw error;
    }
  }

  async remove(workspaceId: string, actor: Express.User): Promise<void> {
    const workspace = await this.getById(workspaceId);
    const projects = await this.prisma.project.findMany({
      where: { workspaceId },
      select: {
        id: true,
        name: true,
        slug: true,
        environments: { select: { _count: { select: { variables: true, microservices: true } } } },
      },
    });

    await this.prisma.$transaction(async (transaction) => {
      await this.audit.record(transaction, {
        actorUserId: actor.id,
        action: 'WORKSPACE_DELETED',
        resourceType: 'Workspace',
        resourceId: workspaceId,
        metadata: {
          name: workspace.name,
          slug: workspace.slug,
          projectCount: projects.length,
          projects: projects.map((project) => ({
            id: project.id,
            name: project.name,
            slug: project.slug,
            environments: project.environments.length,
            variables: project.environments.reduce((total, environment) => total + environment._count.variables, 0),
            microservices: project.environments.reduce((total, environment) => total + environment._count.microservices, 0),
          })),
        },
      });
      await transaction.project.deleteMany({ where: { workspaceId } });
      await transaction.workspace.delete({ where: { id: workspaceId } });
    });
  }

  private async getById(workspaceId: string) {
    const workspace = await this.prisma.workspace.findUnique({ where: { id: workspaceId } });
    if (!workspace) throw new NotFoundException('Workspace not found');
    return workspace;
  }

  private isUniqueError(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
  }
}
