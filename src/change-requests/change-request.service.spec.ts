import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { CanonicalValuesService } from '../catalog/canonical-values.service';
import { CryptoService } from '../security/crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { VersionsService } from '../versions/versions.service';
import { ChangeRequestApplyService } from './change-request-apply.service';
import { ChangeRequestService } from './change-request.service';
import { EnvironmentPolicyService } from './environment-policy.service';

const projectId = 'project-1';
const environmentId = 'environment-1';
const EMPTY_FINGERPRINT = createHash('sha256').update('').digest('hex');
const actor = (role: 'ADMIN' | 'EDITOR', id = 'user-1') => ({ id, email: `${id}@example.com`, role, isActive: true });
const approvedRequest = (overrides: Record<string, unknown> = {}) => ({
  id: 'cr-1',
  projectId,
  environmentId,
  requestedById: 'user-1',
  approvedById: 'approver-1',
  operationType: 'UPDATE',
  status: 'APPROVED',
  summary: { environmentFingerprint: EMPTY_FINGERPRINT },
  rejectionReason: null,
  createdAt: new Date(),
  approvedAt: new Date(),
  rejectedAt: null,
  appliedAt: null,
  expiresAt: new Date(Date.now() + 60_000),
  items: [{ id: 'item-1', changeRequestId: 'cr-1', action: 'UPDATE', key: 'API_KEY', encryptedValue: 'cipher', variableId: 'var-1', sourceEnvironmentId: null, metadata: null }],
  ...overrides,
});

