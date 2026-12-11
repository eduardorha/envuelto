import type { ConfigService } from '@nestjs/config';
import {
  parseEncryptionKeys,
  parseKeyProvider,
  parseMasterKeyId,
} from '../src/config/configuration';
import { CryptoService } from '../src/security/crypto.service';

/**
 * Construye un CryptoService a partir del entorno para scripts CLI.
 * Incluye keyring y proveedores externos, y espera a que la DEK esté cargada.
 */
export function cryptoConfigFromEnv(): ConfigService {
  const values: Record<string, unknown> = {
    'app.keyProvider': parseKeyProvider(process.env.KEY_PROVIDER),
    'app.masterEncryptionKey': process.env.MASTER_ENCRYPTION_KEY ?? '',
    'app.masterEncryptionKeyId': parseMasterKeyId(process.env.MASTER_ENCRYPTION_KEY_ID),
    'app.masterEncryptionKeys': parseEncryptionKeys(process.env.MASTER_ENCRYPTION_KEYS),
    'app.fingerprintKey': process.env.FINGERPRINT_KEY ?? '',
    'app.vaultAddr': process.env.VAULT_ADDR ?? '',
    'app.vaultToken': process.env.VAULT_TOKEN ?? '',
    'app.vaultTransitKey': process.env.VAULT_TRANSIT_KEY ?? '',
    'app.vaultWrappedDek': process.env.VAULT_WRAPPED_DEK ?? '',
    'app.awsKmsKeyId': process.env.AWS_KMS_KEY_ID ?? '',
    'app.awsKmsWrappedDek': process.env.AWS_KMS_WRAPPED_DEK ?? '',
    'app.awsRegion': process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? '',
  };
  return {
    getOrThrow: (key: string) => values[key],
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

export async function createCryptoFromEnv(): Promise<CryptoService> {
  const crypto = new CryptoService(cryptoConfigFromEnv());
  await crypto.initialize();
  return crypto;
}
