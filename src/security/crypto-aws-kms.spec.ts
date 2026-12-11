import type { ConfigService } from '@nestjs/config';

jest.mock('@aws-sdk/client-kms', () => ({
  KMSClient: jest.fn().mockImplementation(() => ({
    send: jest.fn().mockResolvedValue({ Plaintext: Buffer.alloc(32, 7) }),
  })),
  DecryptCommand: jest.fn().mockImplementation((input: unknown) => input),
}));

import { DecryptCommand, KMSClient } from '@aws-sdk/client-kms';
import { CryptoService } from './crypto.service';

describe('CryptoService AWS KMS provider', () => {
  it('unwraps the DEK with AWS KMS and encrypts with the returned key id', async () => {
    const values: Record<string, unknown> = {
      'app.keyProvider': 'aws-kms',
      'app.masterEncryptionKey': '',
      'app.masterEncryptionKeyId': 'k1',
      'app.masterEncryptionKeys': {},
      'app.fingerprintKey': 'd'.repeat(64),
      'app.awsKmsKeyId': 'arn:aws:kms:us-east-1:123:key/test',
      'app.awsKmsWrappedDek': Buffer.from('wrapped-dek').toString('base64'),
      'app.awsRegion': 'us-east-1',
    };
    const service = new CryptoService({
      getOrThrow: (key: string) => values[key],
      get: (key: string) => values[key],
    } as unknown as ConfigService);

    await service.initialize();

    expect(service.keyStatus()).toEqual({
      provider: 'aws-kms',
      currentKeyId: 'aws-kms:arn:aws:kms:us-east-1:123:key/test',
      keyIds: ['aws-kms:arn:aws:kms:us-east-1:123:key/test'],
    });
    expect(DecryptCommand).toHaveBeenCalledWith({
      CiphertextBlob: Buffer.from('wrapped-dek'),
      KeyId: 'arn:aws:kms:us-east-1:123:key/test',
    });
    const client = (KMSClient as jest.Mock).mock.results[0].value;
    expect(client.send).toHaveBeenCalledTimes(1);

    const payload = service.encrypt('kms-secret');
    expect(JSON.parse(payload)).toMatchObject({
      v: 2,
      kid: 'aws-kms:arn:aws:kms:us-east-1:123:key/test',
    });
    expect(service.decrypt(payload)).toBe('kms-secret');
  });
});
