import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export class UnsafeRemoteTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeRemoteTargetError';
  }
}

function parseIPv4(address: string): number[] | null {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => Number(part));
  if (octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return octets;
}

function isPrivateIPv4(octets: number[]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local (cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // documentation
  if (a === 192 && b === 168) return true; // private
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // documentation
  if (a === 203 && b === 0 && c === 113) return true; // documentation
  if (a >= 224) return true; // multicast and reserved
  return false;
}

function parseIPv6(address: string): number[] | null {
  let value = address.toLowerCase();
  const zoneIndex = value.indexOf('%');
  if (zoneIndex >= 0) value = value.slice(0, zoneIndex);
  if (!value.includes(':')) return null;

  const ipv4Tail = value.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (ipv4Tail) {
    const ipv4 = parseIPv4(ipv4Tail[1]);
    if (!ipv4) return null;
    const high = ((ipv4[0] << 8) | ipv4[1]).toString(16);
    const low = ((ipv4[2] << 8) | ipv4[3]).toString(16);
    value = value.slice(0, -ipv4Tail[1].length) + `${high}:${low}`;
  }

  const halves = value.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 2 ? missing < 0 : left.length !== 8) return null;
  const parts = [...left, ...Array.from({ length: Math.max(0, missing) }, () => '0'), ...right];
  if (parts.length !== 8) return null;
  const words = parts.map((part) => Number.parseInt(part, 16));
  if (words.some((word) => !Number.isInteger(word) || word < 0 || word > 0xffff)) return null;
  return words;
}

function isPrivateIPv6(words: number[]): boolean {
  const [w0, w1, w2, w3, w4, w5] = words;
  const allZeroPrefix = w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0;
  if (allZeroPrefix && w5 === 0 && words[6] === 0 && words[7] <= 1) return true; // :: and ::1
  // IPv4-mapped (::ffff:0:0/96) and IPv4-compatible (::/96)
  if (allZeroPrefix && (w5 === 0xffff || w5 === 0)) {
    const octets = [words[6] >> 8, words[6] & 0xff, words[7] >> 8, words[7] & 0xff];
    return isPrivateIPv4(octets);
  }
  if ((w0 & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
  if ((w0 & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((w0 & 0xff00) === 0xff00) return true; // multicast ff00::/8
  if (w0 === 0x2001 && w1 === 0x0db8) return true; // documentation
  if (w0 === 0x0064 && w1 === 0xff9b) return true; // NAT64
  return false;
}

/** Returns true for loopback, private, link-local, multicast and reserved addresses. */
export function isUnsafeNetworkAddress(address: string): boolean {
  const trimmed = address.trim().replace(/^\[|\]$/g, '');
  const family = isIP(trimmed);
  if (family === 4) {
    const octets = parseIPv4(trimmed);
    return octets ? isPrivateIPv4(octets) : true;
  }
  if (family === 6) {
    const words = parseIPv6(trimmed);
    return words ? isPrivateIPv6(words) : true;
  }
  return true;
}

export function isUnsafeHostnameLiteral(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (isIP(host)) return isUnsafeNetworkAddress(host);
  return false;
}

async function resolveHost(hostname: string): Promise<string[]> {
  const host = hostname.trim().replace(/^\[|\]$/g, '');
  if (isIP(host)) return [host];
  const results = await lookup(host, { all: true, verbatim: true });
  return results.map((result) => result.address);
}

export async function assertSafeHost(
  hostname: string,
  options: { allowPrivate?: boolean; allowUnresolved?: boolean } = {},
): Promise<void> {
  if (!hostname.trim()) throw new UnsafeRemoteTargetError('El destino es obligatorio');
  if (isUnsafeHostnameLiteral(hostname)) {
    if (!options.allowPrivate) {
      throw new UnsafeRemoteTargetError('El destino debe ser una dirección pública');
    }
    return;
  }
  let addresses: string[];
  try {
    addresses = await resolveHost(hostname);
  } catch {
    if (options.allowUnresolved) return;
    throw new UnsafeRemoteTargetError('No se pudo resolver el nombre del destino');
  }
  if (!addresses.length) {
    if (options.allowUnresolved) return;
    throw new UnsafeRemoteTargetError('No se pudo resolver el nombre del destino');
  }
  if (!options.allowPrivate && addresses.some((address) => isUnsafeNetworkAddress(address))) {
    throw new UnsafeRemoteTargetError('El destino resuelve a una dirección privada o reservada');
  }
}

export async function assertSafeRemoteUrl(
  rawUrl: string,
  options: { allowPrivate?: boolean; allowUnresolved?: boolean } = {},
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new UnsafeRemoteTargetError('La URL no es válida');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new UnsafeRemoteTargetError('La URL debe usar http o https');
  }
  if (url.username || url.password) {
    throw new UnsafeRemoteTargetError('La URL no puede incluir credenciales');
  }
  await assertSafeHost(url.hostname, options);
  return url;
}
