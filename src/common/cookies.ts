/** Decodes a cookie value without throwing on malformed percent-encoding. */
export function decodeCookieValue(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  return (header ?? '').split(';').reduce<Record<string, string>>((cookies, part) => {
    const separator = part.indexOf('=');
    if (separator < 0) return cookies;
    const key = part.slice(0, separator).trim();
    if (!key) return cookies;
    cookies[key] = decodeCookieValue(part.slice(separator + 1).trim());
    return cookies;
  }, {});
}
