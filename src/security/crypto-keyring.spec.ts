import { createServer, type Server } from 'node:http';
import { createCipheriv, randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { CryptoService } from './crypto.service';

const KEY_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const KEY_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const FINGERPRINT_KEY = 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';

function config(values: Record<string, unknown>): ConfigService {
  return {
    getOrThrow: (key: string) => values[key],
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

function localConfig(overrides: Record<string, unknown> = {}): ConfigService {
  return config({
    'app.keyProvider': 'local',
    'app.masterEncryptionKey': KEY_A,
    'app.masterEncryptionKeyId': 'k1',
    'app.masterEncryptionKeys': {},
    'app.fingerprintKey': FINGERPRINT_KEY,
    ...overrides,
  });
}

function encryptV1(keyHex: string, value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return JSON.stringify({
    v: 1,
    iv: iv.toString('base64url'),
    tag: cipher.getAuthTag().toString('base64url'),
    data: data.toString('base64url'),
  });
}

describe('CryptoService keyring', () => {
  it('encrypts with the current key id and decrypts old key ids from the keyring', () => {
    const oldService = new CryptoService(localConfig());
    const oldPayload = oldService.encrypt('legacy-secret');
    expect(JSON.parse(oldPayload)).toMatchObject({ v: 2, kid: 'k1' });

    const newService = new CryptoService(
      localConfig({
        'app.masterEncryptionKey': KEY_B,
        'app.masterEncryptionKeyId': 'k2',
        'app.masterEncryptionKeys': { k1: KEY_A },
      }),
    );

    expect(newService.decrypt(oldPayload)).toBe('legacy-secret');
    expect(newService.needsReencryption(oldPayload)).toBe(true);

    const rotated = newService.reencryptIfNeeded(oldPayload);
    expect(JSON.parse(rotated)).toMatchObject({ v: 2, kid: 'k2' });
    expect(newService.decrypt(rotated)).toBe('legacy-secret');
    expect(newService.needsReencryption(rotated)).toBe(false);
  });

  it('decrypts v1 payloads with the legacy master key', () => {
    const service = new CryptoService(localConfig());
    const payload = encryptV1(KEY_A, 'old-format');

    expect(service.decrypt(payload)).toBe('old-format');
    expect(service.payloadKeyId(payload)).toBe('legacy');
    expect(service.needsReencryption(payload)).toBe(true);
  });

  it('rejects payloads with an unknown key id', () => {
    const service = new CryptoService(localConfig());
    const payload = JSON.stringify({
      v: 2,
      kid: 'missing',
      iv: randomBytes(12).toString('base64url'),
      tag: randomBytes(16).toString('base64url'),
      data: randomBytes(16).toString('base64url'),
    });
    expect(() => service.decrypt(payload)).toThrow('Unknown encryption key id');
    expect(service.payloadKeyId(payload)).toBe('missing');
  });

  it('keeps fingerprints stable across encryption key rotation', () => {
    const oldService = new CryptoService(localConfig());
    const newService = new CryptoService(
      localConfig({
        'app.masterEncryptionKey': KEY_B,
        'app.masterEncryptionKeyId': 'k2',
        'app.masterEncryptionKeys': { k1: KEY_A },
        'app.fingerprintKey': FINGERPRINT_KEY,
      }),
    );

    expect(newService.fingerprint('same-value')).toBe(oldService.fingerprint('same-value'));
  });

  describe('Vault Transit provider', () => {
    let server: Server;
    let baseUrl: string;
    const vaultKey = randomBytes(32);

    beforeAll(async () => {
      server = createServer((request, response) => {
        let body = '';
        request.on('data', (chunk) => (body += chunk));
        request.on('end', () => {
          if (
            request.url === '/v1/transit/decrypt/envuelto' &&
            request.headers['x-vault-token'] === 'test-token'
          ) {
            response.writeHead(200, { 'content-type': 'application/json' });
            response.end(
              JSON.stringify({
                data: { plaintext: vaultKey.toString('base64'), key_version: 7 },
              }),
            );
            return;
          }
          response.writeHead(403).end();
        });
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('No se pudo abrir el mock de Vault');
      baseUrl = `http://127.0.0.1:${address.port}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    });

    it('loads the DEK through Vault Transit and uses it for encryption', async () => {
      const service = new CryptoService(
        config({
          'app.keyProvider': 'vault',
          'app.masterEncryptionKey': '',
          'app.masterEncryptionKeyId': 'k1',
          'app.masterEncryptionKeys': {},
          'app.fingerprintKey': FINGERPRINT_KEY,
          'app.vaultAddr': baseUrl,
          'app.vaultToken': 'test-token',
          'app.vaultTransitKey': 'envuelto',
          'app.vaultWrappedDek': 'vault:v1:ciphertext',
        }),
      );

      expect(service.isReady()).toBe(false);
      await service.initialize();
      expect(service.keyStatus()).toEqual({
        provider: 'vault',
        currentKeyId: 'vault:envuelto:7',
        keyIds: ['vault:envuelto:7'],
      });

      const payload = service.encrypt('vault-secret');
      expect(JSON.parse(payload)).toMatchObject({ v: 2, kid: 'vault:envuelto:7' });
      expect(service.decrypt(payload)).toBe('vault-secret');
    });
  });
});
