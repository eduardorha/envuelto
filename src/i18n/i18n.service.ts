import { Injectable } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type SupportedLanguage = 'en' | 'es';

export const DEFAULT_LANGUAGE: SupportedLanguage = 'en';
export const LANGUAGE_COOKIE_NAME = 'envuelto_lang';

export function normalizeLanguage(value: unknown): SupportedLanguage {
  if (typeof value === 'string' && value.toLowerCase().startsWith('es')) {
    return 'es';
  }
  return DEFAULT_LANGUAGE;
}

@Injectable()
export class I18nService {
  private readonly dictionaries: Record<SupportedLanguage, Record<string, string>>;

  constructor() {
    this.dictionaries = {
      en: this.loadDictionary('en'),
      es: this.loadDictionary('es'),
    };
  }

  getCurrentLanguage(lang?: unknown): SupportedLanguage {
    return normalizeLanguage(lang);
  }

  getTranslations(lang: SupportedLanguage): Record<string, string> {
    return this.dictionaries[lang] ?? this.dictionaries[DEFAULT_LANGUAGE];
  }

  translate(
    lang: SupportedLanguage,
    key: string,
    params: Record<string, unknown> = {},
  ): string {
    const dict = this.getTranslations(lang);
    const template = dict[key] ?? this.dictionaries[DEFAULT_LANGUAGE][key] ?? key;
    return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, token: string) => {
      const value = params[token];
      return value === undefined || value === null ? '' : String(value);
    });
  }

  private loadDictionary(lang: SupportedLanguage): Record<string, string> {
    const filePath = join(process.cwd(), 'docs', 'locale', lang, 'translation.json');
    try {
      const raw = readFileSync(filePath, 'utf8');
      return JSON.parse(raw) as Record<string, string>;
    } catch {
      return {};
    }
  }
}
