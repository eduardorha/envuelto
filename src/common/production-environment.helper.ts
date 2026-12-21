import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '../prisma/client';

export interface ProtectedEnvironmentRecord {
  isProtected?: boolean | null;
}

/**
 * A protected environment can only be the target of EDITOR users through routes
 * that explicitly enforce the production restrictions. The flag is explicit
 * data on the record (managed by ADMIN), never inferred from its name or label.
 */
export function isProductionEnvironmentRecord(environment: ProtectedEnvironmentRecord): boolean {
  return environment.isProtected === true;
}

/** True when an EDITOR must be blocked from the given environment. */
export function isEditorBlockedFromEnvironment(
  actor: Pick<Express.User, 'role'>,
  environment: ProtectedEnvironmentRecord,
): boolean {
  return actor.role === UserRole.EDITOR && isProductionEnvironmentRecord(environment);
}

/**
 * Punto único de autorización para entornos protegidos: lanza 403 si un EDITOR
 * intenta operar sobre un entorno con isProtected=true.
 */
export function assertEditorMayAccessEnvironment(
  actor: Pick<Express.User, 'role'>,
  environment: ProtectedEnvironmentRecord,
  message = 'Editors cannot access protected environments',
): void {
  if (isEditorBlockedFromEnvironment(actor, environment)) {
    throw new ForbiddenException(message);
  }
}

/** Igual que `assertEditorMayAccessEnvironment` pero para varios entornos a la vez. */
export function assertEditorMayAccessEnvironments(
  actor: Pick<Express.User, 'role'>,
  environments: ProtectedEnvironmentRecord[],
  message = 'Editors cannot access protected environments',
): void {
  for (const environment of environments) {
    assertEditorMayAccessEnvironment(actor, environment, message);
  }
}
