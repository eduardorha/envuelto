import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, open, rm, stat, writeFile, appendFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

export const BACKUP_MAGIC = Buffer.from('ENVUELTO-BACKUP1', 'latin1');
export const BACKUP_FILE_EXTENSION = '.envuelto-backup';
export const BACKUP_MIME_TYPE = 'application/vnd.envuelto.backup';
export const MIN_BACKUP_PASSPHRASE_LENGTH = 12;
export const MAX_BACKUP_PASSPHRASE_LENGTH = 256;

const SQLITE_HEADER = Buffer.from('SQLite format 3\u0000', 'latin1');
const VERSION = 1;
const SALT_LENGTH = 32;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const KEY_LENGTH = 32;
const MAX_HEADER_JSON_LENGTH = 4096;
const DEFAULT_SCRYPT = { n: 32_768, r: 8, p: 1 };
const MIN_SCRYPT_N = 16_384;
const MAX_SCRYPT_N = 262_144;
const MAX_SCRYPT_R = 32;
const MAX_SCRYPT_P = 8;
const SCRYPT_MAXMEM = 256 * 1024 * 1024;

interface BackupHeader {
  v: number;
  kdf: 'scrypt';
  n: number;
  r: number;
  p: number;
  salt: string;
  iv: string;
}

interface ParsedHeader {
  headerBlock: Buffer;
  dataOffset: number;
  header: BackupHeader;
  salt: Buffer;
  iv: Buffer;
}

export function assertBackupPassphrase(passphrase: string): void {
  if (
    typeof passphrase !== 'string' ||
    passphrase.length < MIN_BACKUP_PASSPHRASE_LENGTH ||
    passphrase.length > MAX_BACKUP_PASSPHRASE_LENGTH ||
    Buffer.byteLength(passphrase, 'utf8') > 1024
  ) {
    throw new Error(
      `La contraseña del respaldo debe tener entre ${MIN_BACKUP_PASSPHRASE_LENGTH} y ${MAX_BACKUP_PASSPHRASE_LENGTH} caracteres.`,
    );
  }
}

export async function isEncryptedBackupFile(filePath: string): Promise<boolean> {
  const header = Buffer.alloc(BACKUP_MAGIC.length);
  const handle = await open(filePath, 'r');
  try {
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    return bytesRead === header.length && header.equals(BACKUP_MAGIC);
  } finally {
    await handle.close();
  }
}

export async function isSqliteFile(filePath: string): Promise<boolean> {
  const header = Buffer.alloc(SQLITE_HEADER.length);
  const handle = await open(filePath, 'r');
  try {
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    return bytesRead === header.length && header.equals(SQLITE_HEADER);
  } finally {
    await handle.close();
  }
}

