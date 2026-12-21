import { IntegrationType } from '../prisma/client';
import {
  INTEGRATION_SECRET_MASK,
  maskIntegrationSecrets,
  restoreIntegrationSecrets,
} from './integration-secrets';

describe('integration secrets helpers', () => {
  it('masks the secret fields of each integration type', () => {
    expect(maskIntegrationSecrets(IntegrationType.WEBHOOK, { url: 'https://x', secret: 's' })).toEqual({
      url: 'https://x',
      secret: INTEGRATION_SECRET_MASK,
    });
    expect(maskIntegrationSecrets(IntegrationType.SMTP, { password: 'p', user: 'u' })).toEqual({
      password: INTEGRATION_SECRET_MASK,
      user: 'u',
    });
    expect(maskIntegrationSecrets(IntegrationType.S3, { secretAccessKey: 'k', bucket: 'b' })).toEqual({
      secretAccessKey: INTEGRATION_SECRET_MASK,
      bucket: 'b',
    });
  });

  it('does not mask empty or non-string secrets', () => {
    expect(maskIntegrationSecrets(IntegrationType.WEBHOOK, { secret: '' })).toEqual({ secret: '' });
    expect(maskIntegrationSecrets(IntegrationType.SLACK, { webhookUrl: 'https://x' })).toEqual({
      webhookUrl: 'https://x',
    });
  });

  it('restores masked or empty secrets from the stored configuration', () => {
    const existing = { secret: 'stored-secret', url: 'https://old' };

    expect(
      restoreIntegrationSecrets(
        IntegrationType.WEBHOOK,
        { url: 'https://new', secret: INTEGRATION_SECRET_MASK },
        existing,
      ),
    ).toEqual({ url: 'https://new', secret: 'stored-secret' });

    expect(
      restoreIntegrationSecrets(IntegrationType.WEBHOOK, { secret: '' }, existing),
    ).toEqual({ secret: 'stored-secret' });
  });

  it('keeps a newly provided secret instead of the stored one', () => {
    expect(
      restoreIntegrationSecrets(
        IntegrationType.WEBHOOK,
        { secret: 'brand-new' },
        { secret: 'stored-secret' },
      ),
    ).toEqual({ secret: 'brand-new' });
  });

  it('masks and restores the private key inside serviceAccountJson (object form)', () => {
    const existing = {
      serviceAccountJson: { client_email: 'sa@example.com', private_key: 'PRIVATE' },
    };
    const masked = maskIntegrationSecrets(IntegrationType.GOOGLE_DRIVE, {
      mode: 'service_account',
      folderId: 'f',
      ...existing,
    }) as Record<string, any>;

    expect(masked.serviceAccountJson.private_key).toBe(INTEGRATION_SECRET_MASK);
    expect(masked.serviceAccountJson.client_email).toBe('sa@example.com');

    const restored = restoreIntegrationSecrets(
      IntegrationType.GOOGLE_DRIVE,
      masked,
      existing,
    ) as Record<string, any>;

    expect(restored.serviceAccountJson.private_key).toBe('PRIVATE');
  });

  it('masks and restores the private key inside serviceAccountJson (string form)', () => {
    const existing = {
      serviceAccountJson: JSON.stringify({ client_email: 'sa@example.com', private_key: 'PRIVATE' }),
    };
    const masked = maskIntegrationSecrets(IntegrationType.GOOGLE_DRIVE, {
      mode: 'service_account',
      folderId: 'f',
      ...existing,
    }) as Record<string, any>;

    expect(JSON.parse(masked.serviceAccountJson).private_key).toBe(INTEGRATION_SECRET_MASK);

    const restored = restoreIntegrationSecrets(
      IntegrationType.GOOGLE_DRIVE,
      masked,
      existing,
    ) as Record<string, any>;

    expect(JSON.parse(restored.serviceAccountJson).private_key).toBe('PRIVATE');
  });

  it('passes through non-object configurations untouched', () => {
    expect(restoreIntegrationSecrets(IntegrationType.WEBHOOK, 'raw', {})).toBe('raw');
    expect(restoreIntegrationSecrets(IntegrationType.WEBHOOK, null, {})).toBeNull();
  });
});