function createFixture(options: {
  requireApproval?: boolean;
  allowAdminSelfApproval?: boolean;
  accessDenied?: boolean;
  productionEnvironment?: boolean;
} = {}) {
  const client: Record<string, any> = {
    environment: {
      findUnique: jest.fn().mockResolvedValue({
        name: options.productionEnvironment ? 'production' : 'develop',
        label: options.productionEnvironment ? 'Production' : 'Develop',
        isProtected: options.productionEnvironment ?? false,
      }),
      findFirst: jest.fn().mockResolvedValue({
        name: options.productionEnvironment ? 'production' : 'develop',
        label: options.productionEnvironment ? 'Production' : 'Develop',
        isProtected: options.productionEnvironment ?? false,
      }),
    },
    environmentVersion: {
      findFirst: jest.fn(),
    },
    changeRequest: {
      create: jest.fn(async ({ data }: { data: Record<string, any> }) => ({
        id: 'cr-1',
        ...data,
        items: (data.items?.create ?? []).map((item: Record<string, unknown>, index: number) => ({ id: `item-${index}`, changeRequestId: 'cr-1', ...item })),
      })),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn().mockResolvedValue(undefined),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    environmentVariable: {
      findMany: jest.fn().mockResolvedValue([]),
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue(undefined),
      deleteMany: jest.fn().mockResolvedValue(undefined),
    },
    environmentVariableValue: {
      deleteMany: jest.fn().mockResolvedValue(undefined),
    },
    envImport: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    envImportEntry: {
      deleteMany: jest.fn().mockResolvedValue(undefined),
    },
  };
  client.$transaction = jest.fn(async (callback: (transaction: unknown) => Promise<unknown>) => callback(client));
  const crypto = {
    decrypt: jest.fn().mockReturnValue('plain-value'),
    fingerprint: jest.fn().mockReturnValue('fp-value'),
  };
  const canonical = { upsert: jest.fn().mockResolvedValue(undefined), upsertMany: jest.fn().mockResolvedValue(undefined) };
  const versions = { createSnapshot: jest.fn().mockResolvedValue({ id: 'version-1' }) };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const access = {
    assertPermissions: options.accessDenied
      ? jest.fn().mockRejectedValue(new ForbiddenException('Project permission denied'))
      : jest.fn().mockResolvedValue(undefined),
  };
  const policy = {
    get: jest.fn().mockResolvedValue({
      requireApproval: options.requireApproval ?? false,
      allowAdminSelfApproval: options.allowAdminSelfApproval ?? true,
    }),
    upsert: jest.fn(),
  };
  const applicator = new ChangeRequestApplyService(
    crypto as unknown as CryptoService,
    canonical as unknown as CanonicalValuesService,
    versions as unknown as VersionsService,
    audit as unknown as AuditService,
  );
  const service = new ChangeRequestService(
    client as unknown as PrismaService,
    audit as unknown as AuditService,
    access as unknown as ProjectAccessService,
    policy as unknown as EnvironmentPolicyService,
    applicator,
  );
  return { service, client, crypto, canonical, versions, audit, access, policy, applicator };
}

const submitInput = (role: 'ADMIN' | 'EDITOR' = 'EDITOR', id = 'user-1') => ({
  projectId,
  environmentId,
  actor: actor(role, id),
  operationType: 'UPDATE' as const,
  changeType: 'UPDATE' as const,
  executionPermission: 'WRITE_VARIABLES' as const,
  items: [{ action: 'UPDATE' as const, key: 'API_KEY', encryptedValue: 'cipher' }],
  summary: { key: 'API_KEY' },
});

describe('ChangeRequestService', () => {
  describe('submit', () => {
    it('applies immediately when the environment does not require approval', async () => {
      const fixture = createFixture({ requireApproval: false });

      const result = await fixture.service.submit(submitInput());

      expect(result).toEqual({ requestId: 'cr-1', status: 'APPLIED', applied: true, versionId: 'version-1' });
      expect(fixture.client.environmentVariable.createMany).toHaveBeenCalledWith({
        data: [{ environmentId, key: 'API_KEY', encryptedValue: 'cipher', valueFingerprint: 'fp-value' }],
      });
      expect(fixture.canonical.upsertMany).toHaveBeenCalledWith(
        expect.anything(),
        environmentId,
        [{ key: 'API_KEY', encryptedValue: 'cipher', fingerprint: 'fp-value' }],
      );
      expect(fixture.versions.createSnapshot).toHaveBeenCalledWith(
        expect.anything(), projectId, environmentId, 'user-1', 'UPDATE', ['API_KEY'], undefined,
      );
      expect(fixture.client.changeRequest.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status: 'APPLIED' }),
      }));
    });

    it('creates a pending request without applying when approval is required', async () => {
      const fixture = createFixture({ requireApproval: true });

      const result = await fixture.service.submit(submitInput());

      expect(result).toEqual({ requestId: 'cr-1', status: 'PENDING_APPROVAL', applied: false });
      expect(fixture.client.environmentVariable.createMany).not.toHaveBeenCalled();
      expect(fixture.versions.createSnapshot).not.toHaveBeenCalled();
    });

    it('rejects an empty change set', async () => {
      const fixture = createFixture();

      await expect(fixture.service.submit({ ...submitInput(), items: [] })).rejects.toBeInstanceOf(BadRequestException);
      expect(fixture.client.changeRequest.create).not.toHaveBeenCalled();
    });

    it('enforces the execution permission before creating anything', async () => {
      const fixture = createFixture({ accessDenied: true });

      await expect(fixture.service.submit(submitInput())).rejects.toBeInstanceOf(ForbiddenException);
      expect(fixture.client.changeRequest.create).not.toHaveBeenCalled();
    });
  });

  describe('approve', () => {
    it('blocks an editor from approving changes in production', async () => {
      const fixture = createFixture({ productionEnvironment: true });
      fixture.client.changeRequest.findFirst.mockResolvedValue({
        ...approvedRequest(),
        status: 'PENDING_APPROVAL',
        requestedById: 'requester-1',
        approvedById: null,
      });

      await expect(
        fixture.service.approve(projectId, 'cr-1', actor('EDITOR', 'approver-1')),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(fixture.client.changeRequest.update).not.toHaveBeenCalled();
    });

    it('lets another approver approve and apply the request', async () => {
      const fixture = createFixture();
      const request = approvedRequest({ status: 'PENDING_APPROVAL', approvedById: null, approvedAt: null });
      fixture.client.changeRequest.findFirst.mockResolvedValue(request);
      fixture.client.changeRequest.findUnique.mockResolvedValue(request);

      const result = await fixture.service.approve(projectId, 'cr-1', actor('EDITOR', 'approver-1'));

      expect(result.applied).toBe(true);
      expect(fixture.client.changeRequest.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status: 'APPROVED', approvedById: 'approver-1' }),
      }));
      expect(fixture.versions.createSnapshot).toHaveBeenCalled();
    });

    it('forbids a standard user from approving their own request', async () => {
      const fixture = createFixture();
      const request = approvedRequest({ status: 'PENDING_APPROVAL', requestedById: 'user-1' });
      fixture.client.changeRequest.findFirst.mockResolvedValue(request);

      await expect(fixture.service.approve(projectId, 'cr-1', actor('EDITOR', 'user-1'))).rejects.toBeInstanceOf(ForbiddenException);
      expect(fixture.client.changeRequest.update).not.toHaveBeenCalled();
    });

    it('lets an admin self-approve when the policy allows it', async () => {
      const fixture = createFixture({ allowAdminSelfApproval: true });
      const request = approvedRequest({ status: 'PENDING_APPROVAL', requestedById: 'admin-1' });
      fixture.client.changeRequest.findFirst.mockResolvedValue(request);
      fixture.client.changeRequest.findUnique.mockResolvedValue(request);

      const result = await fixture.service.approve(projectId, 'cr-1', actor('ADMIN', 'admin-1'));

      expect(result.applied).toBe(true);
    });

    it('forbids admin self-approval when the policy disables it', async () => {
      const fixture = createFixture({ allowAdminSelfApproval: false });
      const request = approvedRequest({ status: 'PENDING_APPROVAL', requestedById: 'admin-1' });
      fixture.client.changeRequest.findFirst.mockResolvedValue(request);

      await expect(fixture.service.approve(projectId, 'cr-1', actor('ADMIN', 'admin-1'))).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('reject', () => {
    it('rejects a pending request without requiring a comment', async () => {
      const fixture = createFixture();
      fixture.client.changeRequest.findFirst.mockResolvedValue(approvedRequest({ status: 'PENDING_APPROVAL' }));

      await fixture.service.reject(projectId, 'cr-1', actor('EDITOR', 'approver-1'));

      expect(fixture.client.changeRequest.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status: 'REJECTED', rejectionReason: null }),
      }));
      expect(fixture.client.environmentVariable.createMany).not.toHaveBeenCalled();
    });
  });

  describe('apply', () => {
    it('applies an approved request', async () => {
      const fixture = createFixture();
      const request = approvedRequest();
      fixture.client.changeRequest.findFirst.mockResolvedValue(request);
      fixture.client.changeRequest.findUnique.mockResolvedValue(request);

      const result = await fixture.service.apply(projectId, 'cr-1', actor('EDITOR', 'approver-1'));

      expect(result).toEqual({ requestId: 'cr-1', status: 'APPLIED', applied: true, versionId: 'version-1' });
      expect(fixture.versions.createSnapshot).toHaveBeenCalled();
    });

    it('is idempotent when the request is already applied', async () => {
      const fixture = createFixture();
      fixture.client.changeRequest.findFirst.mockResolvedValue(
        approvedRequest({ status: 'APPLIED', summary: { environmentFingerprint: 'fp-1', versionId: 'version-9' } }),
      );

      const result = await fixture.service.apply(projectId, 'cr-1', actor('EDITOR', 'approver-1'));

      expect(result.versionId).toBe('version-9');
      expect(fixture.versions.createSnapshot).not.toHaveBeenCalled();
      expect(fixture.client.$transaction).not.toHaveBeenCalled();
    });

    it('refuses to apply a request that is not approved', async () => {
      const fixture = createFixture();
      fixture.client.changeRequest.findFirst.mockResolvedValue(approvedRequest({ status: 'PENDING_APPROVAL' }));

      await expect(fixture.service.apply(projectId, 'cr-1', actor('EDITOR', 'approver-1'))).rejects.toBeInstanceOf(BadRequestException);
    });

    it('detects concurrent environment changes and does not apply', async () => {
      const fixture = createFixture();
      const request = approvedRequest({ summary: { environmentFingerprint: 'stale-fingerprint' } });
      fixture.client.changeRequest.findFirst.mockResolvedValue(request);
      fixture.client.changeRequest.findUnique.mockResolvedValue(request);

      await expect(fixture.service.apply(projectId, 'cr-1', actor('EDITOR', 'approver-1'))).rejects.toBeInstanceOf(ConflictException);
      expect(fixture.client.environmentVariable.createMany).not.toHaveBeenCalled();
    });

    it('rolls back the approval when the concurrent change is detected during approve', async () => {
      const fixture = createFixture();
      const request = approvedRequest({
        status: 'PENDING_APPROVAL',
        requestedById: 'requester-1',
        summary: { environmentFingerprint: 'stale-fingerprint' },
      });
      fixture.client.changeRequest.findFirst.mockResolvedValue(request);
      fixture.client.changeRequest.findUnique.mockResolvedValue(request);

      await expect(fixture.service.approve(projectId, 'cr-1', actor('EDITOR', 'approver-1'))).rejects.toBeInstanceOf(ConflictException);
      expect(fixture.client.environmentVariable.createMany).not.toHaveBeenCalled();
    });
  });

  describe('expire', () => {
    it('marks expired pending requests and their imports', async () => {
      const fixture = createFixture();
      fixture.client.changeRequest.findMany.mockResolvedValue([
        {
          id: 'cr-1',
          requestedById: 'user-1',
          projectId,
          environmentId,
          operationType: 'IMPORT',
          summary: { importId: 'import-1' },
        },
      ]);

      const count = await fixture.service.expire();

      expect(count).toBe(1);
      expect(fixture.client.changeRequest.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['cr-1'] } },
        data: { status: 'EXPIRED' },
      });
      expect(fixture.client.envImport.updateMany).toHaveBeenCalledWith({
        where: { id: 'import-1', status: 'PENDING' },
        data: { status: 'EXPIRED' },
      });
    });
  });

  describe('restoreFromVersion', () => {
    it('blocks editors from restoring versions in protected environments', async () => {
      const fixture = createFixture({ productionEnvironment: true });

      await expect(
        fixture.service.restoreFromVersion(projectId, environmentId, 'version-1', actor('EDITOR')),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(fixture.client.changeRequest.create).not.toHaveBeenCalled();
    });

    it('submits deletes for missing keys and updates for stored ones', async () => {
      const fixture = createFixture();
      fixture.client.environmentVersion.findFirst.mockResolvedValue({
        id: 'version-1',
        versionNumber: 3,
        items: [
          { key: 'KEEP', encryptedValue: 'cipher-keep' },
          { key: 'RESTORED', encryptedValue: 'cipher-restored' },
        ],
      });
      fixture.client.environmentVariable.findMany
        .mockResolvedValueOnce([{ key: 'KEEP' }, { key: 'REMOVED' }])
        .mockResolvedValueOnce([]);

      const result = await fixture.service.restoreFromVersion(
        projectId,
        environmentId,
        'version-1',
        actor('ADMIN'),
      );

      expect(result.applied).toBe(true);
      expect(fixture.client.changeRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            items: {
              create: [
                expect.objectContaining({ action: 'DELETE', key: 'REMOVED' }),
                expect.objectContaining({ action: 'UPDATE', key: 'KEEP', encryptedValue: 'cipher-keep' }),
                expect.objectContaining({ action: 'UPDATE', key: 'RESTORED', encryptedValue: 'cipher-restored' }),
              ],
            },
          }),
        }),
      );
      expect(fixture.client.environmentVariable.deleteMany).toHaveBeenCalledWith({
        where: { environmentId, key: { in: ['REMOVED'] } },
      });
    });

    it('rejects when the version does not exist', async () => {
      const fixture = createFixture();
      fixture.client.environmentVersion.findFirst.mockResolvedValue(null);

      await expect(
        fixture.service.restoreFromVersion(projectId, environmentId, 'missing', actor('ADMIN')),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
