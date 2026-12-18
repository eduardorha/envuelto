export interface DefaultEnvironment {
  name: string;
  label: string;
  position: number;
  isProtected: boolean;
}

export const DEFAULT_ENVIRONMENTS: readonly DefaultEnvironment[] = [
  { name: 'develop', label: 'Develop', position: 0, isProtected: false },
  { name: 'staging', label: 'Staging', position: 1, isProtected: false },
  { name: 'production', label: 'Production', position: 2, isProtected: true },
];

/** Default protection flag for newly created environments when none is provided. */
export function defaultEnvironmentProtected(name: string, label?: string | null): boolean {
  const normalize = (value: string) => value.trim().toLowerCase();
  const names = new Set(['production', 'prod']);
  return names.has(normalize(name)) || Boolean(label && names.has(normalize(label)));
}

export const ENVIRONMENT_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function normalizeEnvironmentName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function humanizeEnvironmentName(name: string): string {
  return name
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
