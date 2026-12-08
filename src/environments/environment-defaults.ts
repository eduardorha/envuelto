export interface DefaultEnvironment {
  name: string;
  label: string;
  position: number;
}

export const DEFAULT_ENVIRONMENTS: readonly DefaultEnvironment[] = [
  { name: 'develop', label: 'Develop', position: 0 },
  { name: 'staging', label: 'Staging', position: 1 },
  { name: 'production', label: 'Production', position: 2 },
];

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
