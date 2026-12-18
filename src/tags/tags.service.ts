import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { UserRole } from '../prisma/client';
import { isProductionEnvironmentRecord } from '../common/production-environment.helper';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { ProjectPermissions } from '../projects/project-permissions';
import { CreateTagDto, UpdateTagDto } from './dto/tag.dto';

@Injectable()
export class TagsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly access: ProjectAccessService,
  ) {}

  async list(projectId: string) {
    return this.prisma.projectTag.findMany({
      where: { projectId },
      include: { _count: { select: { variables: true } } },
      orderBy: { name: 'asc' },
    });
  }

  async create(projectId: string, actor: Express.User, dto: CreateTagDto) {
    await this.access.assertPermissions(actor, projectId, [ProjectPermissions.MANAGE_TAGS]);
    const name = dto.name.trim();
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const tag = await transaction.projectTag.create({
          data: { projectId, name, color: dto.color ?? null, createdById: actor.id },
        });
        await this.audit.record(transaction, {
          actorUserId: actor.id,
          projectId,
          action: 'TAG_CREATED',
          resourceType: 'ProjectTag',
          resourceId: tag.id,
          metadata: { name, color: tag.color },
        });
        return tag;
      });
    } catch (error: unknown) {
      if (this.isUniqueError(error)) throw new ConflictException('A tag with that name already exists in this project');
      throw error;
    }
  }

  async update(projectId: string, tagId: string, actor: Express.User, dto: UpdateTagDto) {
    await this.access.assertPermissions(actor, projectId, [ProjectPermissions.MANAGE_TAGS]);
    const tag = await this.prisma.projectTag.findFirst({ where: { id: tagId, projectId } });
    if (!tag) throw new NotFoundException('Tag not found');
    const name = dto.name?.trim() ?? tag.name;
    const color = dto.color ?? tag.color;
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const updated = await transaction.projectTag.update({
          where: { id: tagId },
          data: { name, color },
        });
        await this.audit.record(transaction, {
          actorUserId: actor.id,
          projectId,
          action: 'TAG_UPDATED',
          resourceType: 'ProjectTag',
          resourceId: tagId,
          metadata: { previousName: tag.name, name, previousColor: tag.color, color },
        });
        return updated;
      });
    } catch (error: unknown) {
      if (this.isUniqueError(error)) throw new ConflictException('A tag with that name already exists in this project');
      throw error;
    }
  }

  async remove(projectId: string, tagId: string, actor: Express.User): Promise<void> {
    await this.access.assertPermissions(actor, projectId, [ProjectPermissions.MANAGE_TAGS]);
    const tag = await this.prisma.projectTag.findFirst({ where: { id: tagId, projectId } });
    if (!tag) throw new NotFoundException('Tag not found');
    await this.prisma.$transaction(async (transaction) => {
      await transaction.projectTag.delete({ where: { id: tagId } });
      await this.audit.record(transaction, {
        actorUserId: actor.id,
        projectId,
        action: 'TAG_DELETED',
        resourceType: 'ProjectTag',
        resourceId: tagId,
        metadata: { name: tag.name },
      });
    });
  }

  async assignToVariable(projectId: string, environmentId: string, variableId: string, tagId: string, actor: Express.User): Promise<void> {
    await this.access.assertPermissions(actor, projectId, [ProjectPermissions.MANAGE_TAGS]);
    const [tag, variable] = await Promise.all([
      this.prisma.projectTag.findFirst({ where: { id: tagId, projectId }, select: { id: true, name: true } }),
      this.prisma.environmentVariable.findFirst({
        where: { id: variableId, environmentId, environment: { projectId } },
        select: { id: true, key: true, environment: { select: { name: true, label: true, isProtected: true } } },
      }),
    ]);
    if (!tag) throw new NotFoundException('Tag not found');
    if (!variable) throw new NotFoundException('Variable not found');
    if (actor.role === UserRole.EDITOR && isProductionEnvironmentRecord(variable.environment)) {
      throw new ForbiddenException('Editors cannot modify tags on production environment variables');
    }
    try {
      await this.prisma.$transaction(async (transaction) => {
        await transaction.environmentVariableTag.create({
          data: { variableId, tagId, createdById: actor.id },
        });
        await this.audit.record(transaction, {
          actorUserId: actor.id,
          projectId,
          environmentId,
          action: 'VARIABLE_TAG_ASSIGNED',
          resourceType: 'EnvironmentVariable',
          resourceId: variableId,
          metadata: { key: variable.key, tagId, tagName: tag.name },
        });
      });
    } catch (error: unknown) {
      if (this.isUniqueError(error)) throw new ConflictException('The variable already has this tag');
      throw error;
    }
  }

  async unassignFromVariable(projectId: string, environmentId: string, variableId: string, tagId: string, actor: Express.User): Promise<void> {
    await this.access.assertPermissions(actor, projectId, [ProjectPermissions.MANAGE_TAGS]);
    const variable = await this.prisma.environmentVariable.findFirst({
      where: { id: variableId, environmentId, environment: { projectId } },
      select: { id: true, key: true, environment: { select: { name: true, label: true, isProtected: true } } },
    });
    if (!variable) throw new NotFoundException('Variable not found');
    if (actor.role === UserRole.EDITOR && isProductionEnvironmentRecord(variable.environment)) {
      throw new ForbiddenException('Editors cannot modify tags on production environment variables');
    }
    const link = await this.prisma.environmentVariableTag.findUnique({
      where: { variableId_tagId: { variableId, tagId } },
    });
    if (!link) throw new NotFoundException('The variable does not have this tag');
    await this.prisma.$transaction(async (transaction) => {
      await transaction.environmentVariableTag.delete({ where: { variableId_tagId: { variableId, tagId } } });
      await this.audit.record(transaction, {
        actorUserId: actor.id,
        projectId,
        environmentId,
        action: 'VARIABLE_TAG_UNASSIGNED',
        resourceType: 'EnvironmentVariable',
        resourceId: variableId,
        metadata: { key: variable.key, tagId },
      });
    });
  }

  async assertTagInProject(projectId: string, tagId: string): Promise<{ id: string; name: string }> {
    const tag = await this.prisma.projectTag.findFirst({ where: { id: tagId, projectId }, select: { id: true, name: true } });
    if (!tag) throw new NotFoundException('Tag not found');
    return tag;
  }

  private isUniqueError(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
  }
}
