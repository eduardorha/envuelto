import { ConfigService } from '@nestjs/config';
import { DecryptCommand, KMSClient } from '@aws-sdk/client-kms';
import type { EncryptionKeyProvider } from '../config/configuration';

export interface LoadedKey {
  key: Buffer;
  keyId: string;
}

export interface KeyProvider {
  readonly kind: EncryptionKeyProvider;
  load(): Promise<LoadedKey>;
}

class VaultTransitKeyProvider implements KeyProvider {
  readonly kind = 'vault' as const;
  private readonly addr: string;
  private readonly token: string;
  private readonly transitKey: string;
  private readonly wrappedDek: string;

  constructor(config: ConfigService) {
    this.addr = config.getOrThrow<string>('app.vaultAddr').replace(/\/+$/, '');
    this.token = config.getOrThrow<string>('app.vaultToken');
    this.transitKey = config.getOrThrow<string>('app.vaultTransitKey');
    this.wrappedDek = config.getOrThrow<string>('app.vaultWrappedDek');
    if (!this.addr || !this.token || !this.transitKey || !this.wrappedDek) {
      throw new Error('Vault Transit requiere VAULT_ADDR, VAULT_TOKEN, VAULT_TRANSIT_KEY y VAULT_WRAPPED_DEK');
    }
  }

  async load(): Promise<LoadedKey> {
    const response = await fetch(
      `${this.addr}/v1/transit/decrypt/${encodeURIComponent(this.transitKey)}`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-vault-token': this.token,
        },
        body: JSON.stringify({ ciphertext: this.wrappedDek }),
        signal: AbortSignal.timeout(15_000),
      },
    );

    if (!response.ok) {
      throw new Error(`Vault Transit devolvió HTTP ${response.status}`);
    }
    const body = (await response.json()) as {
      data?: { plaintext?: string; key_version?: number };
    };
    const plaintext = body.data?.plaintext;
    if (!plaintext) throw new Error('Vault Transit no devolvió el plaintext de la DEK');

    const key = Buffer.from(plaintext, 'base64');
    if (key.length !== 32) throw new Error('La DEK de Vault debe tener 32 bytes');
    const version = body.data?.key_version ?? 'current';
    return { key, keyId: `vault:${this.transitKey}:${version}` };
  }
}

class AwsKmsKeyProvider implements KeyProvider {
  readonly kind = 'aws-kms' as const;
  private readonly keyId: string;
  private readonly wrappedDek: string;
  private readonly region: string;

  constructor(config: ConfigService) {
    this.keyId = config.getOrThrow<string>('app.awsKmsKeyId');
    this.wrappedDek = config.getOrThrow<string>('app.awsKmsWrappedDek');
    this.region = config.getOrThrow<string>('app.awsRegion');
    if (!this.keyId || !this.wrappedDek) {
      throw new Error('AWS KMS requiere AWS_KMS_KEY_ID y AWS_KMS_WRAPPED_DEK');
    }
  }

  async load(): Promise<LoadedKey> {
    const client = new KMSClient(this.region ? { region: this.region } : {});
    const response = await client.send(
      new DecryptCommand({
        CiphertextBlob: Buffer.from(this.wrappedDek, 'base64'),
        KeyId: this.keyId,
      }),
    );
    const key = Buffer.from(response.Plaintext ?? []);
    if (key.length !== 32) throw new Error('La DEK de AWS KMS debe tener 32 bytes');
    return { key, keyId: `aws-kms:${this.keyId}` };
  }
}

export function createKeyProvider(config: ConfigService): KeyProvider {
  const provider = config.getOrThrow<EncryptionKeyProvider>('app.keyProvider');
  switch (provider) {
    case 'vault':
      return new VaultTransitKeyProvider(config);
    case 'aws-kms':
      return new AwsKmsKeyProvider(config);
    default:
      throw new Error('El proveedor local no usa KeyProvider externo');
  }
}
