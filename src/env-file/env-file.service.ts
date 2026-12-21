import { Injectable } from '@nestjs/common';

export interface ParsedEnvEntry {
  key: string;
  value: string;
  lineNumber: number;
}

export interface ParseResult {
  entries: ParsedEnvEntry[];
  errors: string[];
}

@Injectable()
export class EnvFileService {
  parse(content: string): ParseResult {
    const entriesByKey = new Map<string, ParsedEnvEntry>();
    const errors: string[] = [];

    if (content.includes('\u0000')) {
      return { entries: [], errors: ['The file contains a null byte'] };
    }

    const lines = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    lines.forEach((line, index) => {
      const lineNumber = index + 1;
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return;

      const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s?(.*)$/);
      if (!match) {
        errors.push(`Line ${lineNumber}: invalid assignment`);
        return;
      }

      const [, key, rawValue] = match;
      const normalizedKey = key.toLowerCase();
      entriesByKey.delete(normalizedKey);
      entriesByKey.set(normalizedKey, {
        key,
        value: this.parseValue(rawValue, lineNumber, errors),
        lineNumber,
      });
    });

    return { entries: [...entriesByKey.values()], errors };
  }

  generate(entries: Array<{ key: string; value: string }>): string {
    return [...entries]
      .sort((left, right) => left.key.localeCompare(right.key))
      .map(({ key, value }) => this.generateLine(key, value))
      .join('\n') + '\n';
  }

  /** Serializa una sola línea `KEY=value` con el mismo formato que `generate()`. */
  generateLine(key: string, value: string): string {
    return `${key}=${this.serializeValue(value)}`;
  }

  private parseValue(rawValue: string, lineNumber: number, errors: string[]): string {
    const value = rawValue.trim();
    if (value.startsWith("'")) {
      if (!value.endsWith("'") || value.length < 2) errors.push(`Line ${lineNumber}: unterminated single quote`);
      return value.slice(1, value.endsWith("'") ? -1 : undefined);
    }
    if (value.startsWith('"')) {
      if (!value.endsWith('"') || value.length < 2) errors.push(`Line ${lineNumber}: unterminated double quote`);
      const inner = value.slice(1, value.endsWith('"') ? -1 : undefined);
      return inner.replace(/\\([nr"\\])/g, (_match, escape: string) => {
        if (escape === 'n') return '\n';
        if (escape === 'r') return '\r';
        return escape;
      });
    }

    const commentIndex = value.search(/\s+#/);
    return commentIndex >= 0 ? value.slice(0, commentIndex).trimEnd() : value;
  }

  private serializeValue(value: string): string {
    if (value.length > 0 && /^[A-Za-z0-9_./:@+%,-]+$/.test(value)) return value;
    return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n')}"`;
  }
}
