import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import type { EncryptionKeyProvider } from '../config/configuration';
import { createKeyProvider, type KeyProvider } from './key-provider';

interface EncryptedPayloadV1 {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

interface EncryptedPayloadV2 {
  v: 2;
  kid: string;
  iv: string;
  tag: string;
  data: string;
}

type EncryptedPayload = EncryptedPayloadV1 | EncryptedPayloadV2;

export interface KeyStatus {
  provider: EncryptionKeyProvider;
  currentKeyId: string;
  keyIds: string[];
}

@Injectable()
export class CryptoService implements OnModuleInit {
  private readonly algorithm = 'aes-256-gcm';
  private readonly keyring = new Map<string, Buffer>();
  private readonly fingerprintKey: Buffer;
  private readonly providerKind: EncryptionKeyProvider;
  private readonly externalProvider?: KeyProvider;
  private legacyKey?: Buffer;
  private currentKey?: Buffer;
  private currentKeyId = '';
  private ready = false;
  private initPromise?: Promise<void>;

  constructor(configService: ConfigService) {
    const readConfig = <T>(key: string, fallback: T): T => {
      const getter = (configService as unknown as { get?: (path: string) => unknown }).get;
      const value = getter ? getter.call(configService, key) : undefined;
      return (value as T | undefined) ?? fallback;
    };

    this.providerKind = readConfig<EncryptionKeyProvider>('app.keyProvider', 'local');
    const masterKey = configService.getOrThrow<string>('app.masterEncryptionKey');
    const masterKeyId = readConfig<string>('app.masterEncryptionKeyId', 'k1');
    const oldKeys = readConfig<Record<string, string>>('app.masterEncryptionKeys', {});
    const configuredFingerprintKey = readConfig<string>('app.fingerprintKey', '');

    for (const [keyId, keyHex] of Object.entries(oldKeys)) {
      this.keyring.set(keyId, Buffer.from(keyHex, 'hex'));
    }

    const fingerprintKeyHex = configuredFingerprintKey || masterKey;
    if (!/^[0-9a-fA-F]{64}$/.test(fingerprintKeyHex)) {
      throw new Error('FINGERPRINT_KEY or MASTER_ENCRYPTION_KEY must be 64 hexadecimal characters');
    }
    this.fingerprintKey = Buffer.from(fingerprintKeyHex, 'hex');

    if (this.providerKind === 'local') {
      if (!/^[0-9a-fA-F]{64}$/.test(masterKey)) {
        throw new Error('MASTER_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes)');
      }
      this.currentKey = Buffer.from(masterKey, 'hex');
      this.currentKeyId = masterKeyId;
      this.legacyKey = this.currentKey;
      this.keyring.set(this.currentKeyId, this.currentKey);
      this.ready = true;
      return;
    }

    if (/^[0-9a-fA-F]{64}$/.test(masterKey)) {
      this.legacyKey = Buffer.from(masterKey, 'hex');
      this.keyring.set(masterKeyId, this.legacyKey);
    }
    this.externalProvider = createKeyProvider(configService);
  }

  async onModuleInit(): Promise<void> {
    await this.initialize();
  }

  async initialize(): Promise<void> {
    if (this.ready) return;
    if (!this.initPromise) this.initPromise = this.loadExternalKey();
    await this.initPromise;
  }

  isReady(): boolean {
    return this.ready;
  }

  keyStatus(): KeyStatus {
    this.assertReady();
    return {
      provider: this.providerKind,
      currentKeyId: this.currentKeyId,
      keyIds: [this.currentKeyId, ...[...this.keyring.keys()].filter((id) => id !== this.currentKeyId)],
    };
  }

  encrypt(value: string): string {
    this.assertReady();
    const iv = randomBytes(12);
    const cipher = createCipheriv(this.algorithm, this.currentKey!, iv);
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    const payload: EncryptedPayloadV2 = {
      v: 2,
      kid: this.currentKeyId,
      iv: iv.toString('base64url'),
      tag: cipher.getAuthTag().toString('base64url'),
      data: data.toString('base64url'),
    };
    return JSON.stringify(payload);
  }

