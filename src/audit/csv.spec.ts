import { escapeCsvCell, toCsv } from './csv';

describe('CSV helpers', () => {
  it('quotes fields and escapes embedded quotes', () => {
    expect(escapeCsvCell('plain')).toBe('"plain"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell(null)).toBe('""');
    expect(escapeCsvCell(42)).toBe('"42"');
  });

  it('neutralizes formula injection', () => {
    expect(escapeCsvCell('=SUM(A1:A2)')).toBe(`"'=SUM(A1:A2)"`);
    expect(escapeCsvCell('+1')).toBe(`"'+1"`);
    expect(escapeCsvCell('-1')).toBe(`"'-1"`);
    expect(escapeCsvCell('@cmd')).toBe(`"'@cmd"`);
    expect(escapeCsvCell('\tvalue')).toBe(`"'\tvalue"`);
  });

  it('builds CSV with CRLF line endings', () => {
    expect(toCsv([['a', 'b'], ['c', 'd']])).toBe('"a","b"\r\n"c","d"\r\n');
  });
});
