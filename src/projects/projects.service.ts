import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ProjectRole } from '../prisma/client';
import { AuditService } from '../audit/audit.service';
import { DEFAULT_ENVIRONMENTS } from '../environments/environment-defaults';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProjectDto, UpdateProjectDto } from './dto/project.dto';

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listForUser(_user: Express.User) {
    return this.prisma.project.findMany({
      include: {
        workspace: { select: { id: true, name: true, slug: true } },
        environments: {
          include: { _count: { select: { variables: true } } },
          orderBy: [{ position: 'asc' }, { name: 'asc' }],
        },
      },
      orderBy: [{ workspace: { name: 'asc' } }, { name: 'asc' }],
    });
  }

  async getForUser(_user: Express.User, projectId: string) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId },
      include: {
        workspace: { select: { id: true, name: true, slug: true } },
        environments: {
          include: { _count: { select: { variables: true, microservices: true } } },
          orderBy: [{ position: 'asc' }, { name: 'asc' }],
        },
        members: { include: { user: { select: { id: true, email: true, role: true } } } },
      },
    });
    if (!project) throw new NotFoundException('Project not found');
    return project;
  }

  async create(dto: CreateProjectDto, ownerId: string) {
    const environments = await this.workspaceEnvironments(dto.workspaceId);
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const project = await transaction.project.create({
          data: {
            workspaceId: dto.workspaceId,
            name: dto.name.trim(),
            slug: dto.slug.trim().toLowerCase(),
            description: dto.description?.trim() || null,
            members: { create: { userId: ownerId, role: ProjectRole.PROJECT_ADMIN } },
            environments: {
              create: environments.map(({ name, label, position, isProtected }) => ({ name, label, position, isProtected })),
            },
          },
          include: {
            workspace: true,
            environments: { orderBy: [{ position: 'asc' }, { name: 'asc' }] },
          },
        });
        return project;
      });
    } catch (error: unknown) {
      if (this.isUniqueError(error)) throw new ConflictException('Project slug already exists');
      throw error;
    }
  }

  async update(projectId: string, dto: UpdateProjectDto, actor: Express.User) {
    const current = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!current) throw new NotFoundException('Project not found');
    const workspaceEnvironments = await this.workspaceEnvironments(dto.workspaceId);
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const project = await transaction.project.update({
          where: { id: projectId },
          data: {
            workspaceId: dto.workspaceId,
            name: dto.name.trim(),
            slug: dto.slug.trim().toLowerCase(),
            description: dto.description?.trim() || null,
          },
          include: { workspace: true },
        });

        if (current.workspaceId !== dto.workspaceId) {
          const existing = await transaction.environment.findMany({
            where: { projectId },
            select: { name: true },
          });
          const existingNames = new Set(existing.map((environment) => environment.name));
          const missing = workspaceEnvironments.filter((environment) => !existingNames.has(environment.name));
          if (missing.length) {
            await transaction.environment.createMany({
              data: missing.map(({ name, label, position, isProtected }) => ({ projectId, name, label, position, isProtected })),
            });
          }
        }

        await this.audit.record(transaction, {
          actorUserId: actor.id,
          projectId,
          action: 'PROJECT_UPDATED',
          resourceType: 'Project',
          resourceId: projectId,
          metadata: {
            previousWorkspaceId: current.workspaceId,
            workspaceId: project.workspaceId,
            previousName: current.name,
            previousSlug: current.slug,
            name: project.name,
            slug: project.slug,
          },
        });
        return project;
      });
    } catch (error: unknown) {
      if (this.isUniqueError(error)) throw new ConflictException('Project slug already exists');
      throw error;
    }
  }

  async remove(projectId: string, actor: Express.User): Promise<{ workspaceId: string | null }> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        environments: { include: { _count: { select: { variables: true, microservices: true } } } },
        _count: { select: { members: true, tags: true, changeRequests: true } },
      },
    });
    if (!project) throw new NotFoundException('Project not found');

    await this.prisma.$transaction(async (transaction) => {
      await this.audit.record(transaction, {
        actorUserId: actor.id,
        projectId,
        action: 'PROJECT_DELETED',
        resourceType: 'Project',
        resourceId: projectId,
        metadata: {
          name: project.name,
          slug: project.slug,
          workspaceId: project.workspaceId,
          environments: project.environments.map((environment) => environment.name),
          variables: project.environments.reduce((total, environment) => total + environment._count.variables, 0),
          microservices: project.environments.reduce((total, environment) => total + environment._count.microservices, 0),
          members: project._count.members,
          tags: project._count.tags,
          changeRequests: project._count.changeRequests,
        },
      });
      await transaction.project.delete({ where: { id: projectId } });
    });

    return { workspaceId: project.workspaceId };
  }

  private async workspaceEnvironments(workspaceId: string): Promise<Array<{ name: string; label: string; position: number; isProtected: boolean }>> {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        id: true,
        environmentTemplates: {
          select: { name: true, label: true, position: true, isProtected: true },
          orderBy: [{ position: 'asc' }, { name: 'asc' }],
        },
      },
    });
    if (!workspace) throw new NotFoundException('Workspace not found');
    if (workspace.environmentTemplates.length) return workspace.environmentTemplates;
    return DEFAULT_ENVIRONMENTS.map(({ name, label, position, isProtected }) => ({ name, label, position, isProtected }));
  }

  async listMembers(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: { members: { include: { user: { select: { id: true, email: true, role: true, isActive: true } } } } },
    });
    if (!project) throw new NotFoundException('Project not found');
    return project.members;
  }

  async addMember(projectId: string, email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    if (!user) throw new NotFoundException('User not found');
    try {
      await this.prisma.projectMember.create({ data: { projectId, userId: user.id, role: ProjectRole.VIEWER } });
    } catch (error: unknown) {
      if (this.isUniqueError(error)) throw new ConflictException('User is already assigned to this project');
      throw error;
    }
  }

  async updateMemberRole(projectId: string, memberUserId: string, role: ProjectRole, actor: Express.User): Promise<void> {
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: memberUserId } },
    });
    if (!member) throw new NotFoundException('Project member not found');
    if (member.role === role) return;
    if (member.role === ProjectRole.PROJECT_ADMIN && role !== ProjectRole.PROJECT_ADMIN) {
      await this.assertNotLastAdmin(projectId, memberUserId);
    }
    await this.prisma.$transaction(async (transaction) => {
      await transaction.projectMember.update({
        where: { projectId_userId: { projectId, userId: memberUserId } },
        data: { role },
      });
      await this.audit.record(transaction, {
        actorUserId: actor.id,
        projectId,
        action: 'MEMBER_ROLE_UPDATED',
        resourceType: 'ProjectMember',
        resourceId: memberUserId,
        metadata: { userId: memberUserId, previousRole: member.role, role },
      });
    });
  }

  async removeMember(projectId: string, memberUserId: string, actor: Express.User): Promise<void> {
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: memberUserId } },
      include: { user: { select: { email: true } } },
    });
    if (!member) throw new NotFoundException('Project member not found');
    if (member.role === ProjectRole.PROJECT_ADMIN) await this.assertNotLastAdmin(projectId, memberUserId);
    await this.prisma.$transaction(async (transaction) => {
      await transaction.projectMember.delete({
        where: { projectId_userId: { projectId, userId: memberUserId } },
      });
      await this.audit.record(transaction, {
        actorUserId: actor.id,
        projectId,
        action: 'MEMBER_REMOVED',
        resourceType: 'ProjectMember',
        resourceId: memberUserId,
        metadata: { userId: memberUserId, role: member.role, email: member.user.email },
      });
    });
  }

  private async assertNotLastAdmin(projectId: string, memberUserId: string): Promise<void> {
    const admins = await this.prisma.projectMember.count({
      where: { projectId, role: ProjectRole.PROJECT_ADMIN, userId: { not: memberUserId } },
    });
    if (!admins) throw new BadRequestException('Project must keep at least one PROJECT_ADMIN member');
  }

  private isUniqueError(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
  }
}
