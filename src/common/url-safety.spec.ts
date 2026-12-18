import {
  assertSafeRemoteUrl,
  isUnsafeHostnameLiteral,
  isUnsafeNetworkAddress,
  UnsafeRemoteTargetError,
} from './url-safety';

describe('url safety helpers', () => {
  it('blocks loopback, private, link-local and reserved addresses', () => {
    for (const address of [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.1.2',
      '192.168.1.10',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      '::',
      'fc00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
    ]) {
      expect(isUnsafeNetworkAddress(address)).toBe(true);
    }
  });

  it('allows public addresses and rejects localhost names', () => {
    expect(isUnsafeNetworkAddress('8.8.8.8')).toBe(false);
    expect(isUnsafeNetworkAddress('2606:4700:4700::1111')).toBe(false);
    expect(isUnsafeHostnameLiteral('localhost')).toBe(true);
    expect(isUnsafeHostnameLiteral('127.0.0.1')).toBe(true);
    expect(isUnsafeHostnameLiteral('example.com')).toBe(false);
  });

  it('rejects unsafe URLs unless private targets are explicitly allowed', async () => {
    await expect(assertSafeRemoteUrl('http://127.0.0.1/hook')).rejects.toBeInstanceOf(UnsafeRemoteTargetError);
    await expect(assertSafeRemoteUrl('http://localhost/hook')).rejects.toBeInstanceOf(UnsafeRemoteTargetError);
    await expect(assertSafeRemoteUrl('ftp://example.com/file')).rejects.toBeInstanceOf(UnsafeRemoteTargetError);
    await expect(assertSafeRemoteUrl('http://user:pass@example.com/')).rejects.toBeInstanceOf(UnsafeRemoteTargetError);
    await expect(assertSafeRemoteUrl('http://127.0.0.1/hook', { allowPrivate: true })).resolves.toBeInstanceOf(URL);
  });
});
