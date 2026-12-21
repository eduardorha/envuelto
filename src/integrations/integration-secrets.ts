import { IntegrationType } from '../prisma/client';

export const INTEGRATION_SECRET_MASK = '********';

/**
 * Campos sensibles por tipo de integración. Los valores se enmascaran al editar
 * y se restauran desde lo almacenado si el formulario no los modifica.
 */
const SECRET_FIELDS: Record<IntegrationType, string[]> = {
  [IntegrationType.S3]: ['secretAccessKey'],
  [IntegrationType.GOOGLE_DRIVE]: ['clientSecret', 'refreshToken'],
  [IntegrationType.SMTP]: ['password'],
  [IntegrationType.WEBHOOK]: ['secret'],
  [IntegrationType.SLACK]: [],
  [IntegrationType.TEAMS]: [],
};

export function maskIntegrationSecrets(
  type: IntegrationType,
  config: Record<string, unknown>,
): Record<string, unknown> {
  const masked: Record<string, unknown> = { ...config };
  for (const field of SECRET_FIELDS[type] ?? []) {
    if (typeof masked[field] === 'string' && masked[field]) {
      masked[field] = INTEGRATION_SECRET_MASK;
    }
  }
  if (type === IntegrationType.GOOGLE_DRIVE && masked.serviceAccountJson !== undefined) {
    masked.serviceAccountJson = maskServiceAccount(masked.serviceAccountJson);
  }
  return masked;
}

export function restoreIntegrationSecrets(
  type: IntegrationType,
  rawConfig: unknown,
  existing: Record<string, unknown>,
): unknown {
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) return rawConfig;
  const incoming: Record<string, unknown> = { ...(rawConfig as Record<string, unknown>) };
  for (const field of SECRET_FIELDS[type] ?? []) {
    const value = incoming[field];
    if (
      (value === undefined || value === null || value === '' || value === INTEGRATION_SECRET_MASK) &&
      typeof existing[field] === 'string' &&
      existing[field]
    ) {
      incoming[field] = existing[field];
    }
  }
  if (type === IntegrationType.GOOGLE_DRIVE) {
    incoming.serviceAccountJson = restoreServiceAccount(
      incoming.serviceAccountJson,
      existing.serviceAccountJson,
    );
  }
  return incoming;
}

function maskServiceAccount(value: unknown): unknown {
  const apply = (entry: Record<string, unknown>): Record<string, unknown> => ({
    ...entry,
    ...(typeof entry.private_key === 'string' && entry.private_key
      ? { private_key: INTEGRATION_SECRET_MASK }
      : {}),
  });
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return JSON.stringify(apply(parsed as Record<string, unknown>));
      }
    } catch {
      return value;
    }
    return value;
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return apply(value as Record<string, unknown>);
  }
  return value;
}

function restoreServiceAccount(incoming: unknown, existing: unknown): unknown {
  if (incoming === undefined || incoming === null) return existing ?? incoming;
  const merge = (next: Record<string, unknown>, previous: Record<string, unknown>): Record<string, unknown> => {
    const privateKey = next.private_key;
    if (
      (privateKey === undefined || privateKey === null || privateKey === '' || privateKey === INTEGRATION_SECRET_MASK) &&
      typeof previous.private_key === 'string' &&
      previous.private_key
    ) {
      return { ...next, private_key: previous.private_key };
    }
    return next;
  };
  if (typeof incoming === 'object' && !Array.isArray(incoming)) {
    const previous =
      existing && typeof existing === 'object' && !Array.isArray(existing)
        ? (existing as Record<string, unknown>)
        : {};
    return merge(incoming as Record<string, unknown>, previous);
  }
  if (typeof incoming === 'string') {
    try {
      const parsed = JSON.parse(incoming) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        let previous: Record<string, unknown> = {};
        if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
          previous = existing as Record<string, unknown>;
        } else if (typeof existing === 'string') {
          try {
            const prevParsed = JSON.parse(existing) as unknown;
            if (prevParsed && typeof prevParsed === 'object' && !Array.isArray(prevParsed)) {
              previous = prevParsed as Record<string, unknown>;
            }
          } catch {
            previous = {};
          }
        }
        return JSON.stringify(merge(parsed as Record<string, unknown>, previous));
      }
    } catch {
      return incoming;
    }
  }
  return incoming;
}
