/**
 * Detecta violaciones de unicidad de Prisma (P2002) sin depender del runtime
 * del cliente: acepta tanto errores reales como objetos simulados en pruebas.
 */
export function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}
