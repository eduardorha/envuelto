import { ChangeItemAction, ChangeOperationType, ChangeType, Prisma } from '../prisma/client';
import type { ProjectPermission } from '../projects/project-permissions';

export interface ChangeRequestItemInput {
  action: ChangeItemAction;
  key: string;
  variableId?: string | null;
  encryptedValue?: string | null;
  sourceEnvironmentId?: string | null;
  metadata?: Prisma.InputJsonValue;
}

export interface SubmitChangeInput {
  projectId: string;
  environmentId: string;
  actor: Express.User;
  operationType: ChangeOperationType;
  changeType: ChangeType;
  executionPermission: ProjectPermission;
  items: ChangeRequestItemInput[];
  summary?: Record<string, unknown>;
  comment?: string;
}

export interface SubmitChangeResult {
  requestId: string;
  status: string;
  applied: boolean;
  versionId?: string;
}

export interface EnvironmentChangePolicyValue {
  requireApproval: boolean;
  allowAdminSelfApproval: boolean;
}
