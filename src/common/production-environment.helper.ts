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
