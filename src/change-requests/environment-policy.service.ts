import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EnvironmentChangePolicyValue } from './change-request.types';

export const DEFAULT_ENVIRONMENT_POLICY: EnvironmentChangePolicyValue = {
  requireApproval: false,
  allowAdminSelfApproval: true,
};

@Injectable()
export class EnvironmentPolicyService {
  constructor(private readonly prisma: PrismaService) {}

  async get(environmentId: string): Promise<EnvironmentChangePolicyValue> {
    const policy = await this.prisma.environmentChangePolicy.findUnique({
      where: { environmentId },
      select: { requireApproval: true, allowAdminSelfApproval: true },
    });
    return policy ?? { ...DEFAULT_ENVIRONMENT_POLICY };
  }

  async upsert(environmentId: string, value: EnvironmentChangePolicyValue): Promise<EnvironmentChangePolicyValue> {
    return this.prisma.environmentChangePolicy.upsert({
      where: { environmentId },
      update: { requireApproval: value.requireApproval, allowAdminSelfApproval: value.allowAdminSelfApproval },
      create: {
        environmentId,
        requireApproval: value.requireApproval,
        allowAdminSelfApproval: value.allowAdminSelfApproval,
      },
      select: { requireApproval: true, allowAdminSelfApproval: true },
    });
  }
}
