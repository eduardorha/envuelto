import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const LOCALE_DIR = join(ROOT, 'docs', 'locale');
const VIEWS_DIR = join(ROOT, 'views');

type Dictionary = Record<string, string>;

function loadDictionary(lang: 'en' | 'es'): Dictionary {
  return JSON.parse(readFileSync(join(LOCALE_DIR, lang, 'translation.json'), 'utf8')) as Dictionary;
}

function walkFiles(directory: string, extension: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).flatMap((entry) => {
    const fullPath = join(directory, entry);
    if (statSync(fullPath).isDirectory()) return walkFiles(fullPath, extension);
    return fullPath.endsWith(extension) ? [fullPath] : [];
  });
}

function viewKeys(): Set<string> {
  const keys = new Set<string>();
  for (const file of walkFiles(VIEWS_DIR, '.hbs')) {
    const template = readFileSync(file, 'utf8');
    for (const match of template.matchAll(/\{\{t\s+"([^"]+)"/g)) {
      keys.add(match[1]);
    }
  }
  return keys;
}

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g)]
    .map((match) => match[1])
    .sort();
}

describe('translation dictionaries', () => {
  const en = loadDictionary('en');
  const es = loadDictionary('es');

  it('keeps English and Spanish key sets in sync', () => {
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
  });

  it('uses the same interpolation placeholders in both languages', () => {
    for (const key of Object.keys(en)) {
      expect({ key, placeholders: placeholders(es[key]) }).toEqual({
        key,
        placeholders: placeholders(en[key]),
      });
    }
  });

  it('defines every translation key used by the Handlebars views', () => {
    const missing = [...viewKeys()].filter((key) => !(key in en) || !(key in es));
    expect(missing).toEqual([]);
  });
});