  decrypt(serializedPayload: string): string {
    this.assertReady();
    const payload = this.parsePayload(serializedPayload);

    if (payload.v === 1) {
      const candidates = this.uniqueKeys([
        this.legacyKey,
        this.currentKey,
        ...this.keyring.values(),
      ]);
      for (const key of candidates) {
        try {
          return this.decryptWithKey(key, payload);
        } catch {
          /* prueba la siguiente clave del keyring */
        }
      }
      throw new Error('No se pudo descifrar el payload con ninguna clave del keyring');
    }

    const key = this.keyring.get(payload.kid);
    if (!key) throw new Error(`Unknown encryption key id: ${payload.kid}`);
    return this.decryptWithKey(key, payload);
  }

  fingerprint(value: string): string {
    this.assertReady();
    return createHmac('sha256', this.fingerprintKey).update(value, 'utf8').digest('hex');
  }

  payloadKeyId(serializedPayload: string): string {
    try {
      const payload = this.parsePayload(serializedPayload);
      return payload.v === 1 ? 'legacy' : payload.kid;
    } catch {
      return 'invalid';
    }
  }

  needsReencryption(serializedPayload: string): boolean {
    this.assertReady();
    const keyId = this.payloadKeyId(serializedPayload);
    return keyId === 'legacy' || keyId === 'invalid' || keyId !== this.currentKeyId;
  }

  reencryptIfNeeded(serializedPayload: string): string {
    if (!this.needsReencryption(serializedPayload)) return serializedPayload;
    return this.encrypt(this.decrypt(serializedPayload));
  }

  private async loadExternalKey(): Promise<void> {
    if (!this.externalProvider) throw new Error('No hay proveedor de claves externo configurado');
    const loaded = await this.externalProvider.load();
    this.currentKey = loaded.key;
    this.currentKeyId = loaded.keyId;
    this.keyring.set(loaded.keyId, loaded.key);
    this.ready = true;
  }

  private assertReady(): void {
    if (!this.ready || !this.currentKey) {
      throw new Error('CryptoService no está inicializado; espera a que arranque la aplicación');
    }
  }

  private parsePayload(serializedPayload: string): EncryptedPayload {
    let payload: { v?: unknown; kid?: unknown; iv?: unknown; tag?: unknown; data?: unknown };
    try {
      payload = JSON.parse(serializedPayload) as {
        v?: unknown;
        kid?: unknown;
        iv?: unknown;
        tag?: unknown;
        data?: unknown;
      };
    } catch {
      throw new Error('Invalid encrypted payload');
    }

    if (
      typeof payload.iv !== 'string' ||
      !payload.iv ||
      typeof payload.tag !== 'string' ||
      !payload.tag ||
      typeof payload.data !== 'string'
    ) {
      throw new Error('Invalid encrypted payload');
    }

    if (payload.v === 1) {
      return payload as unknown as EncryptedPayloadV1;
    }
    if (payload.v === 2 && typeof payload.kid === 'string' && payload.kid) {
      return payload as unknown as EncryptedPayloadV2;
    }
    throw new Error('Invalid encrypted payload');
  }

  private decryptWithKey(key: Buffer, payload: EncryptedPayload): string {
    const decipher = createDecipheriv(this.algorithm, key, Buffer.from(payload.iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(payload.tag, 'base64url'));
    const clear = Buffer.concat([
      decipher.update(Buffer.from(payload.data, 'base64url')),
      decipher.final(),
    ]);
    return clear.toString('utf8');
  }

  private uniqueKeys(keys: Array<Buffer | undefined>): Buffer[] {
    const result: Buffer[] = [];
    const seen = new Set<string>();
    for (const key of keys) {
      if (!key) continue;
      const hex = key.toString('hex');
      if (seen.has(hex)) continue;
      seen.add(hex);
      result.push(key);
    }
    return result;
  }
}