export async function encryptBackupFile(
  sourcePath: string,
  targetPath: string,
  passphrase: string,
): Promise<{ sizeBytes: number }> {
  assertBackupPassphrase(passphrase);

  const salt = randomBytes(SALT_LENGTH);
  const iv = randomBytes(IV_LENGTH);
  const headerBlock = buildHeader(salt, iv);
  const key = await deriveKey(passphrase, salt, DEFAULT_SCRYPT);

  await writeFile(targetPath, headerBlock, { mode: 0o600 });

  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(headerBlock);

  try {
    await pipeline(
      createReadStream(sourcePath),
      cipher,
      createWriteStream(targetPath, { flags: 'a', mode: 0o600 }),
    );
    await appendFile(targetPath, cipher.getAuthTag());
    await chmod(targetPath, 0o600).catch(() => undefined);
    return { sizeBytes: (await stat(targetPath)).size };
  } catch (error: unknown) {
    await rm(targetPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function decryptBackupFile(
  sourcePath: string,
  targetPath: string,
  passphrase: string,
): Promise<{ sizeBytes: number }> {
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new Error('El respaldo está cifrado. Indica la contraseña del respaldo.');
  }

  const parsed = await readHeader(sourcePath);
  const info = await stat(sourcePath);
  if (info.size <= parsed.dataOffset + TAG_LENGTH) {
    throw new Error('El archivo de respaldo cifrado está incompleto.');
  }

  const ciphertextLength = info.size - parsed.dataOffset - TAG_LENGTH;
  const tag = Buffer.alloc(TAG_LENGTH);
  const handle = await open(sourcePath, 'r');
  try {
    await handle.read(tag, 0, TAG_LENGTH, info.size - TAG_LENGTH);
  } finally {
    await handle.close();
  }

  const key = await deriveKey(passphrase, parsed.salt, parsed.header);
  const decipher = createDecipheriv('aes-256-gcm', key, parsed.iv);
  decipher.setAAD(parsed.headerBlock);
  decipher.setAuthTag(tag);

  try {
    await pipeline(
      createReadStream(sourcePath, {
        start: parsed.dataOffset,
        end: parsed.dataOffset + ciphertextLength - 1,
      }),
      decipher,
      createWriteStream(targetPath, { mode: 0o600 }),
    );
  } catch {
    await rm(targetPath, { force: true }).catch(() => undefined);
    throw new Error('No se pudo descifrar el respaldo: contraseña incorrecta o archivo dañado.');
  }

  if (!(await isSqliteFile(targetPath))) {
    await rm(targetPath, { force: true }).catch(() => undefined);
    throw new Error('El respaldo descifrado no es una base SQLite válida de ENVuelto.');
  }

  await chmod(targetPath, 0o600).catch(() => undefined);
  return { sizeBytes: (await stat(targetPath)).size };
}

function buildHeader(salt: Buffer, iv: Buffer): Buffer {
  const header: BackupHeader = {
    v: VERSION,
    kdf: 'scrypt',
    n: DEFAULT_SCRYPT.n,
    r: DEFAULT_SCRYPT.r,
    p: DEFAULT_SCRYPT.p,
    salt: salt.toString('base64url'),
    iv: iv.toString('base64url'),
  };
  const json = Buffer.from(JSON.stringify(header), 'utf8');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(json.length, 0);
  return Buffer.concat([BACKUP_MAGIC, length, json]);
}

async function readHeader(filePath: string): Promise<ParsedHeader> {
  const info = await stat(filePath);
  const prefixLength = BACKUP_MAGIC.length + 4;
  if (info.size < prefixLength) {
    throw new Error('El archivo no es un respaldo cifrado de ENVuelto.');
  }

  const handle = await open(filePath, 'r');
  let magic: Buffer;
  let lengthBuffer: Buffer;
  let jsonBuffer: Buffer;
  try {
    magic = Buffer.alloc(BACKUP_MAGIC.length);
    await handle.read(magic, 0, magic.length, 0);
    if (!magic.equals(BACKUP_MAGIC)) {
      throw new Error('El archivo no es un respaldo cifrado de ENVuelto.');
    }

    lengthBuffer = Buffer.alloc(4);
    await handle.read(lengthBuffer, 0, 4, BACKUP_MAGIC.length);
    const jsonLength = lengthBuffer.readUInt32BE(0);
    if (jsonLength < 2 || jsonLength > MAX_HEADER_JSON_LENGTH) {
      throw new Error('La cabecera del respaldo cifrado no es válida.');
    }
    if (info.size < prefixLength + jsonLength) {
      throw new Error('El archivo de respaldo cifrado está incompleto.');
    }

    jsonBuffer = Buffer.alloc(jsonLength);
    await handle.read(jsonBuffer, 0, jsonLength, prefixLength);
  } finally {
    await handle.close();
  }

  const header = parseHeaderJson(jsonBuffer);
  const salt = Buffer.from(header.salt, 'base64url');
  const iv = Buffer.from(header.iv, 'base64url');
  if (salt.length < 16 || salt.length > 64 || iv.length !== IV_LENGTH) {
    throw new Error('La cabecera del respaldo cifrado no es válida.');
  }

  return {
    headerBlock: Buffer.concat([magic, lengthBuffer, jsonBuffer]),
    dataOffset: prefixLength + jsonBuffer.length,
    header,
    salt,
    iv,
  };
}

function parseHeaderJson(jsonBuffer: Buffer): BackupHeader {
  let value: unknown;
  try {
    value = JSON.parse(jsonBuffer.toString('utf8'));
  } catch {
    throw new Error('La cabecera del respaldo cifrado no es válida.');
  }
  if (!value || typeof value !== 'object') {
    throw new Error('La cabecera del respaldo cifrado no es válida.');
  }

  const header = value as Partial<BackupHeader>;
  if (
    header.v !== VERSION ||
    header.kdf !== 'scrypt' ||
    !Number.isInteger(header.n) ||
    !Number.isInteger(header.r) ||
    !Number.isInteger(header.p) ||
    typeof header.salt !== 'string' ||
    typeof header.iv !== 'string'
  ) {
    throw new Error('La cabecera del respaldo cifrado no es válida.');
  }

  const n = header.n as number;
  const r = header.r as number;
  const p = header.p as number;
  if (
    n < MIN_SCRYPT_N ||
    n > MAX_SCRYPT_N ||
    (n & (n - 1)) !== 0 ||
    r < 1 ||
    r > MAX_SCRYPT_R ||
    p < 1 ||
    p > MAX_SCRYPT_P
  ) {
    throw new Error('Los parámetros de derivación del respaldo no son válidos.');
  }

  return header as BackupHeader;
}

/**
 * Deriva una clave de cifrado a partir de la contraseña del respaldo usando scrypt.
 *
 * Esta clave es completamente independiente de MASTER_ENCRYPTION_KEY y de cualquier
 * otra clave del sistema. La contraseña del respaldo nunca se deriva de la clave
 * maestra de cifrado, por lo que un compromiso de MASTER_ENCRYPTION_KEY no expone
 * los respaldos y viceversa.
 *
 * Se usa la variante asíncrona para no bloquear el event loop durante la derivación.
 */
function deriveKey(
  passphrase: string,
  salt: Buffer,
  params: { n: number; r: number; p: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      passphrase.normalize('NFKC'),
      salt,
      KEY_LENGTH,
      { N: params.n, r: params.r, p: params.p, maxmem: SCRYPT_MAXMEM },
      (error, key) => {
        if (error) reject(error);
        else resolve(key);
      },
    );
  });
}
