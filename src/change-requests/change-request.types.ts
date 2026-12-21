import { ChangeItemAction, ChangeOperationType, ChangeType, Prisma } from '../prisma/client';
import type { AuditDbClient } from '../audit/audit.service';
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
  /** Optional hook executed inside the same transaction that creates the request. */
  onRequestCreated?: (client: AuditDbClient, requestId: string) => Promise<void>;
}

export interface SubmitChangeResult {
  requestId: string;
  status: string;
  applied: boolean;
  versionId?: string;
}

export type RequestWithItems = Prisma.ChangeRequestGetPayload<{ include: { items: true } }>;

export interface EnvironmentChangePolicyValue {
  requireApproval: boolean;
  allowAdminSelfApproval: boolean;
}
