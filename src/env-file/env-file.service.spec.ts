import { EnvFileService } from './env-file.service';

describe('EnvFileService', () => {
  const service = new EnvFileService();

  it('parses comments, export, quotes and special characters', () => {
    const result = service.parse([
      '# comment',
      'export APP_PORT=3000',
      'DATABASE_URL="postgres://user:p@ss word/db"',
      "EMPTY=''",
      'TOKEN=abc#not-a-comment',
    ].join('\n'));

    expect(result.errors).toEqual([]);
    expect(result.entries).toEqual([
      { key: 'APP_PORT', value: '3000', lineNumber: 2 },
      { key: 'DATABASE_URL', value: 'postgres://user:p@ss word/db', lineNumber: 3 },
      { key: 'EMPTY', value: '', lineNumber: 4 },
      { key: 'TOKEN', value: 'abc#not-a-comment', lineNumber: 5 },
    ]);
  });

  it('keeps the last occurrence, including case-only duplicates, and reports invalid entries', () => {
    const result = service.parse('APP_PORT=3000\napp_port=4000\nINVALID-KEY=value\n');
    expect(result.entries).toEqual([
      { key: 'app_port', value: '4000', lineNumber: 2 },
    ]);
    expect(result.errors).toEqual(['Line 3: invalid assignment']);
  });

  it('generates a deterministic round-trip file', () => {
    const content = service.generate([
      { key: 'B', value: 'hello world' },
      { key: 'A', value: '3000' },
      { key: 'C', value: 'line 1\nline 2' },
    ]);
    expect(content).toBe('A=3000\nB="hello world"\nC="line 1\\nline 2"\n');
    expect(service.parse(content).errors).toEqual([]);
    expect(service.parse(content).entries.map(({ key, value }) => ({ key, value }))).toEqual([
      { key: 'A', value: '3000' },
      { key: 'B', value: 'hello world' },
      { key: 'C', value: 'line 1\nline 2' },
    ]);
  });

  it('serializes a single line with the same quoting rules as generate()', () => {
    const service = new EnvFileService();

    expect(service.generateLine('A', 'simple')).toBe('A=simple');
    expect(service.generateLine('B', 'with space')).toBe('B="with space"');
    expect(service.generateLine('C', 'line 1\nline 2')).toBe('C="line 1\\nline 2"');
  });
});
