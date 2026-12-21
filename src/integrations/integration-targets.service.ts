import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface TargetInput {
  scopeType: string;
  projectId?: string;
  environmentId?: string;
  config?: unknown;
}

/**
 * Destinos de integración (GLOBAL/PROJECT/ENVIRONMENT) y resolución de la
 * configuración efectiva con prioridad entorno > proyecto > global.
 */
@Injectable()
export class IntegrationTargetsService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertIntegrationExists(integrationId: string): Promise<void> {
    const integration = await this.prisma.integrationConfig.findUnique({
      where: { id: integrationId },
      select: { id: true },
    });
    if (!integration) throw new NotFoundException('Integración no encontrada');
  }

  async listTargets(integrationId: string) {
    await this.assertIntegrationExists(integrationId);
    return this.prisma.integrationTarget.findMany({
      where: { integrationId },
      include: {
        project: { select: { id: true, name: true, slug: true } },
        environment: { select: { id: true, name: true, label: true } },
      },
      orderBy: [{ scopeType: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async listProjectsWithEnvironments() {
    return this.prisma.project.findMany({
      select: {
        id: true,
        name: true,
        slug: true,
        workspace: { select: { name: true } },
        environments: {
          select: { id: true, name: true, label: true, position: true },
          orderBy: [{ position: 'asc' }, { name: 'asc' }],
        },
      },
      orderBy: { name: 'asc' },
    });
  }

  async createTarget(integrationId: string, input: TargetInput) {
    await this.assertIntegrationExists(integrationId);
    const scopeType = input.scopeType as 'GLOBAL' | 'PROJECT' | 'ENVIRONMENT';
    if (!['GLOBAL', 'PROJECT', 'ENVIRONMENT'].includes(scopeType)) {
      throw new BadRequestException('scopeType debe ser GLOBAL, PROJECT o ENVIRONMENT');
    }
    let projectId: string | null = null;
    let environmentId: string | null = null;
    let scopeKey: string;

    if (scopeType === 'GLOBAL') {
      scopeKey = 'GLOBAL';
    } else if (scopeType === 'PROJECT') {
      if (!input.projectId) throw new BadRequestException('Selecciona un proyecto para el destino');
      const project = await this.prisma.project.findUnique({ where: { id: input.projectId }, select: { id: true } });
      if (!project) throw new NotFoundException('Project not found');
      projectId = project.id;
      scopeKey = `project:${project.id}`;
    } else {
      if (!input.environmentId) throw new BadRequestException('Selecciona un ambiente para el destino');
      const environment = await this.prisma.environment.findUnique({
        where: { id: input.environmentId },
        select: { id: true, projectId: true },
      });
      if (!environment) throw new NotFoundException('Environment not found');
      projectId = environment.projectId;
      environmentId = environment.id;
      scopeKey = `environment:${environment.id}`;
    }

    const targetConfig =
      input.config === undefined || input.config === null
        ? undefined
        : typeof input.config === 'object'
          ? (input.config as Prisma.InputJsonValue)
          : (JSON.parse(String(input.config)) as Prisma.InputJsonValue);

    return this.prisma.integrationTarget.upsert({
      where: { integrationId_scopeKey: { integrationId, scopeKey } },
      create: { integrationId, scopeType, scopeKey, projectId, environmentId, config: targetConfig },
      update: { config: targetConfig, isActive: true, projectId, environmentId },
    });
  }

  async deleteTarget(integrationId: string, targetId: string): Promise<void> {
    const target = await this.prisma.integrationTarget.findFirst({ where: { id: targetId, integrationId } });
    if (!target) throw new NotFoundException('Destino no encontrado');
    await this.prisma.integrationTarget.delete({ where: { id: targetId } });
  }

  async targetConfig(integrationId: string, projectId: string, environmentId: string): Promise<Record<string, unknown>> {
    const target =
      (await this.prisma.integrationTarget.findFirst({
        where: { integrationId, scopeType: 'ENVIRONMENT', environmentId, isActive: true },
        orderBy: { createdAt: 'asc' },
      })) ??
      (await this.prisma.integrationTarget.findFirst({
        where: { integrationId, scopeType: 'PROJECT', projectId, isActive: true },
        orderBy: { createdAt: 'asc' },
      })) ??
      (await this.prisma.integrationTarget.findFirst({
        where: { integrationId, scopeType: 'GLOBAL', isActive: true },
        orderBy: { createdAt: 'asc' },
      }));
    return (target?.config as Record<string, unknown> | null) ?? {};
  }

}
