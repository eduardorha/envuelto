import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { resolveWithin } from './backup-paths';

describe('resolveWithin', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'envuelto-backup-paths-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('resuelve un nombre simple dentro del directorio base', () => {
    const target = resolveWithin(root, 'backup.json');
    expect(target).toBe(join(root, 'backup.json'));
    expect(target.startsWith(root + sep)).toBe(true);
  });

  it('rechaza rutas que escapan del directorio base', () => {
    expect(() => resolveWithin(root, '..', 'secreto.json')).toThrow(
      'La ruta calculada escapa del directorio permitido.',
    );
    expect(() => resolveWithin(root, '../../etc/passwd')).toThrow(
      'La ruta calculada escapa del directorio permitido.',
    );
  });

  it('permite el propio directorio base', () => {
    expect(resolveWithin(root)).toBe(root);
  });
});
