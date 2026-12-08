import { BadGatewayException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { CryptoService } from '../security/crypto.service';
import { IntegrationsService } from './integrations.service';
import { IntegrationType } from './integration.types';

describe('IntegrationsService', () => {
  it('maps non-HTTP S3 delivery failures to a bad gateway response', async () => {
    const key = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const crypto = new CryptoService({ getOrThrow: () => key } as unknown as ConfigService);
    const update = jest.fn().mockResolvedValue({});
    const prisma = {
      environment: { findFirst: jest.fn().mockResolvedValue({ name: 'STAGING', project: {} }) },
      environmentVersion: { findFirst: jest.fn().mockResolvedValue(null) },
      deliveryRecord: { create: jest.fn().mockResolvedValue({ id: 'delivery-1' }), update },
    } as never;
    const service = new IntegrationsService(prisma, crypto, {} as never, {} as never);
    const internals = service as unknown as {
      deliverS3: jest.Mock;
      getConfig: jest.Mock;
    };
    internals.getConfig = jest.fn().mockResolvedValue({ region: 'us-east-1', bucket: 'envuelto-env' });
    internals.deliverS3 = jest.fn().mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:9000'));

    const result = service.deliver(IntegrationType.S3, 'project-1', 'environment-1', 'user-1', 'KEY=value\n', 'app.staging.env');

    await expect(result).rejects.toBeInstanceOf(BadGatewayException);
    await expect(result).rejects.toMatchObject({ status: 502 });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'delivery-1' },
      data: { status: 'FAILED', errorMessage: 'S3 connection failed: connect ECONNREFUSED 127.0.0.1:9000' },
    });
  });

  it('explains MinIO authorization failures instead of exposing UnknownError', () => {
    const key = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const crypto = new CryptoService({ getOrThrow: () => key } as unknown as ConfigService);
    const service = new IntegrationsService({} as never, crypto, {} as never, {} as never);
    const message = (service as unknown as { deliveryErrorMessage: (type: IntegrationType, error: unknown) => string })
      .deliveryErrorMessage(IntegrationType.S3, { name: 'Unknown', message: 'UnknownError', $metadata: { httpStatusCode: 403 } });

    expect(message).toBe('S3 rejected the request (HTTP 403). Verify the access key, secret key and bucket policy.');
  });
  it('encrypts integration credentials before persistence', async () => {
    const key = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const crypto = new CryptoService({ getOrThrow: () => key } as unknown as ConfigService);
    const upsert = jest.fn().mockResolvedValue({ id: 'config-1' });
    const prisma = { integrationConfig: { upsert } } as never;
    const service = new IntegrationsService(prisma, crypto, {} as never, {} as never);

    await service.save(IntegrationType.SMTP, 'Test SMTP', {
      host: 'smtp.example.com', port: 587, secure: false, user: 'user', password: 'super-secret', from: 'env@example.com',
    });

    const encrypted = upsert.mock.calls[0][0].create.encryptedConfig as string;
    expect(encrypted).not.toContain('super-secret');
    expect(JSON.parse(crypto.decrypt(encrypted))).toMatchObject({ host: 'smtp.example.com', password: 'super-secret' });
  });

  it('enables path-style addressing for S3-compatible endpoints', async () => {
    const key = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const crypto = new CryptoService({ getOrThrow: () => key } as unknown as ConfigService);
    const service = new IntegrationsService({} as never, crypto, {} as never, {} as never);
    const client = (service as unknown as { createS3Client: (config: unknown) => { config: { forcePathStyle: boolean } } }).createS3Client({
      region: 'us-east-1',
      bucket: 'envuelto-env',
      endpoint: 'http://localhost:9000',
      accessKeyId: 'minioadmin',
      secretAccessKey: 'minioadmin',
    });

    expect(client.config.forcePathStyle).toBe(true);
  });

  it('disables server-side encryption by default for custom S3 endpoints', () => {
    const key = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const crypto = new CryptoService({ getOrThrow: () => key } as unknown as ConfigService);
    const service = new IntegrationsService({} as never, crypto, {} as never, {} as never);
    const resolve = (service as unknown as { resolveServerSideEncryption: (config: unknown) => string | undefined }).resolveServerSideEncryption.bind(service);

    expect(resolve({ region: 'us-east-1', bucket: 'envuelto-env', endpoint: 'http://localhost:9000' })).toBeUndefined();
    expect(resolve({ region: 'us-east-1', bucket: 'private-env-files' })).toBe('AES256');
    expect(resolve({ region: 'us-east-1', bucket: 'envuelto-env', endpoint: 'http://localhost:9000', serverSideEncryption: 'AES256' })).toBe('AES256');
  });

  it('rejects incomplete SMTP credentials', async () => {
    const key = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const crypto = new CryptoService({ getOrThrow: () => key } as unknown as ConfigService);
    const upsert = jest.fn();
    const prisma = { integrationConfig: { upsert } } as never;
    const service = new IntegrationsService(prisma, crypto, {} as never, {} as never);

    await expect(service.save(IntegrationType.SMTP, 'Incomplete SMTP', {
      host: 'smtp.example.com', port: 587, secure: false, from: 'env@example.com',
    })).rejects.toThrow('SMTP requires host, valid port, secure, user, password and from');
    expect(upsert).not.toHaveBeenCalled();
  });

  it('sanitizes SMTP authentication errors', () => {
    const key = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const crypto = new CryptoService({ getOrThrow: () => key } as unknown as ConfigService);
    const service = new IntegrationsService({} as never, crypto, {} as never, {} as never);

    const message = (service as unknown as { deliveryErrorMessage: (type: IntegrationType, error: unknown) => string })
      .deliveryErrorMessage(IntegrationType.SMTP, { responseCode: 530, message: 'secret detail' });

    expect(message).toContain('response 530');
    expect(message).not.toContain('secret detail');
  });
});
