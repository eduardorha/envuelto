import { BadGatewayException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { IntegrationType } from '../prisma/client';
import { CryptoService } from '../security/crypto.service';
import { INTEGRATION_SECRET_MASK, IntegrationsService } from './integrations.service';
import { IntegrationTargetsService } from './integration-targets.service';

const KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

function crypto(): CryptoService {
  return new CryptoService({ getOrThrow: () => KEY } as unknown as ConfigService);
}

function service(prisma: unknown) {
  return new IntegrationsService(
    prisma as never,
    crypto(),
    { record: jest.fn().mockResolvedValue(undefined) } as never,
    { get: () => 'development' } as unknown as ConfigService,
    new IntegrationTargetsService(prisma as never),
  );
}

describe('IntegrationsService', () => {
  it('creates multiple instances of the same type and encrypts credentials', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'integration-1' });
    const instance = service({ integrationConfig: { create } });
    const config = {
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      user: 'user',
      password: 'super-secret',
      from: 'env@example.com',
    };

    await instance.create(IntegrationType.SMTP, 'SMTP A', config);
    await instance.create(IntegrationType.SMTP, 'SMTP B', config);

    expect(create).toHaveBeenCalledTimes(2);
    const encrypted = create.mock.calls[0][0].data.encryptedConfig as string;
    expect(encrypted).not.toContain('super-secret');
    expect(JSON.parse(crypto().decrypt(encrypted))).toMatchObject({ host: 'smtp.example.com' });
  });

  it('validates notification webhooks', async () => {
    const instance = service({ integrationConfig: { create: jest.fn() } });

    await expect(
      instance.create(IntegrationType.WEBHOOK, 'Hook', { url: 'not-a-url', events: ['change_request.created'] }),
    ).rejects.toThrow('URL del webhook');
  });

  it('creates targets with the correct scope key', async () => {
    const upsert = jest.fn().mockResolvedValue({ id: 'target-1' });
    const instance = service({
      integrationConfig: { findUnique: jest.fn().mockResolvedValue({ id: 'integration-1', type: 'S3', name: 'S3', isActive: true, encryptedConfig: crypto().encrypt('{}') }) },
      project: { findUnique: jest.fn().mockResolvedValue({ id: 'project-1' }) },
      integrationTarget: { upsert },
    });

    await instance.createTarget('integration-1', {
      scopeType: 'PROJECT',
      projectId: 'project-1',
      config: { prefix: 'envuelto/project' },
    });

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { integrationId_scopeKey: { integrationId: 'integration-1', scopeKey: 'project:project-1' } },
        create: expect.objectContaining({ projectId: 'project-1', scopeKey: 'project:project-1' }),
      }),
    );
  });

  it('maps S3 delivery failures to a bad gateway response and records the failed delivery', async () => {
    const setCrypto = crypto();
    const integration = {
      id: 'integration-1',
      type: IntegrationType.S3,
      name: 'S3 local',
      isActive: true,
      encryptedConfig: setCrypto.encrypt(JSON.stringify({ region: 'us-east-1', bucket: 'envuelto-env' })),
    };
    const update = jest.fn().mockResolvedValue({});
    const prisma = {
      integrationConfig: { findUnique: jest.fn().mockResolvedValue(integration) },
      environment: { findFirst: jest.fn().mockResolvedValue({ name: 'STAGING', project: {} }) },
      environmentVersion: { findFirst: jest.fn().mockResolvedValue(null) },
      deliveryRecord: { create: jest.fn().mockResolvedValue({ id: 'delivery-1' }), update },
      integrationTarget: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const instance = service(prisma);
    (instance as unknown as { deliverS3: jest.Mock }).deliverS3 = jest
      .fn()
      .mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:9000'));

    await expect(
      instance.deliver('integration-1', 'project-1', 'environment-1', 'user-1', 'KEY=value\n', 'app.staging.env'),
    ).rejects.toBeInstanceOf(BadGatewayException);

    expect(update).toHaveBeenCalledWith({
      where: { id: 'delivery-1' },
      data: { status: 'FAILED', errorMessage: 'S3 connection failed: connect ECONNREFUSED 127.0.0.1:9000' },
    });
  });

  it('sanitizes SMTP authentication errors', () => {
    const instance = service({});
    const message = (
      instance as unknown as { smtpErrorMessage: (error: unknown) => string }
    ).smtpErrorMessage({ responseCode: 530, message: 'secret detail' });

    expect(message).toContain('response 530');
    expect(message).not.toContain('secret detail');
  });

  it('masks secrets when editing an inactive integration and preserves them on update', async () => {
    const keyCrypto = crypto();
    const stored = {
      url: 'https://hooks.example.com/envuelto',
      secret: 'hmac-secret-value',
      events: ['change_request.created'],
    };
    const record = {
      id: 'integration-1',
      type: IntegrationType.WEBHOOK,
      name: 'Hook',
      description: null,
      isActive: false,
      encryptedConfig: keyCrypto.encrypt(JSON.stringify(stored)),
    };
    const update = jest.fn().mockResolvedValue({});
    const prisma = {
      integrationConfig: { findUnique: jest.fn().mockResolvedValue(record), update },
    };
    const instance = service(prisma);

    const masked = await instance.getConfigForEdit<{ secret?: string; url: string }>('integration-1');
    expect(masked.url).toBe(stored.url);
    expect(masked.secret).toBe(INTEGRATION_SECRET_MASK);
    expect(JSON.stringify(masked)).not.toContain(stored.secret);

    await instance.update('integration-1', 'Hook', {
      ...masked,
      secret: masked.secret,
    });

    const saved = JSON.parse(keyCrypto.decrypt(update.mock.calls[0][0].data.encryptedConfig));
    expect(saved.secret).toBe('hmac-secret-value');
  });

  it('rejects private or loopback webhook hosts and endpoints', async () => {
    const instance = service({ integrationConfig: { create: jest.fn() } });

    await expect(
      instance.create(IntegrationType.WEBHOOK, 'Local', { url: 'http://127.0.0.1:8080/hook', events: [] }),
    ).rejects.toThrow('pública');
    await expect(
      instance.create(IntegrationType.S3, 'Local S3', {
        region: 'us-east-1',
        bucket: 'bucket',
        endpoint: 'http://169.254.169.254',
      }),
    ).rejects.toThrow('pública');
  });

  it('purges expired OAuth states', () => {
    const instance = service({});
    const states = (
      instance as unknown as { oauthStates: Map<string, { expiresAt: number; userId: string; integrationId: string }> }
    ).oauthStates;
    states.set('expired', { userId: 'u', integrationId: 'i', expiresAt: Date.now() - 1_000 });
    states.set('valid', { userId: 'u', integrationId: 'i', expiresAt: Date.now() + 60_000 });

    expect(instance.purgeExpiredOAuthStates()).toBe(1);
    expect(states.has('expired')).toBe(false);
    expect(states.has('valid')).toBe(true);
  });

  it('validates configuration per integration type', async () => {
    const instance = service({ integrationConfig: { create: jest.fn() } });

    await expect(
      instance.create(IntegrationType.SMTP, 'SMTP', { host: 'smtp.example.com' }),
    ).rejects.toThrow('SMTP requiere');
    await expect(
      instance.create(IntegrationType.GOOGLE_DRIVE, 'Drive', { mode: 'invalid', folderId: 'x' }),
    ).rejects.toThrow('Google Drive');
    await expect(
      instance.create(IntegrationType.WEBHOOK, 'Hook', { url: 'https://example.com', secret: 5 }),
    ).rejects.toThrow('secret');
  });

  it('resolves target config with environment > project > global priority', async () => {
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce({ config: { prefix: 'env-prefix' } })
      .mockResolvedValueOnce({ config: { prefix: 'project-prefix' } });
    const targets = new IntegrationTargetsService({ integrationTarget: { findFirst } } as never);

    const result = await targets.targetConfig('integration-1', 'project-1', 'env-1');

    expect(result).toEqual({ prefix: 'env-prefix' });
    expect(findFirst).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({ scopeType: 'ENVIRONMENT', environmentId: 'env-1', isActive: true }),
      }),
    );
  });

  it('notifies only integrations subscribed to the event', async () => {
    const keyCrypto = crypto();
    const integration = {
      id: 'integration-1',
      type: IntegrationType.WEBHOOK,
      encryptedConfig: keyCrypto.encrypt(
        JSON.stringify({ url: 'https://hooks.example.com', events: ['change_request.created'] }),
      ),
    };
    const prisma = {
      integrationConfig: { findMany: jest.fn().mockResolvedValue([integration]) },
      project: { findUnique: jest.fn().mockResolvedValue({ id: 'project-1', name: 'P', slug: 'p' }) },
      environment: { findUnique: jest.fn().mockResolvedValue({ id: 'env-1', name: 'staging', label: 'Staging' }) },
      integrationRun: { create: jest.fn().mockResolvedValue({}) },
    };
    const instance = service(prisma);
    const send = jest
      .spyOn(instance as unknown as { sendNotification: (...args: unknown[]) => Promise<void> }, 'sendNotification')
      .mockResolvedValue(undefined);

    await instance.notifyEvent('change_request.applied', 'project-1', 'env-1', 'user-1', 'a@example.com');
    expect(send).not.toHaveBeenCalled();

    await instance.notifyEvent('change_request.created', 'project-1', 'env-1', 'user-1', 'a@example.com');
    expect(send).toHaveBeenCalledTimes(1);
  });
});
