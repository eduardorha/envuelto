import { Prisma } from '../prisma/client';

/**
 * Helpers puros para leer y actualizar el JSON `summary` de una change request.
 * Compartidos por ChangeRequestService y ChangeRequestApplyService.
 */

export function fingerprintOf(summary: Prisma.JsonValue): string | undefined {
  const value = summaryObject(summary).environmentFingerprint;
  return typeof value === 'string' ? value : undefined;
}

export function versionIdOf(request: { summary: Prisma.JsonValue }): string | undefined {
  const value = summaryObject(request.summary).versionId;
  return typeof value === 'string' ? value : undefined;
}

export function importIdOf(summary: Prisma.JsonValue): string | undefined {
  const value = summaryObject(summary).importId;
  return typeof value === 'string' ? value : undefined;
}


export function summaryObject(summary: Prisma.JsonValue): Record<string, unknown> {
  if (summary && typeof summary === 'object' && !Array.isArray(summary)) {
    return summary as Record<string, unknown>;
  }
  return {};
}

export function withVersionId(summary: Prisma.JsonValue, versionId: string | undefined): Prisma.InputJsonValue {
  return { ...summaryObject(summary), ...(versionId ? { versionId } : {}) };
}
