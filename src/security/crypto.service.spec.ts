import type { ConfigService } from '@nestjs/config';
import { CryptoService } from './crypto.service';

describe('CryptoService', () => {
  const key = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const service = new CryptoService({ getOrThrow: () => key } as unknown as ConfigService);

  it('encrypts and decrypts arbitrary UTF-8 values', () => {
    const value = 'DATABASE_URL=postgres://user:p@ss word/db\nключ=áéí';
    expect(service.decrypt(service.encrypt(value))).toBe(value);
  });

  it('encrypts and decrypts an empty value', () => {
    expect(service.decrypt(service.encrypt(''))).toBe('');
  });

  it('uses a different nonce for repeated plaintext', () => {
    const first = service.encrypt('same-value');
    const second = service.encrypt('same-value');
    expect(first).not.toBe(second);
    expect(service.decrypt(first)).toBe('same-value');
    expect(service.decrypt(second)).toBe('same-value');
  });

  it('rejects a manipulated payload', () => {
    const payload = JSON.parse(service.encrypt('secret')) as { data: string };
    payload.data = `${payload.data.slice(0, -1)}${payload.data.endsWith('A') ? 'B' : 'A'}`;
    expect(() => service.decrypt(JSON.stringify(payload))).toThrow();
  });
});
