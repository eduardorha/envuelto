import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BACKUP_MAGIC,
  assertBackupPassphrase,
  decryptBackupFile,
  encryptBackupFile,
  isEncryptedBackupFile,
  isSqliteFile,
} from './backup-crypto';

const PASSPHRASE = 'correct horse battery staple';

function sqliteLikeBuffer(size = 256 * 1024): Buffer {
  const header = Buffer.from('SQLite format 3\u0000', 'latin1');
  const body = Buffer.alloc(Math.max(0, size - header.length));
  for (let index = 0; index < body.length; index += 1) body[index] = index % 251;
  return Buffer.concat([header, body]);
}

describe('backup crypto', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'envuelto-backup-crypto-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('encrypts and decrypts a backup without altering its content', async () => {
    const source = join(root, 'source.db');
    const encrypted = join(root, 'backup.envuelto-backup');
    const decrypted = join(root, 'decrypted.db');
    const original = sqliteLikeBuffer();
    writeFileSync(source, original);

    const result = await encryptBackupFile(source, encrypted, PASSPHRASE);
    expect(result.sizeBytes).toBeGreaterThan(original.length);
    expect(readFileSync(encrypted).subarray(0, BACKUP_MAGIC.length).equals(BACKUP_MAGIC)).toBe(true);
    expect(await isEncryptedBackupFile(encrypted)).toBe(true);
    expect(await isSqliteFile(encrypted)).toBe(false);

    await decryptBackupFile(encrypted, decrypted, PASSPHRASE);
    expect(readFileSync(decrypted).equals(original)).toBe(true);
    expect(await isSqliteFile(decrypted)).toBe(true);
  });

  it('rejects a wrong passphrase', async () => {
    const source = join(root, 'source.db');
    const encrypted = join(root, 'backup.envuelto-backup');
    const decrypted = join(root, 'decrypted.db');
    writeFileSync(source, sqliteLikeBuffer(4096));

    await encryptBackupFile(source, encrypted, PASSPHRASE);

    await expect(decryptBackupFile(encrypted, decrypted, 'another correct horse battery staple')).rejects.toThrow(
      'contraseña incorrecta',
    );
    expect(() => readFileSync(decrypted)).toThrow();
  });

  it('detects tampering with the ciphertext, tag or header', async () => {
    const source = join(root, 'source.db');
    const encrypted = join(root, 'backup.envuelto-backup');
    writeFileSync(source, sqliteLikeBuffer(4096));
    await encryptBackupFile(source, encrypted, PASSPHRASE);
    const original = readFileSync(encrypted);

    const tamperings: Buffer[] = [];
    const ciphertext = Buffer.from(original);
    ciphertext[ciphertext.length - 20] ^= 0x01;
    tamperings.push(ciphertext);

    const tag = Buffer.from(original);
    tag[tag.length - 1] ^= 0x01;
    tamperings.push(tag);

    const header = Buffer.from(original);
    header[BACKUP_MAGIC.length + 10] ^= 0x01;
    tamperings.push(header);

    for (const [index, tampered] of tamperings.entries()) {
      const path = join(root, `tampered-${index}.envuelto-backup`);
      const target = join(root, `tampered-${index}.db`);
      writeFileSync(path, tampered);
      await expect(decryptBackupFile(path, target, PASSPHRASE)).rejects.toThrow();
    }
  });

  it('rejects non-encrypted files and short files', async () => {
    const plain = join(root, 'plain.db');
    const short = join(root, 'short.bin');
    writeFileSync(plain, sqliteLikeBuffer(1024));
    writeFileSync(short, 'nope');

    expect(await isEncryptedBackupFile(plain)).toBe(false);
    await expect(decryptBackupFile(plain, join(root, 'x.db'), PASSPHRASE)).rejects.toThrow(
      'no es un respaldo cifrado',
    );
    await expect(decryptBackupFile(short, join(root, 'y.db'), PASSPHRASE)).rejects.toThrow(
      'no es un respaldo cifrado',
    );
  });

  it('validates the passphrase length', () => {
    expect(() => assertBackupPassphrase('short')).toThrow('12');
    expect(() => assertBackupPassphrase('x'.repeat(257))).toThrow('256');
    expect(() => assertBackupPassphrase(PASSPHRASE)).not.toThrow();
  });
});
