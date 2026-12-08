import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

interface EncryptedPayload {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

@Injectable()
export class CryptoService {
  private readonly algorithm = 'aes-256-gcm';
  private readonly key: Buffer;

  constructor(configService: ConfigService) {
    const keyHex = configService.getOrThrow<string>('app.masterEncryptionKey');
    this.key = Buffer.from(keyHex, 'hex');
    if (this.key.length !== 32) throw new Error('MASTER_ENCRYPTION_KEY must decode to 32 bytes');
  }

  encrypt(value: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv(this.algorithm, this.key, iv);
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    const payload: EncryptedPayload = { v: 1, iv: iv.toString('base64url'), tag: cipher.getAuthTag().toString('base64url'), data: data.toString('base64url') };
    return JSON.stringify(payload);
  }

  decrypt(serializedPayload: string): string {
    const payload = JSON.parse(serializedPayload) as Partial<EncryptedPayload>;
    if (payload.v !== 1 || typeof payload.iv !== 'string' || !payload.iv || typeof payload.tag !== 'string' || !payload.tag || typeof payload.data !== 'string') throw new Error('Invalid encrypted payload');
    const decipher = createDecipheriv(this.algorithm, this.key, Buffer.from(payload.iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(payload.tag, 'base64url'));
    const clear = Buffer.concat([decipher.update(Buffer.from(payload.data, 'base64url')), decipher.final()]);
    return clear.toString('utf8');
  }

  fingerprint(value: string): string {
    return createHmac('sha256', this.key).update(value, 'utf8').digest('hex');
  }
}
