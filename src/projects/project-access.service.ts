import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ProjectRole, UserRole } from '../prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { permissionsFor, ProjectPermission } from './project-permissions';

@Injectable()
export class ProjectAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async canAccess(user: Express.User, projectId: string): Promise<boolean> {
    if (user.role === UserRole.ADMIN || user.role === UserRole.EDITOR) return true;
    const membership = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: user.id } },
      select: { projectId: true },
    });
    return Boolean(membership);
  }

  async assertAccess(user: Express.User, projectId: string): Promise<void> {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
    if (!project) throw new NotFoundException('Project not found');
    if (!(await this.canAccess(user, projectId))) throw new ForbiddenException('Project access denied');
  }

  async getMemberRole(user: Express.User, projectId: string): Promise<ProjectRole | null> {
    if (user.role === UserRole.ADMIN) return null;
    const membership = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: user.id } },
      select: { role: true },
    });
    return membership?.role ?? null;
  }

  async getPermissions(user: Express.User, projectId: string): Promise<Set<ProjectPermission>> {
    const memberRole = await this.getMemberRole(user, projectId);
    return permissionsFor(user, memberRole);
  }

  async hasPermissions(user: Express.User, projectId: string, required: ProjectPermission[]): Promise<boolean> {
    const permissions = await this.getPermissions(user, projectId);
    return required.every((permission) => permissions.has(permission));
  }

  async assertPermissions(user: Express.User, projectId: string, required: ProjectPermission[]): Promise<void> {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
    if (!project) throw new NotFoundException('Project not found');
    const permissions = await this.getPermissions(user, projectId);
    const missing = required.filter((permission) => !permissions.has(permission));
    if (missing.length) throw new ForbiddenException(`Project permission denied: ${missing.join(', ')}`);
  }
}
