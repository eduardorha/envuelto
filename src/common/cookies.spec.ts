import { decodeCookieValue, parseCookieHeader } from './cookies';

describe('cookie helpers', () => {
  it('does not throw on malformed percent-encoded cookies', () => {
    expect(decodeCookieValue('%E0%A4%A')).toBe('%E0%A4%A');
    expect(() => parseCookieHeader('env_session=%')).not.toThrow();
    expect(parseCookieHeader('env_session=%')).toEqual({ env_session: '%' });
    expect(parseCookieHeader('env_session=abc%20def; lang=es')).toEqual({
      env_session: 'abc def',
      lang: 'es',
    });
  });
});
